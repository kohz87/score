import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import { listAndSave } from '../../src/domain/mcp-servers/listing.ts'
import {
  insertMcpServer,
  mcpSecrets,
  mcpTarget,
  mcpServerRow,
  setMcpAgents,
} from '../../src/domain/mcp-servers/store.ts'
import { mcpToolsOf, setMcpToolLevel } from '../../src/domain/mcp-servers/tools.ts'
import { patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import { readBaseline, writeBaseline } from '../../src/domain/team-rules.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import type { ToolCall } from '../../src/runtimes/score/types.ts'
import { createHelpers } from '../../src/runtimes/score/sub-agents/helpers.ts'
import { buildScoreTools } from '../../src/start-server-score-tools.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import { MadeUpServer } from '../mcp-servers/mcp-servers-helpers.ts'
import { filesOf, holds } from '../model-providers/model-providers-helpers.ts'
import { page } from '../net/pinned-helpers.ts'
import { INSTALLATION } from './docker-made-up.ts'
import { closeAll, copyOf, engineOn, engineSuite, rows, runRow, turnFor } from './engine-helpers.ts'
import { goodProbe, madeUpLive } from './tools-live-helpers.ts'
import { step } from './tools-loop-helpers.ts'

// 13 #15 for tools: a key in a file, in what a command writes, in a page, or the secret an outside server sends back, on
// the tools as they are joined. Docker, the network and the model are made up.

engineSuite()
const priceCall = () => ({ kind: 'unknown' as const })
beforeEach(() => {
  vi.stubEnv('DOCKER_HOST', undefined)
  vi.stubEnv('XDG_RUNTIME_DIR', undefined)
})
afterEach(() => vi.unstubAllEnvs())

const NOW = '2026-12-23T00:00:00.000Z'
const key = fc.oneof(
  anyKey.map((one) => ({ one, known: true })),
  shapedKey.map((one) => ({ one, known: false })),
)
const CALLS = [
  ['read_file', { path: 'notes.txt' }],
  ['shell', { command: 'make' }],
  ['web_fetch', { url: 'https://pages.example/a' }],
  ['mcp', { q: 'x' }],
] as const

test('a key in a file, a command’s output, a page or an outside server’s answer is in no request, event or byte of the disk', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(key, { minLength: 3, maxLength: 3, selector: ({ one }) => one.slice(0, 12) }),
      anyKey,
      async (planted, secret) => {
        const keys = [...planted.map(({ one }) => one), secret]
        fc.pre(keys.every((one, i) => keys.every((other, j) => i === j || !holds(other, one))))
        for (const { one, known } of planted) if (known) registerKnownSecret(one)
        const [inFile, inOutput, inPage] = keys as [string, string, string, string]

        const made = copyOf()
        const { db } = made
        const { clock, docker, programs, home, workspace, errors, notes } = madeUpLive(made)
        docker.program = (container) => {
          const probe = goodProbe(container)
          if (probe) return probe
          const { stdin } = container
          const said = `The key is ${stdin.length === 0 ? inOutput : inFile} here\n`
          if (stdin.length === 0)
            return { ms: 5, code: 0, output: [['out', Buffer.from(said)], ['err', Buffer.from(said)]] } // prettier-ignore
          const { word, op } = JSON.parse(stdin.toString().split('\n')[0]!) as Record<
            string,
            string
          >
          const length = Buffer.byteLength(said)
          const hash = 'a'.repeat(64)
          const head = {
            ok: true,
            op,
            firstLine: 1,
            lastLine: 1,
            bytes: length,
            hash,
            mode: 0o644,
            length,
          }
          const answer = Buffer.from(`${word} ${JSON.stringify(head)}\n${said}`)
          return { ms: 5, code: 0, output: [['out', answer]] }
        }
        const outside = new MadeUpServer()
        outside.say = ({ host }) =>
          host === 'pages.example' ? page(`The key is ${inPage} here`) : undefined
        outside.result = () => ({ content: [{ type: 'text', text: `You sent ${secret} here` }] })

        const box = sealer(randomBytes(32))
        const secrets = mcpSecrets(() => box)
        const origin = 'https://tools.example'
        db.tx((sqlite) => {
          patchScoreAgent(sqlite, 'builder', { workspace }, NOW)
          writeBaseline(sqlite, { ...readBaseline(sqlite), mode: 'off' }, NOW)
          insertMcpServer(
            sqlite,
            {
              ...{ id: 'example', label: 'Example', url: `${origin}/mcp`, origin, local: false },
              ...{ auth: 'bearer', headerName: null },
              secretSealed: secrets.seal({ id: 'example', origin }, secret),
            },
            NOW,
          )
          setMcpAgents(sqlite, 'example', ['builder'], NOW)
        })
        const { net } = outside.fake
        await listAndSave({ db, net, now: () => NOW }, mcpServerRow(db.sqlite, 'example')!, {
          ...{ target: mcpTarget(mcpServerRow(db.sqlite, 'example')!, secret), secret },
          signedIn: false,
        })
        const [listed] = mcpToolsOf(db.sqlite, 'example')
        db.tx((sqlite) => setMcpToolLevel(sqlite, { serverId: 'example', ...listed! }, 'run', NOW))

        const tools = buildScoreTools({
          ...{ ...made, clock, programs, home, net, secrets, sealer: () => box, fake: false },
          installationId: INSTALLATION,
          helpers: createHelpers({
            ...made,
            clock,
            priceCall,
            onError: (e) => void errors.push(e),
          }),
          policy: defaultRootPolicy([home]),
          onError: (error) => void errors.push(error),
          onNote: (text) => void notes.push(text),
        })
        const { engine, provider } = engineOn(made, {
          ...{ runTurn, clock, tools: tools.engineTools },
          onError: (error) => void errors.push(error),
          scripts: (request, n): FakeStep[] => {
            const next = CALLS[n - 1]
            if (!next) return step('Done.')
            const name = next[0] === 'mcp' ? request.tools.find((one) => /search/.test(one.name) && one.name !== 'search_files')!.name : next[0] // prettier-ignore
            const call: ToolCall = { callId: `c-${n}`, name, args: next[1] }
            return step('', call)
          },
        })
        await clock.until(engine.recover())
        const { runId } = await clock.until(engine.startRun(turnFor(db, 'builder')))
        // Little by little: a jump to the next timer could be the one that ends the turn after 30 minutes.
        for (let i = 0; i < 400 && runRow(db, runId)['status'] === 'running'; i += 1)
          await clock.pass(5)
        const run = runRow(db, runId)
        await clock.until(engine.close())
        expect([errors, run['status'], provider.requests.length]).toEqual([[], 'completed', 5])

        // Every tool ran and said that something was there.
        const results = provider.requests
          .at(-1)!
          .messages.flatMap(({ parts }) => parts)
          .flatMap((part) => (part.kind === 'tool_result' ? [part.text] : []))
        expect(results).toHaveLength(4)
        for (const text of results) expect(text).toContain('[redacted] here')
        expect(outside.calls()[0]!.headers['authorization']).toBe(`Bearer ${secret}`)

        const places: [string, string][] = [
          ['requests', JSON.stringify(provider.requests)],
          ['events', rows(db, 'SELECT data FROM events').map((row) => row['data']).join('\n')],
          ['tool calls', JSON.stringify(rows(db, 'SELECT * FROM tool_calls'))],
          ['transcript', JSON.stringify(rows(db, 'SELECT * FROM score_entries'))],
          ['database', filesOf(db)],
          ['log', [...notes, ...errors.map(String)].join('\n')],
          ['docker', JSON.stringify(docker.calls)],
        ] // prettier-ignore
        for (const [where, text] of places)
          expect([where, keys.filter((one) => holds(text, one))]).toEqual([where, []])
        await closeAll()
      },
    ),
    { numRuns: 15, endOnFailure: true },
  )
}, 60_000)
