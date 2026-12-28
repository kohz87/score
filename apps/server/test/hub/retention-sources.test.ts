import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect, test } from 'vitest'
import { INTERNAL_OBSERVATION_SOURCES } from '../../src/hub/retire.ts'

// Every kind of change that Score stores leaves a key in `ingest_keys`. So each source in the code either goes after a day
// (`retire.ts`) or stands here with the reason why its keys stay. The code is read, so a new source can't be forgotten.

/** By the text of `source` in the code. */
const KEPT: Record<string, string> = {
  "'compaction'": 'The command’s own id: sent again it does nothing. One for each summary.',
  "'profile-operations'": 'The operation’s own id: begun once. One for each agent made or removed.',
  "'routines'": 'The file of the result: every look finds it again.',
  "'routing'": 'Goes with its turn (`reclaimTurnKeys`).',
  "'run-cost'": 'The run and the round: asked for again after a restart.',
  "'score-dispatch'": 'The intent’s id: admitted once.',
  "'score:runs'": 'The run’s id: it ends once.',
  '`coding:${agent.id}`': 'Its pieces go with the run (`reclaimCodingEventKeys`).',
  '`coding:${agentId}`': 'As above; an agent is removed once.',
  '`score-agent:${agentId}`': 'One for each agent that is removed.',
  '`run-sse:${context.profile}`': 'Positions in the stream of a run: they go by its floor.',
  'kanban-attempts': 'Captures of Hermes’s board, which are read again.',
  'score:agent':
    'Its pieces go with the run (`reclaimTurnKeys`); the rest is one for each card or question.',
  /** A variable: made from the board, the run or the bridge that tells it, and positions go by their floor. */
  source: 'What Hermes tells, which it may tell again.',
}
const kindOf = (source: string) =>
  source.startsWith('`kanban-attempts:')
    ? 'kanban-attempts'
    : /^`score:\$\{(\w+\.)?agentId\}`$/.test(source)
      ? 'score:agent'
      : source

type Found = { source: string; identity: string }
/** The text of every `source` that stands beside an `identity`, with that identity's. */
export function sourcesIn(text: string): Found[] {
  const found: Found[] = []
  const walk = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const of = (name: string) => {
        const one = node.properties.find((property) => property.name?.getText() === name)
        return one && ts.isPropertyAssignment(one) ? one.initializer.getText() : one && name
      }
      const [source, identity] = [of('source'), of('identity')]
      if (source && identity) found.push({ source, identity })
    }
    ts.forEachChild(node, walk)
  }
  walk(ts.createSourceFile('a.ts', text, ts.ScriptTarget.Latest, true))
  return found
}

const root = fileURLToPath(new URL('../../src/', import.meta.url))
const all = readdirSync(root, { recursive: true, encoding: 'utf8' })
  // `hub/ingest.ts` is the one that says what an observation is.
  .filter((file) => file.endsWith('.ts') && file !== join('hub', 'ingest.ts'))
  .flatMap((file) =>
    sourcesIn(readFileSync(join(root, file), 'utf8')).map((one) => ({ ...one, file })),
  )
const used = new Set(all.map((one) => kindOf(one.source)))
const retired = new Set(INTERNAL_OBSERVATION_SOURCES.map((source) => `'${source}'`))
/** No code writes it any more; an older database still has its keys. */
const OLD = ["'approval-sweep'", "'coding-switch'"]

test('each kind of change in the code goes after a day, or says why it stays', () => {
  expect(used.size).toBeGreaterThan(40)
  expect([...used].filter((source) => !retired.has(source) && !(source in KEPT))).toEqual([])
})

test('no kind stands on both lists, and none that is gone from the code', () => {
  expect(Object.keys(KEPT).filter((source) => retired.has(source))).toEqual([])
  const listed = [...Object.keys(KEPT), ...retired]
  expect(listed.filter((source) => !used.has(source))).toEqual(OLD)
})

test('a new kind of change is found, however it is written', () => {
  for (const made of [
    "ingest.submit({ source: 'new-kind', identity: randomUUID(), apply })",
    "ingest.submit({ ...{ source: 'new-kind', identity: randomUUID() }, apply: () => [] })",
    "const one = { identity: randomUUID(), apply, source: 'new-kind' }",
  ])
    expect(sourcesIn(made)).toEqual([{ source: "'new-kind'", identity: 'randomUUID()' }])
})

/** The identity is made with `randomUUID()` a few lines above, and nothing sends the same one again a day later. */
const MADE_ABOVE = [
  'http/questions.ts',
  'http/rooms/post-message.ts',
  'http/rooms/post-goal.ts',
  // The comment's or the review's own id: its row says that it was sent, and the message can't be stored twice.
  'code/comments.ts',
  'code/reviews.ts',
]

test('what goes after a day never needs its key again', () => {
  const odd = all.filter(
    ({ source, identity, file }) =>
      retired.has(source) &&
      source !== "'fake'" &&
      !/randomUUID\(\)|clock\(\)/.test(identity) &&
      !MADE_ABOVE.includes(file),
  )
  expect(odd).toEqual([])
})
