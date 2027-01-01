import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { apkParts } from '../../src/domain/app-updates/apk-file.ts'
import { signerOf } from '../../src/domain/app-updates/apk-signature.ts'
import { Unclear } from '../../src/domain/app-updates/bytes.ts'
import { signedApp } from '../../src/domain/app-updates/signed-app.ts'
import { ALSO_V3, factsText, files, madeUpApk, newKey, signature, withBlock, zip, type Files } from './made-up-apk.ts' // prettier-ignore

// Whose an app is, read in its file alone (decision 282).

const key = newKey()
const good = { ok: true, facts: { build: 21, version: '0.9.21', needs: 1 } }
const strange = { ok: false, why: 'strange' }
const look = (apk: Buffer) => signedApp(apk, key.print)

/** Signed by Google's own apksigner with a key that was thrown away. */
const REAL = 'c50dac26d23e411bba433e1d8eee2e404db648046d33c3f1d6a24ffe0e734768'
const real = (name: string) =>
  readFileSync(new URL(`../fixtures/app-updates/${name}.apk`, import.meta.url))

test('what the real tool signs with this key in scheme 2 is taken, and for no other key', () => {
  expect(signedApp(real('v2'), REAL)).toEqual(good)
  expect(signedApp(real('v2'), key.print)).toEqual(strange)
})
test('scheme 3 beside it, two signers, RSA, another way of counting and the old scheme alone are refused', () => {
  for (const name of ['v2v3', 'two', 'rsa', 'verity', 'v1'])
    expect(signedApp(real(name), REAL), name).toEqual(strange)
})

test('with any one bit turned anywhere it is refused', () => {
  const apk = madeUpApk(key)
  expect(look(apk)).toEqual(good)
  for (let at = 0; at < apk.length; at++)
    for (let bit = 1; bit < 256; bit *= 2) {
      apk[at]! ^= bit
      if (look(apk).ok) expect.fail(`byte ${at}, bit ${bit}`)
      apk[at]! ^= bit
    }
}, 60_000)
test('the same for the real tool’s file, with any other byte', () => {
  const apk = real('v2')
  fc.assert(
    fc.property(fc.nat(apk.length - 1), fc.integer({ min: 1, max: 255 }), (at, change) => {
      const other = Buffer.from(apk)
      other[at]! ^= change
      expect(signedApp(other, REAL)).toEqual(strange)
    }),
    { numRuns: 1000 },
  )
})
test('cut, longer, and with something put in at any place it is refused, and nothing throws', () => {
  const apk = madeUpApk(key)
  fc.assert(
    fc.property(
      fc.nat(apk.length - 1),
      fc.nat(apk.length),
      fc.uint8Array({ minLength: 1, maxLength: 40 }),
      (end, at, more) => {
        // prettier-ignore
        expect(look(apk.subarray(0, end))).toEqual(strange)
        expect(look(Buffer.concat([apk.subarray(0, at), more, apk.subarray(at)]))).toEqual(strange)
        expect(look(Buffer.from(more))).toEqual(strange)
      },
    ),
    { numRuns: 500 },
  )
})

test('another’s signature, also with the owner’s certificate or key put in', () => {
  const thief = newKey()
  const of = zip(files())
  expect(look(madeUpApk(thief))).toEqual(strange)
  const mixed = [
    { ...thief, certificate: key.certificate },
    { ...thief, publicKey: key.publicKey },
    { ...thief, certificate: key.certificate, publicKey: key.publicKey },
    { ...key, privateKey: thief.privateKey },
  ]
  for (const one of mixed) expect(look(withBlock(of, [signature(of, one)]))).toEqual(strange)
})
test('the signing block holds the one signer and nothing else', () => {
  const of = zip(files())
  const v2 = signature(of, key)
  expect(look(withBlock(of, [v2, [0x42726577, Buffer.alloc(9)]]))).toEqual(good)
  const wrong: [string, [number, Buffer][]][] = [
    ['nothing', []],
    ['twice the same', [v2, v2]],
    ['something unknown', [v2, [0x1b93ad61, v2[1]]]],
    ['scheme 3 too', [v2, [0xf05368c0, v2[1]]]],
    ['something in the padding', [v2, [0x42726577, Buffer.from('words')]]],
    ['scheme 3 taken away', [signature(of, key, { attributes: ALSO_V3 })]],
    ['an attribute that isn’t known', [signature(of, key, { attributes: Buffer.from('080000000df0efbe02000000', 'hex') })]], // prettier-ignore
    ['another way of signing', [signature(of, key, { algorithm: 0x0202 })]],
    ['bytes after the signer', [[v2[0], Buffer.concat([v2[1], Buffer.alloc(4)])]]],
  ]
  for (const [what, pairs] of wrong) expect(look(withBlock(of, pairs)), what).toEqual(strange)
})
test('bytes after the certificate are refused, and don’t just make another fingerprint', () => {
  const of = zip(files())
  const longer = { ...key, certificate: Buffer.concat([key.certificate, Buffer.alloc(3)]) }
  const parts = apkParts(withBlock(of, [signature(of, longer)]))
  expect(() => signerOf(parts)).toThrow(Unclear)
})
test('a file of the owner that isn’t the app, or doesn’t say clearly which, is none', () => {
  const other = { ok: false, why: 'other' }
  const named = (name: string): Files => [[name, factsText()]]
  const all: [string, Files][] = [
    ['another app', files({ app: 'app.score.other' })],
    ['no number', files({ build: 0 })],
    ['a path as its version', files({ version: '../1.0' })],
    ['nothing of what it needs', files({ needs: undefined })],
    ['no such file', named('assets/other.json')],
    ['two of them', [...files(), ...named('assets/score-app.json')]],
    ['too much of it', [['assets/score-app.json', factsText() + ' '.repeat(5000)]]],
  ]
  for (const [what, inside] of all) {
    const of = zip(inside)
    expect(look(withBlock(of, [signature(of, key)])), what).toEqual(other)
  }
  // The list says another name than the place it points to.
  const of = zip(files())
  of.entries.write('assets/score-xxx.json', of.entries.indexOf('assets/score-app.json'))
  expect(look(withBlock(of, [signature(of, key)]))).toEqual(other)
})
