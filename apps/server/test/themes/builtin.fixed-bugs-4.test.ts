import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  PACKAGED_THEME_IDS,
  builtinAssetRoot,
  builtinCss,
  builtinLicenses,
  builtinManifest,
  isBuiltinThemeId,
} from '../../src/themes/builtin.ts'

// K2 X12 (cross-audit of v1.8.0): built-in id lookups use a Map, so `constructor` and `__proto__` are ordinary ids.
const inherited = [
  ...Object.getOwnPropertyNames(Object.prototype),
  ...Object.getOwnPropertyNames(Map.prototype),
  'prototype',
  'hasOwnProperty',
]
const known = new Set<string>(['score', ...PACKAGED_THEME_IDS])

function expectUnknown(id: string) {
  expect(isBuiltinThemeId(id)).toBe(false)
  expect(builtinManifest(id)).toBeNull()
  expect(builtinCss(id)).toBe('')
  expect(builtinLicenses(id)).toEqual({})
  expect(builtinAssetRoot(id)).toBeNull()
}

test('every property name an object inherits is an unknown theme id, not a built-in', () => {
  for (const id of inherited) expectUnknown(id)
})

test('any id that is not one of the shipped ones finds nothing', () => {
  fc.assert(
    fc.property(
      fc.oneof(
        fc.constantFrom(...inherited),
        fc.string({ maxLength: 20 }),
        fc.stringMatching(/^[a-z_]{1,14}$/),
      ),
      (id) => {
        fc.pre(!known.has(id))
        expectUnknown(id)
      },
    ),
  )
})

test('the shipped ids still answer with a manifest that carries their own id', () => {
  for (const id of PACKAGED_THEME_IDS) expect(builtinManifest(id)?.id).toBe(id)
  expect(builtinManifest('score')?.name).toBe('Score')
})
