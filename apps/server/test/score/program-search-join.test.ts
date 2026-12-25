import { ReportsSchema, type Message, type WebSearchSetting } from '@score/contract'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'
import { rows } from './engine-helpers.ts'
import { addAgent, calls, newChat, newHome, say, start, type Joined } from './join-helpers.ts'
import { through, withPassword } from './r6-helpers.ts'
import { said } from './tools-join-helpers.ts'

// RT.R3-30 on a whole server in fake mode, with a made-up Codex as the program: the setting, a turn, and the reports.

const URL = '/api/settings/web-search'
const CHOICE = { use: 'service', service: 'chatgpt' }

async function world(env: Record<string, string> = {}) {
  const home = newHome()
  const codexHome = join(home, '..', 'codex')
  const log = join(home, '..', 'codex-log')
  const mark = join(codexHome, 'score-fake-signed-in')
  for (const [name, value] of Object.entries({
    ...{ SCORE_CODING_FAKE_CLI: FAKE_CLI, SCORE_CODING_FAKE_LOG: log, CODEX_HOME: codexHome },
    ...{ SCORE_CODING_FAKE_CODEX_VERSION: '0.170.0', ...env },
  }))
    vi.stubEnv(name, value)
  const joined = await start(home)
  const signIn = () => {
    mkdirSync(dirname(mark), { recursive: true })
    writeFileSync(mark, '')
  }
  return { joined, signIn, signOut: () => rmSync(mark), log: () => readFileSync(log, 'utf8') }
}
const read = (joined: Joined) => joined.api<WebSearchSetting>('GET', URL)

test('the setting says what is missing, can’t be chosen before, and auto never picks it', async () => {
  const { joined, signIn, signOut } = await world()
  const before = await read(joined)
  expect(before.services.chatgpt).toEqual({
    label: 'Codex (your ChatGPT plan)',
    cost: 'Uses your ChatGPT plan. No key and no charge per search, but slower: about 20 seconds.',
    state: 'signed_out',
  })
  const refused = await joined.request('PUT', URL, CHOICE)
  expect([refused.statusCode, refused.json().error]).toEqual([
    422,
    expect.objectContaining({
      code: 'service_missing',
      message: 'Sign in to Codex with ChatGPT first.',
    }),
  ])
  signIn()
  // Ready, and still nobody chose it.
  expect(await read(joined)).toMatchObject({
    ...{ choice: { use: 'auto' }, now: null, services: { chatgpt: { state: 'ready' } } },
  })
  expect(await joined.api('PUT', URL, CHOICE)).toMatchObject({
    ...{ choice: CHOICE, model: null },
    now: { id: 'chatgpt', label: 'Codex (your ChatGPT plan)' },
  })
  // Signed out later: a choice that is refused looks anew, and the page says it then.
  signOut()
  expect((await joined.request('PUT', URL, CHOICE)).statusCode).toBe(422)
  expect(await read(joined)).toMatchObject({
    ...{ choice: CHOICE, now: null, services: { chatgpt: { state: 'signed_out' } } },
  })
})

test.each([
  ['0.160.1', 'too_old'],
  ['0.171.0', 'cant_limit'],
])('with Codex %s it is %s', async (version, state) => {
  const { joined, signIn } = await world({ SCORE_CODING_FAKE_CODEX_VERSION: version })
  signIn()
  expect((await read(joined)).services.chatgpt.state).toBe(state)
  expect((await joined.request('PUT', URL, CHOICE)).statusCode).toBe(422)
})

test('an agent searches through it: a card, links in the chat, only the words outside, tokens in Reports and no money', async () => {
  const { joined, signIn, signOut, log } = await world()
  await withPassword(joined)
  await addAgent(joined, 'writer')
  const chat = await newChat(joined, 'writer')
  signIn()
  await joined.api('PUT', URL, CHOICE)
  const go = async () => {
    const run = await say(joined, chat, 'A private matter of writer. [fake:search tides]')
    return { run, asked: await through(joined, run) }
  }
  const { run, asked } = await go()
  expect(asked).toHaveLength(1)
  expect(JSON.stringify(asked[0])).toContain('Every web search through Codex')
  expect(calls(joined, run).filter((row) => row['purpose'] === 'search')).toEqual([])

  const { items } = await joined.api<{ items: Message[] }>(
    'GET',
    `/api/rooms/${chat.roomId}/messages?jobId=${chat.id}`,
  )
  const steps = items.flatMap(({ parts }) => parts.filter((part) => part.kind === 'tool'))
  expect(steps.at(-1)).toMatchObject({
    ...{ tool: 'web_search', status: 'ok', args: 'tides' },
    sources: [{ url: 'https://example.com/releases/' }, { url: 'https://example.org/notes' }],
  })

  const outside = log()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { prompt: string; args: string[] })
  expect(outside).toHaveLength(1)
  expect(outside[0]!.prompt).toMatch(/\n\nSearch words: tides\n$/)
  for (const word of ['private', 'writer', 'since when', joined.home])
    expect(JSON.stringify([outside[0]!.prompt, outside[0]!.args])).not.toContain(word)

  // It is text of strangers from now on, as after every search.
  const { sqlite } = joined.server.db
  const marks = sqlite.prepare("SELECT * FROM outside_words WHERE source = 'web'").all()
  expect(marks.length).toBeGreaterThan(0)

  // Not an agent, not a run, no money.
  expect(
    rows(joined.server.db, "SELECT id FROM runs WHERE runtime <> 'score' AND id NOT LIKE 'seed_%'"),
  ).toEqual([])
  const report = ReportsSchema.parse(await joined.api('GET', '/api/reports?range=today&tz=UTC'))
  expect(report.codingAgents).toMatchObject({
    usd: null,
    rows: [
      {
        ...{ agentId: 'writer', runtime: 'codex', runs: 1 },
        ...{ tokensIn: 57129, tokensCached: 29245, tokensOut: 187 },
      },
    ],
    noPrice: [{ model: null, runs: 1 }],
  })
  expect(report.byAgent.find(({ agentId }) => agentId === 'writer')?.runtime).toBe('score')

  // Signed out meanwhile: a sentence that says what to do, and nobody else is asked.
  signOut()
  const failed = await go()
  expect(said(joined, failed.run)).toContain('Codex isn’t signed in, so it didn’t search.')
  expect(calls(joined, failed.run).filter((row) => row['purpose'] === 'search')).toEqual([])
})
