import { createPrivateKey, X509Certificate } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { hostKind } from './settings.ts'

// Each address has a listener of its own with its own certificate, so the address of the socket chooses it: a browser names no
// server when its address line has a number (no SNI).

export interface DoorCertificate {
  cert: Buffer
  key: Buffer
  /** When it runs out. */
  until: number
  /** Other than before: the files are new. */
  signature: string
}

/** Where the launcher puts them: `scripts/score door home` and `scripts/score tailscale`. */
export function certificateFiles(home: string, host: string): { cert: string; key: string } {
  const base =
    hostKind(host) === 'tailscale'
      ? join(home, 'tls', 'tailscale', host)
      : join(home, 'tls', 'door', host.replaceAll(':', '-'))
  return { cert: `${base}.crt`, key: `${base}.key` }
}

/** As they stand in the authority's certificate (DER), with their length before them. */
const LIMITS = [
  // `2.5.29.30`, critical: the extension with the names and addresses that it may sign for.
  Buffer.from('0603551d1e0101ff', 'hex'),
  // No mail address but one that can't exist, and no holder but Score's own certificates.
  Buffer.from('\x81\x0enobody.invalid', 'latin1'),
  Buffer.from('\xa4\x19\x30\x17\x31\x15\x30\x13\x06\x03\x55\x04\x03\x0c\x0cScore server', 'latin1'),
]
/** Nothing but servers: no programs, no mail, no people. */
const FOR_SERVERS = '1.3.6.1.5.5.7.3.1'

/**
 * Whether what this authority signs counts only for home addresses and the names it was made for (`tls_authority` in
 * `scripts/score`). The other computers trust it for good, so without limits its key would open every website to whoever has it,
 * and sign programs and mail in every name.
 */
export const hasLimits = (authority: X509Certificate): boolean =>
  LIMITS.every((limit) => authority.raw.includes(limit)) &&
  // Node calls the extended key usage so.
  authority.keyUsage?.join() === FOR_SERVERS

const commandFor = (host: string): string =>
  hostKind(host) === 'tailscale'
    ? 'scripts/score door tailscale'
    : `scripts/score door home ${host}`

/** The certificate for this host, `known` when its files didn't change, or why there is none to use. */
export function readCertificate(
  home: string,
  host: string,
  now: number,
  known?: DoorCertificate,
): DoorCertificate | { problem: string } {
  const files = certificateFiles(home, host)
  const again = `Run: ${commandFor(host)}`
  const isHome = hostKind(host) === 'home'
  const authority = join(home, 'tls', 'ca.crt')
  let found: DoorCertificate
  try {
    const signature = [files.cert, files.key, ...(isHome ? [authority] : [])]
      .map((path) => statSync(path))
      .map(({ mtimeMs, size, ino }) => `${mtimeMs}:${size}:${ino}`)
      .join('|')
    if (known?.signature === signature) found = known
    else {
      const [cert, key] = [readFileSync(files.cert), readFileSync(files.key)]
      const read = new X509Certificate(cert)
      const names = isHome ? read.checkIP(host) : read.checkHost(host)
      if (!names || !read.checkPrivateKey(createPrivateKey(key)))
        return { problem: `its certificate is for something else. ${again}` }
      if (isHome) {
        const signer = new X509Certificate(readFileSync(authority))
        if (!hasLimits(signer))
          return {
            problem:
              'Score’s certificate authority is from before it had limits. Run: scripts/score tls --new-ca, and install the new ca.crt on the other computers',
          }
        if (!read.verify(signer.publicKey))
          return { problem: `its certificate is from another authority. ${again}` }
      }
      found = { cert, key, signature, until: Date.parse(read.validTo) }
    }
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    return {
      problem: `${missing ? 'it has no certificate yet' : 'its certificate can’t be read'}. ${again}`,
    }
  }
  return now < found.until ? found : { problem: `its certificate has run out. ${again}` }
}

const SOON_MS = 14 * 24 * 60 * 60 * 1000

/** A word in time, for nobody looks at a certificate that works. */
export function endsSoon(host: string, { until }: DoorCertificate, now: number): string {
  if (until - now > SOON_MS) return ''
  const day = new Date(until).toISOString().slice(0, 10)
  return `. Its certificate ${now < until ? 'runs' : 'ran'} out on ${day}: ${commandFor(host)}`
}
