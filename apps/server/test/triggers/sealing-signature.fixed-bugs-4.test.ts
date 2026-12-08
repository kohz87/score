import fc from 'fast-check'
import { expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import {
  SIGNATURE_TOLERANCE_SECONDS,
  newWebhookSecret,
  signWebhook,
  verifyWebhook,
} from '../../src/domain/triggers/signature.ts'

// 11.1d security review (2026-10-24), as properties: a call passes only with the exact id, time and body it was
// signed over, inside the window; a sealed secret opens only for its own key and context, whole.
const secret = newWebhookSecret()
const id = fc.stringMatching(/^[\x21-\x7e]{1,40}$/)
const body = fc.string({ maxLength: 200 })
const sent = fc.integer({ min: 1_000_000_000, max: 1_999_999_999 })

test('a call signed over id, time and body passes at any point inside the window', () => {
  fc.assert(
    fc.property(
      id,
      body,
      sent,
      fc.integer({ min: -SIGNATURE_TOLERANCE_SECONDS, max: SIGNATURE_TOLERANCE_SECONDS }),
      (i, b, t, drift) => {
        const signature = signWebhook(secret, i, t, b)
        expect(
          verifyWebhook(secret, { id: i, timestamp: String(t), signature }, b, t + drift),
        ).toEqual({ ok: true })
      },
    ),
  )
})

test('outside the window the call is stale, before its signature is even looked at', () => {
  fc.assert(
    fc.property(
      id,
      body,
      sent,
      fc.integer({ min: SIGNATURE_TOLERANCE_SECONDS + 1, max: 100_000 }),
      fc.boolean(),
      (i, b, t, drift, late) => {
        const signature = signWebhook(secret, i, t, b)
        const now = late ? t + drift : t - drift
        expect(verifyWebhook(secret, { id: i, timestamp: String(t), signature }, b, now)).toEqual({
          ok: false,
          reason: 'stale_timestamp',
        })
      },
    ),
  )
})

test('changing the body, the id, the time or the secret is a bad signature', () => {
  fc.assert(
    fc.property(id, body, body, sent, (i, b, other, t) => {
      fc.pre(b !== other)
      const signature = signWebhook(secret, i, t, b)
      const bad = { ok: false, reason: 'bad_signature' }
      expect(verifyWebhook(secret, { id: i, timestamp: String(t), signature }, other, t)).toEqual(
        bad,
      )
      expect(verifyWebhook(secret, { id: `${i}x`, timestamp: String(t), signature }, b, t)).toEqual(
        bad,
      )
      expect(verifyWebhook(secret, { id: i, timestamp: String(t + 1), signature }, b, t)).toEqual(
        bad,
      )
      expect(
        verifyWebhook(newWebhookSecret(), { id: i, timestamp: String(t), signature }, b, t),
      ).toEqual(bad)
    }),
  )
})

test('one valid v1 entry among others passes; other versions and junk entries never do', () => {
  fc.assert(
    fc.property(
      id,
      body,
      sent,
      fc.array(fc.stringMatching(/^[A-Za-z0-9+/=]{0,30}$/), { maxLength: 3 }),
      (i, b, t, junk) => {
        const good = signWebhook(secret, i, t, b)
        const headers = (signature: string) => ({ id: i, timestamp: String(t), signature })
        const rotated = [...junk.map((j) => `v1,${j}`), good].join(' ')
        expect(verifyWebhook(secret, headers(rotated), b, t).ok).toBe(true)
        const v2 = good.replace(/^v1,/, 'v2,')
        expect(verifyWebhook(secret, headers(v2), b, t).ok).toBe(false)
        expect(verifyWebhook(secret, headers(junk.join(' ')), b, t).ok).toBe(false)
      },
    ),
  )
})

test('a missing header, or a timestamp that is not 1 to 12 digits, is missing_headers', () => {
  fc.assert(
    fc.property(
      id,
      body,
      sent,
      fc.constantFrom('', '-5', '1.5', '1e9', '0x10', ' 12', '1234567890123', 'abc'),
      (i, b, t, junk) => {
        const signature = signWebhook(secret, i, t, b)
        const missing = { ok: false, reason: 'missing_headers' }
        expect(verifyWebhook(secret, { id: i, timestamp: junk, signature }, b, t)).toEqual(missing)
        expect(verifyWebhook(secret, { timestamp: String(t), signature }, b, t)).toEqual(missing)
        expect(verifyWebhook(secret, { id: i, signature }, b, t)).toEqual(missing)
        expect(verifyWebhook(secret, { id: i, timestamp: String(t) }, b, t)).toEqual(missing)
      },
    ),
  )
})

test('a sealed value opens for its own key and context only, and never when cut or altered', () => {
  const seal = sealer(Buffer.alloc(32, 3))
  fc.assert(
    fc.property(
      fc.string({ maxLength: 80 }),
      fc.stringMatching(/^trigger:trg_[a-f0-9]{6}$/),
      fc.nat(),
      (text, context, cut) => {
        const sealed = seal.seal(text, context)
        expect(seal.unseal(sealed, context)).toBe(text)
        expect(seal.unseal(sealed, `${context}x`)).toBeNull()
        expect(sealer(Buffer.alloc(32, 4)).unseal(sealed, context)).toBeNull()
        const [version, iv, ciphertext, tag] = sealed.split('.')
        // Any shorter tag is refused (GCM would otherwise take a truncated one).
        const short = tag!.slice(0, 1 + (cut % (tag!.length - 1)))
        expect(seal.unseal([version, iv, ciphertext, short].join('.'), context)).toBeNull()
        expect(seal.unseal(sealed.slice(0, sealed.length - 1 - (cut % 3)), context)).toBeNull()
      },
    ),
  )
})
