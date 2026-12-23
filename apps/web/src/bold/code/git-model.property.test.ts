import { CODE_LOG_MAX, type CodeComment, type GitChange, type GitState } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
// The page has a copy of the names Score never opens: this test holds the two together.
import { isBlockedName } from '../../../../server/src/workspace/policy.ts'
import { change } from './code-test-git.ts'
import { mayHoldKey, quoted } from './code-words.ts'
import { hiddenIn, hide } from './discarded.ts'
import {
  aheadWords,
  allTicked,
  baseOf,
  findingsOf,
  findingsUnder,
  forAll,
  isHandsOff,
  reviewedAgo,
  SHOWN,
  shownCount,
  whatChanged,
} from './git-model.ts'

const id = (n: number) => n.toString(16).padStart(40, '0')
const changes = (max: number) =>
  fc
    .uniqueArray(fc.tuple(fc.nat(max), fc.boolean(), fc.nat(2)), {
      selector: ([n]) => n,
      maxLength: max,
    }) // prettier-ignore
    .map((all): GitChange[] =>
      all.map(([n, staged, version]) => change(`f${n}`, { staged, entry: `v${version}` })),
    )
const state = (over: Partial<GitState>): GitState => ({
  ...{
    branch: 'main',
    branches: ['main'],
    head: id(1),
    ahead: 0,
    behind: 0,
    atRemote: true,
    remote: null,
  },
  ...{ changes: [], notShown: 0, hooks: false, programs: false, log: [], ...over },
})

test('U4-8d: every staged file is on the screen, however many changes there are', () => {
  // Lengths of their own: an array that fast-check makes by itself seldom passes the first hundred.
  const long = fc
    .tuple(fc.integer({ min: 0, max: 300 }), fc.uniqueArray(fc.nat(299), { maxLength: 3 }))
    .map(([length, staged]) =>
      Array.from({ length }, (_, n) => change(`f${n}`, { staged: staged.includes(n) })),
    )
  fc.assert(
    fc.property(long, fc.boolean(), (all, whole) => {
      const count = shownCount(all, whole)
      expect(all.slice(count).some(({ staged }) => staged)).toBe(false)
      expect(count).toBeGreaterThanOrEqual(Math.min(SHOWN, all.length))
      expect(count).toBeLessThanOrEqual(all.length)
      if (whole) expect(count).toBe(all.length)
    }),
    { numRuns: 100 },
  )
})
test('what is called different is exactly what is', () => {
  fc.assert(
    fc.property(changes(12), changes(12), fc.boolean(), fc.boolean(), (a, b, head, branch) => {
      const after = state({ changes: b, ...(head && { head: id(2) }), ...(branch && { branch: 'x' }) }) // prettier-ignore
      const found = whatChanged(state({ changes: a }), after)
      const at = (all: GitChange[], path: string) => all.find((one) => one.path === path)?.entry
      const paths = [...new Set([...a, ...b].map(({ path }) => path))]
      expect([...found.paths].sort()).toEqual(paths.filter((p) => at(a, p) !== at(b, p)).sort())
      expect([found.head, found.branch]).toEqual([head, branch])
    }),
    { numRuns: 100 },
  )
})
test('“2 commits ago” is counted in the log, and only on the branch that is checked out', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: CODE_LOG_MAX }), fc.nat(60), (length, at) => {
      const log = Array.from({ length }, (_, n) => ({ id: id(n), subject: 's', author: 'a', at: '2026-12-23T08:00:00.000Z' })) // prettier-ignore
      const said = reviewedAgo({ branch: 'main', commitId: id(at) }, { branch: 'main', log })
      if (at >= length) expect(said).toBe(length === CODE_LOG_MAX ? 'more than 50 commits ago' : 'not on this branch any more') // prettier-ignore
      else expect(said).toBe(at === 0 ? 'the newest commit' : `${at} commit${at === 1 ? '' : 's'} ago`) // prettier-ignore
      expect(reviewedAgo({ branch: 'fix', commitId: id(at) }, { branch: 'main', log })).toBe('')
    }),
    { numRuns: 100 },
  )
})
test('U4-8e: the page asks for exactly the names that the server never opens', () => {
  const name = fc.oneof(
    fc.string({ maxLength: 12 }),
    fc
      .tuple(
        fc.constantFrom('', 'a', '.', 'my'),
        fc.constantFrom('.env', '.pem', '.KEY', '.p12', '.pfx', 'id_rsa', 'ID_ed25519', 'id_ecdsa', 'id_dsa', 'auth.json', '.netrc'), // prettier-ignore
        fc.constantFrom('', '.local', '.pub', 's', '\n'),
      )
      .map((parts) => parts.join('')),
  )
  fc.assert(
    fc.property(fc.array(name, { minLength: 1, maxLength: 3 }), (parts) => {
      const path = parts.join('/')
      expect(mayHoldKey(path)).toBe(path.split('/').some(isBlockedName))
    }),
    { numRuns: 500 },
  )
})
test('a branch in a message to an agent can’t end its quote', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary' }), (name) => {
      expect(quoted(name)).toMatch(/^`[^`\n]*`$/)
    }),
  )
})
test('the words of ahead and behind, and the branch a review is compared with', () => {
  expect(aheadWords({ ahead: 1, behind: 0, atRemote: true })).toBe('1 commit to push')
  expect(aheadWords({ ahead: 2, behind: 1, atRemote: true })).toBe(
    '2 commits to push, 1 commit to pull',
  )
  expect(aheadWords({ ahead: 0, behind: 0, atRemote: true })).toBe('Nothing to push that Git knows of') // prettier-ignore
  // Nobody knows how many commits the remote doesn't have.
  expect(aheadWords({ ahead: 0, behind: 0, atRemote: false })).toBe('This branch isn’t on the remote yet.') // prettier-ignore
  expect(baseOf({ branch: 'fix', branches: ['a', 'fix', 'main'] })).toBe('main')
  expect(baseOf({ branch: 'main', branches: ['a', 'main'] })).toBe('a')
  expect(baseOf({ branch: 'main', branches: ['main'] })).toBeNull()
})
test('U4-11f: only what the person hid here is hidden, whatever was kept on the device before', () => {
  const list = ['u1', 'u2', 'u3'].map((id) => ({ id, path: id, count: 1, until: '2026-12-30T08:00:00.000Z' })) // prettier-ignore
  expect(hiddenIn('/w')).toEqual([])
  expect(hide('/w', 'u2', list)).toEqual(['u2'])
  expect(hide('/w', 'u1', list)).toEqual(['u1', 'u2'])
  expect([hiddenIn('/w'), hiddenIn('/other')]).toEqual([['u1', 'u2'], []])
  // Those the server doesn't have any more aren't kept.
  expect(hide('/w', 'u3', list.slice(1))).toEqual(['u3', 'u2'])
  // What stood there before the server had a list, and nonsense.
  for (const old of [JSON.stringify([{ id: 'u1', path: 'a', until: 'x' }]), 'no list', '{}']) {
    window.localStorage.setItem('score.code.discarded./w', old)
    expect(hiddenIn('/w')).toEqual([])
  }
})

test('U4-11j: “All” never takes a file that may hold a key, a conflict or another repository, and shows what is so', () => {
  const file = fc.record({
    path: fc.constantFrom('a.ts', '.env', 'k/server.pem', 'src/b.ts'),
    kind: fc.constantFrom('changed' as const, 'conflict' as const),
    ...{ submodule: fc.boolean(), staged: fc.boolean(), unstaged: fc.boolean() },
  })
  fc.assert(
    fc.property(fc.array(file, { maxLength: 6 }), (made) => {
      const all = made.map((one, n) => change(`${n}/${one.path}`, { ...one, path: `${n}/${one.path}` })) // prettier-ignore
      const those = forAll(all)
      expect(those.some((one) => mayHoldKey(one.path) || isHandsOff(one))).toBe(false)
      const ticked = allTicked(all)
      expect(ticked === null).toBe(those.length === 0)
      if (ticked === true) expect(those.every((one) => one.staged && !one.unstaged)).toBe(true)
      const after = all.map((one) => (those.includes(one) ? { ...one, staged: true, unstaged: false } : one)) // prettier-ignore
      if (those.length > 0) expect(allTicked(after)).toBe(true)
    }),
  )
})

test('U4-9h: every open finding stands somewhere, and only once; under a review only its own', () => {
  const ids = ['r1', 'r2', 'r3']
  const comment = fc.record({
    ...{ reviewId: fc.constantFrom(null, ...ids), done: fc.boolean(), answer: fc.boolean() },
    kind: fc.constantFrom('agent' as const, 'person' as const),
  })
  fc.assert(
    fc.property(fc.array(comment, { maxLength: 12 }), fc.subarray(ids), (made, shown) => {
      const at = '2026-12-23T08:00:00.000Z'
      const comments = made.map(({ reviewId, done, answer, kind }, n): CodeComment => ({
        ...{ id: `c${n}`, folder: 'agent:builder', path: 'a.ts', line: n + 1, place: 'here' },
        ...{ lineText: 'x', text: 'y', by: { kind, id: 'x', name: 'x' }, sent: null, at },
        ...{ reviewId, answerTo: answer ? 'c0' : null, resolvedAt: done ? at : null },
      }))
      const { under, rest } = findingsUnder(shown.map((id) => ({ id })), comments) // prettier-ignore
      expect([...under.keys()]).toEqual(shown)
      for (const [id, found] of under) for (const one of found) expect(one.reviewId).toBe(id)
      const all = [...[...under.values()].flat(), ...rest].map(({ id }) => id)
      expect(all.sort()).toEqual(findingsOf(comments).map(({ id }) => id).sort()) // prettier-ignore
    }),
    { numRuns: 200 },
  )
})
