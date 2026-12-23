import { expect, test } from 'vitest'
import { packed } from '../../src/code/review-diff.ts'
import { BRANCH, COMMIT, commentPlace } from './comment-helpers.ts'
import { AGENT, code, PROJECT, TWIN } from './helpers.ts'

const ask = { branch: BRANCH, base: 'main', commitId: COMMIT, reviewer: 'reviewer' }
const url = `${code(AGENT)}/reviews`
const big = (path: string, size: number) => ({ path, diff: `+${'x'.repeat(size - 2)}\n` })

test('asked, reading, answered: its findings stand at their lines, everything else stays in the chat', async () => {
  const h = commentPlace()
  h.file('a.ts', 'zero\none\ntwo\nthree\n')
  const review = await h.ok<{ id: string }>('POST', url, ask)
  expect(review).toMatchObject({ state: 'asked', branch: BRANCH, commitId: COMMIT, folder: AGENT })
  const [message] = h.messages()
  expect(message!.parts).toMatchObject([
    { kind: 'text' },
    { kind: 'document', name: 'changes.txt', contentType: 'text/plain' },
  ])
  for (const word of [BRANCH, 'main', COMMIT, h.at.own])
    expect(message!.parts[0]!.text).toContain(`\`${word}\``)
  expect(h.turns()[0]!.input).toContain('+two')

  const turn = await h.start('reviewer')
  await h.settle()
  expect(await h.reviews(TWIN)).toMatchObject([{ state: 'reading', folder: TWIN }])
  h.events.length = 0
  await h.finish(
    turn,
    [
      'Mostly good.',
      '- `a.ts:2`: this is never used',
      'a.ts:99: no such line',
      'b.ts:1: no such file',
      '../outside/x:1: not in the folder',
      'id_rsa:1: a secret file',
      `${h.at.own}/a.ts:1: named in full`,
    ].join('\n'),
  )
  await h.settle()
  expect(await h.reviews(AGENT)).toMatchObject([{ state: 'answered' }])
  // Written on the commit's text, and shown where that stands in today's file.
  const shown = await h.comments(AGENT)
  expect(shown).toHaveLength(2)
  // Each stands under its review.
  expect(shown.map(({ reviewId }) => reviewId)).toEqual([review.id, review.id])
  expect(shown).toMatchObject([
    { path: 'a.ts', text: 'this is never used', lineText: 'two', line: 3, place: 'moved' },
    { path: 'a.ts', text: 'named in full', lineText: 'one', line: 2, sent: null },
  ])
  expect(h.events.filter(({ type }) => type === 'code.folder.changed')).toHaveLength(2)
  expect(h.at.errors).toEqual([])
  // A second look changes nothing.
  await h.restart()
  await h.settle()
  expect(await h.comments(AGENT)).toEqual(shown)
})

test('a run that failed, and the answer that came while Score was off', async () => {
  const h = commentPlace()
  await h.ok('POST', url, ask)
  await h.finish(await h.start('reviewer'), '', 'interrupted')
  await h.settle()
  expect(await h.reviews(AGENT)).toMatchObject([{ state: 'failed' }])
  await h.ok('POST', url, ask)
  await h.stop()
  await h.finish(await h.start('reviewer'), 'a.ts:1: late')
  await h.restart()
  await h.settle()
  expect((await h.reviews(AGENT)).map(({ state }) => state)).toEqual(['answered', 'failed'])
  expect(await h.comments(AGENT)).toMatchObject([{ text: 'late' }])
})

test('when Git doesn’t answer, the review is answered all the same and its findings are in the chat', async () => {
  const h = commentPlace()
  await h.ok('POST', url, ask)
  h.repo.broken = true
  await h.answer('a.ts:1: x', 'reviewer')
  expect(await h.reviews(AGENT)).toMatchObject([{ state: 'answered' }])
  expect(await h.comments(AGENT)).toEqual([])
  expect(h.at.errors).toHaveLength(1)
})

test('what can’t be reviewed is refused, and no message goes out', async () => {
  const h = commentPlace()
  const refused = async (ref: string, body: object, words: string) => {
    const response = await h.send('POST', `${code(ref)}/reviews`, { ...ask, ...body })
    expect(response.statusCode, words).toBeGreaterThanOrEqual(400)
    expect(response.statusCode, words).toBeLessThan(500)
    expect(response.body).toContain(words)
    expect(h.messages()).toEqual([])
  }
  await refused(PROJECT, {}, 'has no Git repository')
  await refused(AGENT, { branch: 'other' }, 'Couldn’t find that branch.')
  await refused(AGENT, { commitId: 'b'.repeat(40) }, 'newer commits than you saw')
  await refused(AGENT, { reviewer: 'nobody' }, 'Couldn’t find that agent.')
  const { changes } = h.repo
  h.repo.changes = null
  await refused(AGENT, {}, 'Couldn’t compare')
  h.repo.changes = []
  await refused(AGENT, {}, 'no changes against main')
  h.repo.changes = [{ path: 'keys/id_rsa', diff: '+KEY' }]
  await refused(AGENT, {}, 'may hold secrets')
  h.repo.changes = changes
  Object.assign(h.at.docker, { ready: false, reason: 'Docker isn’t ready.' })
  await refused(AGENT, {}, 'Docker isn’t ready.')
})

test('three clicks at once are one review', async () => {
  const h = commentPlace()
  const all = await Promise.all([1, 2, 3].map(() => h.send('POST', url, ask)))
  expect(all.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409, 409])
  expect(h.messages()).toHaveLength(1)
  expect(await h.reviews(AGENT)).toHaveLength(1)
})

test('attached are whole diffs up to the limit, and none of a file with a secret’s name', () => {
  expect(packed([big('a', 60), big('b', 50), big('c', 40)], 100)).toMatchObject({
    ...{ attached: 'part', left: ['b'], files: ['a', 'b', 'c'] },
    bytes: { length: 100 },
  })
  expect(packed([big('a', 200)], 100)).toMatchObject({ attached: 'none', bytes: null, left: ['a'] })
  const renamed = { path: 'new', from: 'id_rsa', diff: '-key' }
  expect(packed([big('a', 10), renamed, { path: 'bin', diff: null }])).toMatchObject({
    ...{ files: ['a', 'bin'], left: ['bin'], secret: 1 },
  })
  // A colour or a zero byte in a diff doesn't make the store refuse it.
  const odd = packed([{ path: 'a', diff: '+\u001b[31m\0\r\n' }])
  expect(odd.bytes!.toString()).toBe('+\uFFFD[31m\uFFFD\r\n')
})

test('an agent is given the start of a long file, and told which files are past it', async () => {
  const h = commentPlace()
  h.repo.changes = [
    ...[big('first.ts', 60_000), big('second.ts', 60_000)],
    { path: 'id_rsa', diff: '+key' },
  ]
  await h.ok('POST', url, ask)
  const words = h.messages()[0]!.parts[0]!.text!
  expect(words).toContain('The changes are in the attached file.')
  expect(words).toContain('they may hold secrets: 1')
  const { input } = h.turns()[0]!
  expect(input).not.toContain('id_rsa')
  expect(input.endsWith('Read these changed files in the folder:\n- `second.ts`')).toBe(true)
})

test('an answer that Score was reading when it stopped is read again at the next start, with its lines', async () => {
  const h = commentPlace()
  h.file('a.ts', 'one\ntwo\nthree\n')
  await h.ok('POST', url, ask)
  const turn = await h.start('reviewer')
  await h.settle()
  const hold = Promise.withResolvers<void>()
  h.repo.hold = hold.promise
  await h.finish(turn, 'a.ts:2: this is never used')
  await h.at.ingest.drain()
  await h.at.ingest.flushListeners()
  const stopping = h.stop()
  h.repo.broken = true
  hold.resolve()
  await stopping
  Object.assign(h.repo, { hold: null, broken: false })
  expect(await h.reviews(AGENT)).toMatchObject([{ state: 'reading' }])
  await h.restart()
  await h.settle()
  expect(await h.reviews(AGENT)).toMatchObject([{ state: 'answered' }])
  expect(await h.comments(AGENT)).toMatchObject([{ path: 'a.ts', line: 2 }])
})
