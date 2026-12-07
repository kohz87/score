import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { journalInsideHome } from '../src/journal-location.ts'

// 7.7a v5 review #3 (90c153fe, AA3): the execution journal may never live inside Score's home, but a sibling whose
// name merely starts like the home is outside it.
let root: string
let home: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'score-jl-'))
  home = join(root, 'home')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const segment = fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/)

test('every path below the home is refused, the home itself too', () => {
  fc.assert(
    fc.property(fc.array(segment, { minLength: 0, maxLength: 4 }), (parts) => {
      expect(journalInsideHome(join(home, ...parts), home)).toMatch(/must be outside/)
    }),
    { numRuns: 40 },
  )
})

test('a sibling that shares the home name as a prefix is outside it', () => {
  fc.assert(
    fc.property(segment, fc.array(segment, { maxLength: 3 }), (suffix, parts) => {
      expect(journalInsideHome(join(root, `home${suffix}`, ...parts), home)).toBeNull()
      expect(journalInsideHome(join(root, 'state', ...parts), home)).toBeNull()
    }),
    { numRuns: 40 },
  )
})
