import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { takeEnvironmentKeys } from '../../src/auth/provider-keys.ts'
import { loadConfig } from '../../src/config.ts'
import { buildScoreParts } from '../../src/start-server-score.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import { parseRouteTree } from '../helpers/route-tree.ts'
import { readStream } from '../hub/sse-helpers.ts'
import { filesOf, holds } from '../model-providers/model-providers-helpers.ts'
import { chatTexts, copyOf, ended, engineSuite, rows, turnFor } from './engine-helpers.ts'
import {
  addAgent,
  newChat,
  newHome,
  PASSWORD,
  say,
  settled,
  shown,
  start,
  stop,
  until,
} from './join-helpers.ts'
import { fixture } from './providers/shared.ts'

// 13 #15, the whole way: a key that was planted before the start is in nothing that leaves the server or stays on its disk.
engineSuite()
afterEach(() => vi.unstubAllEnvs())
const key = fc.oneof(anyKey, shapedKey)
const apart = (one: string, other: string) => !holds(one, other) && !holds(other, one)

test('no answer, event, log line, transcript or byte of the database holds a key, before its first use and after', async () => {
  const opened = new Set<string>()
  await fc.assert(
    fc.asyncProperty(key, key, async (stored, environment) => {
      fc.pre(apart(stored, environment))
      vi.unstubAllEnvs()
      const home = newHome()
      const first = await start(home)
      await addAgent(first, 'stored')
      await addAgent(first, 'environment')
      await first.api('PUT', '/api/session/security/password', { password: PASSWORD })
      const { items } = await first.api<{ items: { agentId: string }[] }>(
        'GET',
        '/api/model-providers/key-readers',
      )
      await first.api('PUT', '/api/model-providers/stored-models/key', {
        key: stored,
        password: PASSWORD,
        acceptReaders: items.map((reader) => reader.agentId),
      })
      await stop(first)

      vi.stubEnv('SCORE_KEY_ENVIRONMENT_MODELS', environment)
      vi.stubEnv('SCORE_KEY_ENVIRONMENT_MODELS_ORIGIN', 'http://127.0.0.1:9')
      const joined = await start(home)
      const { app, db } = joined.server
      const said: [string, string][] = []
      const abort = new AbortController()
      const paired = await app.inject({
        method: 'POST',
        url: '/api/session/pair',
        headers: { 'x-score-client': 'web' },
        payload: { token: app.pairing.createToken() },
      })
      const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
      const stream = await readStream(app, '/api/stream', abort.signal, { cookie })
      const chats: Record<string, { roomId: string; id: string }> = {}
      const everyGet = async () => {
        const values: Record<string, string> = {
          agentId: 'stored',
          id: 'stored-models',
          roomId: chats['stored']?.roomId ?? 'x',
          jobId: chats['stored']?.id ?? 'x',
        }
        const urls = parseRouteTree(app.printRoutes({ commonPrefix: false }))
          .filter((route) => route.method === 'GET' && route.path.startsWith('/api/'))
          .map((route) => route.path.replace(/:([A-Za-z]+)/g, (_, name) => values[name] ?? 'x'))
          .filter((url) => url !== '/api/stream' && !url.includes('*'))
        for (const url of urls) {
          const query = url === '/api/reports' ? '?range=today' : ''
          const response = await joined.request('GET', url + query)
          said.push([url, response.body + JSON.stringify(response.headers)])
          if (response.statusCode === 200) opened.add(url)
        }
      }
      // Before anybody used a key.
      await everyGet()
      const runs: string[] = []
      for (const agentId of ['stored', 'environment']) {
        const chat = (chats[agentId] = await newChat(joined, agentId))
        const run = await say(joined, chat, 'Hello')
        await settled(joined, run)
        said.push(['chat', shown(joined, run)])
        runs.push(run)
        // Work that nobody talks to it about: a task, and a repeating job that runs now.
        const { id: taskId } = await joined.api<{ id: string }>('POST', '/api/tasks', {
          ...{ title: 'Look around', body: 'Say hello', assignee: agentId },
        })
        const job = { title: 'Again', prompt: 'Say hello', schedule: 'every 1h', timezone: 'UTC' }
        const { id: jobId } = await joined.api<{ id: string }>(
          'POST',
          `/api/agents/${agentId}/routines`,
          job,
        )
        await joined.api('POST', `/api/tasks/${taskId}/actions`, { action: 'start' })
        await joined.api('POST', `/api/routines/${jobId}/run`, {})
        await until(
          () =>
            rows(
              db,
              "SELECT 1 FROM score_tasks WHERE id = ? AND status IN ('done', 'blocked')",
              taskId,
            )[0],
        )
        await until(
          () =>
            rows(
              db,
              "SELECT 1 FROM score_fires f JOIN message_runs m ON m.chain_id = f.message_id WHERE f.repeating_id = ? AND m.state NOT IN ('pending', 'active')",
              jobId,
            )[0],
        )
        const kept = ['score_tasks', 'score_task_activity', 'score_repeating', 'score_fires']
        said.push(['work', JSON.stringify(kept.map((table) => rows(db, `SELECT * FROM ${table}`)))])
      }
      await everyGet()
      said.push(['events', stream.frames.map((frame) => frame.raw).join('\n')])
      abort.abort()
      await stream.done
      said.push(['log', joined.log.join('\n')])
      said.push(['transcript', JSON.stringify(rows(db, 'SELECT * FROM score_entries'))])
      said.push(['database', filesOf(db)])
      said.push(['environment', JSON.stringify(process.env)])
      expect(runs).toHaveLength(2)
      // A key the person pastes stays in their own message, as they typed it (R2-12d, open). It goes no further.
      const pasted = await say(joined, chats['stored']!, `Is it ${stored} or ${environment} ?`)
      await settled(joined, pasted)
      // Nor does it stay in a note, a summary or a helper's transcript (RT.R4-9).
      const chat = chats['stored']!
      for (const text of [`[fake:remember ${stored}]`, `[fake:delegate 1] ${environment}`])
        await settled(joined, await say(joined, chat, text))
      const [session] = rows(
        db,
        "SELECT session_id AS id FROM score_sessions WHERE agent_id = 'stored' AND session_id NOT LIKE 'sa_%'",
      )
      await joined.server.port.engines.engineOfRun(null, 'stored').compactSession!({
        agentId: 'stored',
        sessionId: String(session!['id']),
        keepRecent: 1,
      })
      for (const table of ['score_memory', 'subagents', 'score_tool_runs', 'tool_calls'])
        said.push([table, JSON.stringify(rows(db, `SELECT * FROM ${table}`))])
      said.push(['log after a paste', joined.log.join('\n')])
      said.push(['reply after a paste', shown(joined, pasted)])
      said.push([
        'transcript after a paste',
        JSON.stringify(rows(db, 'SELECT * FROM score_entries')),
      ])
      for (const [where, text] of said)
        for (const [name, one] of [
          ['stored', stored],
          ['environment', environment],
        ] as const)
          expect([where, name, holds(text, one)]).toEqual([where, name, false])
      await stop(joined)
    }),
    // Each case starts two servers: shrinking a failure would take minutes.
    { numRuns: 3, endOnFailure: true },
  )
  // The routes this is about did answer.
  for (const url of [
    '/api/model-providers',
    '/api/model-providers/stored-models/models',
    '/api/agents/stored/profile',
    '/api/reports',
    '/api/system/logs',
    '/api/tasks',
    '/api/routines',
  ])
    expect([...opened]).toContain(url)
}, 120_000)

test('with the real adapters a key is in the one header its vendor reads, and in nothing else of the request', async () => {
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      key.filter((one) => /^[\x21-\x7e]+$/.test(one)),
      fc.constantFrom('openai-compatible', 'openai', 'anthropic', 'google'),
      async (one, kind) => {
        const { db, ingest } = copyOf()
        const origin = 'https://models.example'
        db.sqlite
          .prepare('UPDATE model_providers SET kind = ?, base_url = ?, origin = ? WHERE id = ?')
          .run(kind, `${origin}/v1`, origin, 'example')
        const sent: { url: string; headers: Headers; body: string }[] = []
        vi.stubGlobal('fetch', async (url: unknown, init: RequestInit) => {
          sent.push({
            url: String(url),
            headers: new Headers(init.headers),
            body: String(init.body),
          })
          return new Response(new Uint8Array(fixture(kind as 'openai', 'text.sse')), {
            headers: { 'content-type': 'text/event-stream' },
          })
        })
        const errors: unknown[] = []
        try {
          const { engine, priceJob } = buildScoreParts({
            config: loadConfig({ SCORE_MODE: 'live', SCORE_HOME: newHome() }),
            db,
            ingest,
            environment: takeEnvironmentKeys({
              SCORE_KEY_EXAMPLE: one,
              SCORE_KEY_EXAMPLE_ORIGIN: origin,
            }),
            frozen: () => null,
            onError: (error) => errors.push(error),
          })
          expect(priceJob).toBeDefined()
          const answers: string[] = []
          for (const text of [`Is ${one} my key?`, 'And now?']) {
            const { runId } = await engine.startRun(turnFor(db, 'builder', text))
            expect((await ended(db, runId))['status']).toBe('completed')
            answers.push(chatTexts(db, runId).join(''))
          }
          await engine.close()
          expect(errors).toEqual([])
          expect(sent).toHaveLength(2)
          for (const { url, headers, body } of sent) {
            const holders = [...headers].filter(([, value]) => holds(value, one))
            expect(holders).toHaveLength(1)
            expect(holders[0]![0]).toMatch(/^(authorization|x-api-key|x-goog-api-key)$/)
            expect(holds(url, one) || holds(body, one)).toBe(false)
            expect(url.startsWith(`${origin}/`)).toBe(true)
          }
          // The second request holds the first turn, once, and its own question once.
          const count = (text: string) => sent[1]!.body.split(text).length - 1
          expect(answers[0]).not.toBe('')
          expect(count('[redacted]')).toBe(1)
          expect(count(JSON.stringify(answers[0]).slice(1, -1))).toBe(1)
          expect(count('And now?')).toBe(1)
          expect(holds(JSON.stringify(rows(db, 'SELECT * FROM score_entries')), one)).toBe(false)
          seen.add(kind)
        } finally {
          vi.unstubAllGlobals()
        }
      },
    ),
    {
      numRuns: 12,
      endOnFailure: true,
      examples: (['openai-compatible', 'openai', 'anthropic', 'google'] as const).map((kind, n) => [
        `made-up-key-of-the-adapters-${n}`,
        kind,
      ]),
    },
  )
  expect(seen.size).toBe(4)
}, 60_000)
