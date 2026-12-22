import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { isFailedReply } from './reply-versions.ts'
import { makeMessage } from './room-test-utils.tsx'
import { SCORE_ENDINGS, SCORE_FAILURES, scoreFailure } from './score-failures.ts'

const server = (file: string) =>
  readFileSync(join(import.meta.dirname, '../../../../server/src/runtimes/score', file), 'utf8')
/** The text of every quoted string that ends like a sentence. */
const sentences = (source: string) =>
  [...source.matchAll(/'([^'\n]*[.!])'|"([^"\n]*[.!])"/g)].map((match) => match[1] ?? match[2]!)

test('the web knows every sentence the server ends a turn with, word for word', () => {
  const own = /OWN_FAULT = '([^']+)'/.exec(server('finish.ts'))![1]!
  const all = new Set([...sentences(server('sentences.ts')), own])
  expect(all.size).toBeGreaterThan(18)
  expect([...Object.keys(SCORE_FAILURES), ...SCORE_ENDINGS].sort()).toEqual([...all].sort())
})

test('a failure is found alone or above the server’s notices, and only on an agent’s finished reply', () => {
  const [sentence] = Object.keys(SCORE_FAILURES)
  const author = { kind: 'agent' as const, agentId: 'helper' }
  const reply = (text: string, over = {}) =>
    makeMessage({ author, parts: [{ kind: 'text', text }], ...over })
  for (const each of Object.keys(SCORE_FAILURES))
    expect(isFailedReply(reply(each)), each).toBe(true)
  for (const each of SCORE_ENDINGS) expect(isFailedReply(reply(each)), each).toBe(false)
  expect(scoreFailure(reply(`${sentence}\n\nThe oldest turn was left out.`))).toBeDefined()
  expect(
    scoreFailure(
      makeMessage({
        author,
        parts: [
          { kind: 'text', text: 'Half an answer' },
          { kind: 'text', text: sentence! },
        ],
      }),
    ),
  ).toBeDefined()
  expect(scoreFailure(reply(`It said: ${sentence}`))).toBeUndefined()
  expect(scoreFailure(reply(sentence!, { streaming: true }))).toBeUndefined()
  expect(scoreFailure(makeMessage({ parts: [{ kind: 'text', text: sentence! }] }))).toBeUndefined()
  expect(scoreFailure(reply('constructor'))).toBeUndefined()
})
