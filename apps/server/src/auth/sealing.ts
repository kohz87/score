import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { HttpError } from '../errors.ts'

// Score's own secrets at rest (PLAN 11.1d): a webhook trigger's signing secret must be kept in plaintext form to check
// signatures, so it is sealed with AES-256-GCM under a local key file (`sealing.key`, owner-only, made once like
// `bridge.token`). The key never leaves this machine; a copied database alone opens nothing. Each sealed value is bound
// to what it is for (`context`), so one can't be swapped for another.

const KeySchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

/** Loads the sealing key, creating it on first use. Refuses a key file anyone but its owner can read. */
export function loadSealingKey(home: string): Buffer {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const path = join(home, 'sealing.key')
  // A temporary file hard-linked into place: a crash never leaves an empty key, and a racing start keeps the first one.
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  let fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600)
  try {
    writeFileSync(fd, randomBytes(32).toString('base64url'), 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    linkSync(temporary, path)
  } catch (error) {
    if (!z.object({ code: z.literal('EEXIST') }).safeParse(error).success) throw error
  } finally {
    unlinkSync(temporary)
  }
  fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.())
      throw new Error('The sealing key must be an owner-only regular file')
    const key = KeySchema.safeParse(readFileSync(fd, 'utf8').trim())
    if (!key.success) throw new Error('The sealing key has an invalid format')
    return Buffer.from(key.data, 'base64url')
  } finally {
    closeSync(fd)
  }
}

export interface Sealer {
  seal(plaintext: string, context: string): string
  /** Null when the value was not sealed by this key for this context (tampered, swapped, or another machine's). */
  unseal(sealed: string, context: string): string | null
}

/** The bytes of a base64url part, or null when it is not the one canonical spelling of them (unused trailing bits
 * set): every sealed value then has exactly one string form (EG.7). */
function canonical(part: string): Buffer | null {
  const bytes = Buffer.from(part, 'base64url')
  return bytes.toString('base64url') === part ? bytes : null
}

/** `v1.<iv>.<ciphertext>.<tag>`, base64url parts; `context` is the authenticated associated data. */
export function sealer(key: Buffer): Sealer {
  return {
    seal(plaintext, context) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(context, 'utf8'))
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
      return ['v1', iv, body, cipher.getAuthTag()]
        .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
        .join('.')
    },
    unseal(sealed, context) {
      const parts = sealed.split('.')
      // Exactly four parts: anything appended after the tag would give one sealed value a second string (EG review).
      if (parts.length !== 4) return null
      const [version, iv, body, tag] = parts
      if (version !== 'v1' || !iv || body === undefined || !tag) return null
      const ivBytes = canonical(iv)
      const bodyBytes = canonical(body)
      const tagBytes = canonical(tag)
      if (!ivBytes || !bodyBytes || !tagBytes) return null
      try {
        // A pinned tag length: GCM would otherwise accept a truncated tag.
        const decipher = createDecipheriv('aes-256-gcm', key, ivBytes, {
          authTagLength: 16,
        })
        decipher.setAAD(Buffer.from(context, 'utf8'))
        decipher.setAuthTag(tagBytes)
        return Buffer.concat([decipher.update(bodyBytes), decipher.final()]).toString('utf8')
      } catch {
        return null
      }
    },
  }
}

/**
 * The sealer of a home, opened when it is first needed and then kept. A key file that can't be read stops no start: nothing
 * opens then (`unseal` answers null, as for a value of another machine), nothing can be sealed, and a repaired file counts at
 * once. `problem` tries it now and says what is wrong.
 */
export function homeSealer(home: string): Sealer & { problem(): unknown } {
  let opened: Sealer | null = null
  const open = () => (opened ??= sealer(loadSealingKey(home)))
  const problem = (): unknown => {
    try {
      open()
      return null
    } catch (error) {
      return error
    }
  }
  return {
    problem,
    seal(plaintext, context) {
      if (problem() !== null)
        throw new HttpError(
          503,
          'security_store_unavailable',
          'Can’t read the file that protects saved secrets, so nothing was saved. Check `sealing.key` in Score’s folder.',
        )
      return open().seal(plaintext, context)
    },
    unseal: (sealed, context) => (problem() === null ? open().unseal(sealed, context) : null),
  }
}
