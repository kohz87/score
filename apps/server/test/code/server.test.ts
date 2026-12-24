import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  CodeAskSchema,
  CodeCommandRestSchema,
  CodeCommandSchema,
  CodeFolderAgentsSchema,
  CodeFolderListSchema,
  CodePresenceSchema,
  GitCommittedSchema,
  GitDiscardedSchema,
  GitStateSchema,
  JobSchema,
  type CodeComment,
  type CodeReview,
  type Message,
} from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { startServer } from '../../src/start-server.ts'
import { AUTHOR, seen, staged } from './git/helpers.ts'
import { AGENT, code } from './helpers.ts'

// RT.U4-9: Code in the server as it really starts, in fake mode with and without the samples.
const FEED = 'apps/server/src/rooms/feed.ts'
const PROJECT = 'project:sample-score'
const PER_REQUEST = { input: 120, output: 24, usd: 0.0042 }

let home: string
const servers: Awaited<ReturnType<typeof startServer>>[] = []
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'score-code-server-'))
})
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  rmSync(home, { recursive: true, force: true })
})

async function start(samples = true) {
  const env = { SCORE_HOME: home, SCORE_MODE: 'fake' }
  const config = loadConfig({ ...env, ...(samples ? { SCORE_DEMO_SAMPLES: '1' } : {}) })
  const server = await startServer(config, {
    logger: false,
    listen: async (app) => void (await app.ready()),
  })
  servers.push(server)
  const paired = await server.app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: server.pairingToken },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const headers = { 'x-score-client': 'web', cookie }
  const send = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    server.app.inject({ method, url, headers, ...(payload && { payload }) })
  async function ok(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
    const answer = await send(method, url, payload)
    if (answer.statusCode >= 300) throw new Error(`${url}: ${answer.statusCode} ${answer.body}`)
    return answer.json<unknown>()
  }
  return {
    ...{ send, ok, server },
    folders: async () => CodeFolderListSchema.parse(await ok('GET', '/api/code/folders')).folders,
    git: async (ref = AGENT) => GitStateSchema.parse(await ok('GET', `${code(ref)}/git`)),
    async line(line: string, ref = AGENT) {
      const made = CodeCommandSchema.parse(await ok('POST', `${code(ref)}/commands`, { line }))
      return { made, now: () => rest(ref, made.id) }
    },
    async stop() {
      await servers.splice(0)[0]?.close()
    },
  }
  async function rest(ref: string, id: string) {
    return CodeCommandRestSchema.parse(await ok('GET', `${code(ref)}/commands/${id}`))
  }
}

test('plain fake mode: files work, and everything that needs a box says so in one sentence', async () => {
  const { folders, send } = await start(false)
  const list = await folders()
  const builder = list.find(({ ref }) => ref === AGENT)!
  const reason = 'Score has no sandbox in its fake mode.'
  expect(builder.box).toEqual({ state: 'off', reason })
  expect((await send('GET', `${code(AGENT)}/tree`)).statusCode).toBe(200)
  const body = { head: null, branch: 'main' }
  const answers = await Promise.all([
    send('GET', `${code(AGENT)}/git`),
    send('POST', `${code(AGENT)}/commands`, { line: 'ls' }),
    send('POST', `${code(AGENT)}/git/push`, body),
    send('POST', `${code(AGENT)}/git/pull`, body),
  ])
  for (const answer of answers) {
    expect(answer.statusCode).toBe(409)
    expect(answer.json()).toMatchObject({ error: { message: reason } })
  }
  // A folder that can't be opened keeps none of the others out.
  expect(list.some(({ root }) => root === null)).toBe(true)
})

test('a ref of 220 characters reaches its route, and a longer one doesn’t', async () => {
  const { send } = await start(false)
  for (const letter of ['a', 'é', '漢']) {
    const long = `agent:${letter.repeat(214)}`
    expect(long).toHaveLength(220)
    const answer = await send('GET', `${code(long)}/tree`)
    expect(answer.json()).toMatchObject({ error: { message: expect.not.stringMatching(/Route/) } })
    expect([answer.statusCode, answer.headers['cache-control']]).toEqual([404, 'no-store'])
    expect((await send('GET', `${code(`${long}a`)}/tree`)).headers['cache-control']).toBeUndefined()
  }
})

test('the sample: files, terminal, Git, commit, discard and undo, over the real routes', async () => {
  const { ok, folders, git, line, send } = await start()
  const shown = (await folders()).filter(({ git: g, box }) => g.state === 'ok' && box.state === 'ready') // prettier-ignore
  const [agent, project] = [AGENT, PROJECT].map((ref) => shown.find((one) => one.ref === ref)!)
  expect([project!.name, project!.root]).toEqual(['score', agent!.root])

  let state = await git()
  expect(state).toMatchObject({ branch: 'release/2.4', ahead: 1, behind: 0 })
  expect(state.branches).toEqual(['fix/feed-order', 'main', 'release/2.4'])
  expect(state.log.map(({ subject }) => subject)[0]).toBe('Release notes 2.4')
  expect(state.changes.map(({ path: name }) => name)).toEqual([FEED])
  const diff = await ok('GET', `${code(AGENT)}/git/diff?path=${encodeURIComponent(FEED)}`)
  expect(diff).toMatchObject({ kind: 'text', diff: expect.stringContaining('+  return rows.sort') })

  const test = await line('pnpm test')
  await expect.poll(async () => (await test.now()).state, { timeout: 10_000 }).toBe('ended')
  expect(await test.now()).toMatchObject({ code: 0, piece: expect.stringContaining('412 tests') })
  const status = await line('git status', PROJECT)
  await expect.poll(async () => (await status.now()).piece).toContain(`changed: ${FEED}`)
  const long = await line('sleep 600')
  expect((await send('POST', `${code(AGENT)}/commands`, { line: 'ls' })).statusCode).toBe(409)
  expect(await ok('POST', `${code(AGENT)}/commands/${long.made.id}/stop`, {})).toMatchObject({ state: 'ended' }) // prettier-ignore

  const file = path.join(agent!.root!, FEED)
  const mine = readFileSync(file, 'utf8')
  const gone = GitDiscardedSchema.parse(await ok('POST', `${code(AGENT)}/git/discard`, seen(state, FEED))) // prettier-ignore
  expect([gone.git.changes, readFileSync(file, 'utf8') === mine]).toEqual([[], false])
  await ok('POST', `${code(AGENT)}/git/undo`, { id: gone.undo.id })
  expect(readFileSync(file, 'utf8')).toBe(mine)

  state = GitStateSchema.parse(await ok('POST', `${code(AGENT)}/git/stage`, seen(await git(), FEED))) // prettier-ignore
  await ok('PUT', '/api/code/author', AUTHOR)
  const { git: after } = GitCommittedSchema.parse(await ok('POST', `${code(AGENT)}/git/commit`, { ...staged(state), message: 'Sort by number' })) // prettier-ignore
  expect(after).toMatchObject({ changes: [], ahead: 2 })
  // What was seen before is refused now.
  const old = { head: state.head, branch: 'main', create: false }
  expect((await send('POST', `${code(AGENT)}/git/switch`, old)).statusCode).toBe(409)
  await ok('POST', `${code(AGENT)}/git/switch`, { ...old, head: after.head })
  expect((await git(PROJECT)).branch).toBe('main')
})

test('the sample: a push asks, and "Allow" pushes', async () => {
  const { ok, git } = await start()
  const { head, branch } = await git()
  const ask = CodeAskSchema.parse(await ok('POST', `${code(AGENT)}/git/push`, { head, branch }))
  expect(ask.card).toMatchObject({ branch, addressIsNew: true, commits: [{ id: head }] })
  await ok('POST', `/api/code/asks/${ask.id}/answer`, { choice: 'allow', digest: ask.digest })
  const result = async () =>
    ((await ok('GET', '/api/code/asks')) as { asks: { result: unknown }[] }).asks[0]!.result
  await expect.poll(result, { timeout: 5000 }).toMatchObject({ state: 'ok' })
  expect((await git()).ahead).toBe(0)
})

test('the sample: builder edits the file one comments on, and reviewer answers with lines', async () => {
  const { ok, git, folders } = await start()
  const root = (await folders()).find(({ ref }) => ref === AGENT)!.root!
  const before = readFileSync(path.join(root, FEED), 'utf8')
  const lineText = before.split('\n')[5]!
  await ok('POST', `${code(AGENT)}/comments`, {
    ...{ path: FEED, line: 6, lineText, text: 'Why this order?', sendTo: 'builder' },
  })
  const present = async () =>
    CodePresenceSchema.parse(await ok('GET', `${code(PROJECT)}/presence`)).agents
  await expect
    .poll(present, { timeout: 10_000, interval: 50 })
    .toMatchObject([{ agentId: 'builder', path: FEED }])
  expect(readFileSync(path.join(root, FEED), 'utf8')).not.toBe(before)
  const comments = async () =>
    ((await ok('GET', `${code(AGENT)}/comments`)) as { comments: CodeComment[] }).comments
  await expect.poll(async () => (await comments()).length, { timeout: 20_000 }).toBe(2)

  const { branches } = await git()
  expect(branches).toContain('fix/feed-order')
  // The page learns the branch's newest commit by looking at it.
  await ok('POST', `${code(AGENT)}/git/discard`, seen(await git(), FEED))
  const there = GitStateSchema.parse(await ok('POST', `${code(AGENT)}/git/switch`, { head: (await git()).head, branch: 'fix/feed-order', create: false })) // prettier-ignore
  await ok('POST', `${code(AGENT)}/reviews`, {
    ...{ branch: 'fix/feed-order', base: 'main', commitId: there.head, reviewer: 'reviewer' },
  })
  const reviews = async () =>
    ((await ok('GET', `${code(AGENT)}/reviews`)) as { reviews: CodeReview[] }).reviews
  await expect.poll(async () => (await reviews())[0]!.state, { timeout: 20_000 }).toBe('answered')
  const lines = (await comments()).filter(({ by }) => by.id === 'reviewer')
  expect(lines.map(({ line }) => line).sort((a, b) => a - b)).toEqual([6, 12])
}, 60_000)

test('U4-13: what is written in Code goes to the agent’s own chat with folder, file and lines, and it changes that file', async () => {
  const { ok, send, folders, server } = await start()
  const root = (await folders()).find(({ ref }) => ref === PROJECT)!.root!
  const before = readFileSync(path.join(root, FEED), 'utf8')
  // Reviewer is in the project too, but as a Score agent it works in its own folder.
  const { agents } = CodeFolderAgentsSchema.parse(await ok('GET', `${code(PROJECT)}/agents`))
  expect(agents).toEqual([{ agentId: 'builder', can: 'write' }])
  const { roomId, id: jobId } = JobSchema.parse(await ok('POST', '/api/agents/builder/chats', {}))
  const about = {
    ...{ folder: PROJECT, root, path: FEED },
    lines: { from: 4, to: 7, text: before.split('\n').slice(3, 7).join('\n') },
  }
  const url = `/api/rooms/${roomId}/messages`
  const post = (over: object) => send('POST', url, { text: 'Sort them.', jobId, code: { ...about, ...over } }) // prettier-ignore
  for (const path of ['../../etc/passwd', '.env', 'none.ts', '/etc/passwd'])
    expect((await post({ path })).statusCode, path).toBeGreaterThanOrEqual(400)
  expect((await post({ root: '/tmp' })).json()).toMatchObject({ error: { code: 'workspace_changed' } }) // prettier-ignore
  const team = (await ok('GET', '/api/team-room')) as { room: { id: string } }
  const inTeam = await send('POST', `/api/rooms/${team.room.id}/messages`, { text: 'Hi', code: about }) // prettier-ignore
  expect(inTeam.statusCode).toBe(400)
  // Nothing of those was stored.
  const count = 'SELECT COUNT(*) AS n FROM messages WHERE job_id = ?'
  expect(server.db.sqlite.prepare(count).get(jobId)!['n']).toBe(0)

  const { message } = (await post({})).json<{ message: Message }>()
  const lines = { from: 4, to: 7 }
  expect(message.parts).toEqual([
    { kind: 'text', text: 'Sort them.' },
    { ...{ kind: 'code', folder: PROJECT, name: 'score', worksIn: AGENT }, path: FEED, lines },
  ])
  const turn = 'SELECT input, message_id FROM message_runs WHERE parent_message_id = ?'
  const { input, message_id: answer } = server.db.sqlite.prepare(turn).get(message.id) as { input: string; message_id: string } // prettier-ignore
  expect(input).toContain(about.lines.text)
  const changes = () => send('GET', `/api/code/messages/${answer}/changes`)
  await expect.poll(async () => (await changes()).json<{ state?: string }>().state, { timeout: 20_000 }).toBe('stands') // prettier-ignore
  expect(readFileSync(path.join(root, FEED), 'utf8')).not.toBe(before)
  await ok('POST', `/api/code/messages/${answer}/changes`, { to: 'undone' })
  expect(readFileSync(path.join(root, FEED), 'utf8')).toBe(before)
}, 60_000)

test('usage: a comment and a review are turns like one in a chat, with their tokens, and Reports counts them', async () => {
  const { ok, git, folders, server } = await start()
  const { sqlite } = server.db
  const root = (await folders()).find(({ ref }) => ref === AGENT)!.root!
  const lineText = readFileSync(path.join(root, FEED), 'utf8').split('\n')[5]!
  /** What Reports says of an agent, and how many runs of today are stored. */
  const counted = async (agentId: string) => {
    const { byAgent } = (await ok('GET', '/api/reports?range=today')) as {
      byAgent: { agentId: string; runs: number }[]
    }
    return byAgent.find((one) => one.agentId === agentId)?.runs ?? 0
  }
  const answerTo = async (messageId: string) => {
    const read = () =>
      sqlite
        .prepare(
          `SELECT r.profile, r.status, r.input_tokens, r.output_tokens, r.cost_usd
           FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE m.parent_message_id = ?`,
        )
        .get(messageId)
    await expect.poll(() => read()?.['status'], { timeout: 20_000 }).toBe('completed')
    return read()!
  }
  const before = [await counted('builder'), await counted('reviewer')]
  const comment = (await ok('POST', `${code(AGENT)}/comments`, {
    ...{ path: FEED, line: 6, lineText, text: 'Why this order?', sendTo: 'builder' },
  })) as CodeComment
  await ok('POST', `${code(AGENT)}/git/discard`, seen(await git(), FEED))
  const { head } = await git()
  const there = GitStateSchema.parse(await ok('POST', `${code(AGENT)}/git/switch`, { head, branch: 'fix/feed-order', create: false })) // prettier-ignore
  const review = (await ok('POST', `${code(AGENT)}/reviews`, {
    ...{ branch: 'fix/feed-order', base: 'main', commitId: there.head, reviewer: 'reviewer' },
  })) as CodeReview
  const chat = await ok('POST', `/api/rooms/${comment.sent!.roomId}/messages`, {
    text: 'Hello',
  })
  const turns = [
    await answerTo(comment.sent!.messageId),
    await answerTo(review.messageId!),
    await answerTo((chat as { message: { id: string } }).message.id),
  ]
  expect(turns.map(({ profile }) => profile)).toEqual(['builder', 'reviewer', 'builder'])
  const spent = turns.map((turn) => Object.assign(turn, { profile: null }))
  // Each request to the made-up model costs the same, and a turn that uses tools asks more than once.
  const [mine, theirs, usual] = spent.map(({ input_tokens: input, output_tokens: output, cost_usd: usd, ...rest }) => ({ ...rest, requests: [Number(input) / PER_REQUEST.input, Number(output) / PER_REQUEST.output, Number((Number(usd) / PER_REQUEST.usd).toFixed(6))] })) // prettier-ignore
  expect(mine).toEqual({ ...usual, requests: [3, 3, 3] })
  expect(theirs).toEqual({ ...usual, requests: [1, 1, 1] })
  expect(usual!.requests).toEqual([3, 3, 3])
  // The samples' own story may go on meanwhile, so at least these.
  expect(await counted('builder')).toBeGreaterThanOrEqual(before[0]! + 2)
  expect(await counted('reviewer')).toBeGreaterThanOrEqual(before[1]! + 1)
}, 60_000)

test('U4-9d: what ran and what was asked when Score stopped has an end after the next start', async () => {
  const first = await start()
  const { head, branch } = await first.git()
  await first.ok('POST', `${code(AGENT)}/git/push`, { head, branch })
  const risky = await first.line('rm -rf notes')
  expect(risky.made.state).toBe('asking')
  const long = await first.line('sleep 600')
  // As after a power cut: these rows were never closed.
  const { sqlite } = first.server.db
  sqlite.exec(`INSERT INTO code_commands (id, folder, ref, kind, command, state, created_at, started_at)
    SELECT 'cut', folder, ref, 'git', 'git commit', 'running', created_at, started_at FROM code_commands WHERE id = '${long.made.id}'`)
  await first.stop()

  const second = await start()
  const rows = second.server.db.sqlite.prepare('SELECT id, state FROM code_commands').all()
  expect(Object.fromEntries(rows.map(({ id, state }) => [id, state]))).toEqual({
    ...{ [risky.made.id]: 'refused', [long.made.id]: 'lost', cut: 'lost' },
  })
  const { asks } = (await second.ok('GET', '/api/code/asks')) as { asks: { state: string }[] }
  expect(asks.map(({ state }) => state)).toEqual(['expired', 'expired'])
})

test('U4-9d: the server listens only after Code has closed what was left', () => {
  const file = path.join(import.meta.dirname, '../../src/start-server.ts')
  const text = readFileSync(file, 'utf8')
  const listens = [...text.matchAll(/\.listen\(/g)].map(({ index }) => index)
  expect(listens.length).toBeGreaterThan(0)
  const ready = text.indexOf('\n    await app.code?.ready\n')
  expect(ready).toBeGreaterThan(0)
  expect(ready).toBeLessThan(Math.min(...listens))
})
