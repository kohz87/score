import type { Approval, ApprovalChoice, ListAnswer } from '@score/contract'
import { randomBytes } from 'node:crypto'
import { sealer } from '../../src/auth/sealing.ts'
import { approvalView, readApprovalRow } from '../../src/domain/approval-store.ts'
import {
  insertMcpServer,
  mcpSecrets,
  mcpTarget,
  setMcpAgents,
} from '../../src/domain/mcp-servers/store.ts'
import {
  mcpToolsFor,
  saveMcpTools,
  setMcpToolLevel,
  usableTools,
} from '../../src/domain/mcp-servers/tools.ts'
import { MadeUpServices } from '../../src/fake/connector-services.ts'
import { listMcpTools } from '../../src/net/mcp-client.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { countRefusals, runStep, type ToolDeps } from '../../src/runtimes/score/tool-step.ts'
import { createKnownItems } from '../../src/runtimes/score/tools/known-items.ts'
import { createMcpTool } from '../../src/runtimes/score/tools/mcp-tool.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import type { ToolResult } from '../../src/runtimes/score/tools/types.ts'
import { AT, copyOf, rows } from './engine-helpers.ts'
import { DOCKER, gateOn, openRun, tick } from './gate-helpers.ts'

// Connectors that ask, over the real gate, steps, client and outbox: only Gmail is made up, and the person is the test.

export const TOKEN = 'made-up-token-of-gmail'
const URL_OF_GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1'

export async function asksWorld({
  asksBy = 'result' as 'result' | 'stream',
  level = 'ask' as 'ask' | 'run',
  /** As the gate goes on after a card. */
  resume = () => Promise.resolve(),
} = {}) {
  const made = copyOf()
  const { sqlite } = made.db
  const services = new MadeUpServices()
  const { gmail } = services
  gmail.asksBy = asksBy
  const given = { issuer: 'accounts.google.com', clientId: 'c', scope: 'mail', family: 'f' }
  services.access.set(TOKEN, { ...given, host: 'gmailmcp.googleapis.com' })
  const box = sealer(randomBytes(32))
  const secrets = mcpSecrets(() => box)
  const row = {
    ...{
      id: 'gmail',
      label: 'Gmail',
      url: URL_OF_GMAIL,
      origin: 'https://gmailmcp.googleapis.com',
    },
    ...{ local: false, auth: 'bearer' as const, headerName: null },
    secretSealed: secrets.seal({ id: 'gmail', origin: 'https://gmailmcp.googleapis.com' }, TOKEN),
  }
  const listed = await listMcpTools(
    mcpTarget(row, TOKEN),
    new AbortController().signal,
    services.net,
  )
  made.db.tx((tx) => {
    insertMcpServer(tx, row, AT)
    saveMcpTools(tx, 'gmail', usableTools(listed, null), AT)
    setMcpAgents(tx, 'gmail', ['builder'], AT)
    for (const { serverId, name, toolDigest: digest } of mcpToolsFor(tx, 'builder'))
      setMcpToolLevel(
        ...([tx, { serverId, name, digest }, name === 'trash_thread' ? level : 'run', AT] as const),
      )
  })
  const known = createKnownItems()
  const world = gateOn(made, { known, resume })
  const text = (bytes: Buffer) => toolText(bytes, redactKeys)
  const tools = mcpToolsFor(sqlite, 'builder')
  const table = nameTable(tools)
  const mcp = createMcpTool({ db: made.db, secrets, toolText: text, net: services.net, known })
  const none = { run: () => Promise.reject(new Error('Not in this test')) }
  const run = openRun(made.db, 'r')
  const stop = new AbortController()
  const results = new Map<string, ToolResult>()
  const answers = (requestId: string) => {
    const [card] = rows(
      made.db,
      `SELECT decision_choice AS choice FROM approvals WHERE decision_by = 'you' AND id IN
         (SELECT approval_id FROM approval_list_calls WHERE request_id = ?) ORDER BY rowid DESC`,
      requestId,
    )
    return card ? (card['choice'] === 'deny' ? 'no' : 'yes') : null
  }
  const deps: ToolDeps = {
    gate: world.gate,
    run: { ...run, place: DOCKER, table },
    runners: {
      ...{ shell: none, read_file: none, search_files: none, write_file: none, edit_file: none },
      ...{ web_fetch: none, web_search: none, own: none, browser: none, desktop: none, mcp },
    },
    results: {
      started: () => Promise.resolve(),
      done: ({ requestId }, result) => Promise.resolve(void results.set(requestId, result)),
    },
    refusals: countRefusals(answers),
    onError: (error) => void world.errors.push(error),
  }
  let steps = 0
  const nameOf = (tool: string) => table.toModel({ serverId: 'gmail', name: tool })!
  /** The model makes these calls in one answer. */
  const step = (...calls: [tool: string, args: object][]) => {
    steps += 1
    const at = steps
    return runStep(
      calls.map(([tool, args], i) => ({
        ...{ requestId: `r:${at}:${i + 1}`, runId: 'r', step: at, call: i + 1 },
        ...{ name: nameOf(tool), args },
      })),
      deps,
      stop.signal,
    )
  }
  const ids = gmail.mails.map(({ id }) => id)
  const cards = (): Approval[] =>
    world.cards().map((card) =>
      approvalView(sqlite, readApprovalRow(sqlite, String(card['id']))!, {
        now: world.clock.now(),
      }),
    )
  return {
    ...{
      ...world,
      sqlite,
      services,
      gmail,
      known,
      results,
      ids,
      stop,
      run,
      step,
      mcp,
      table,
    },
    find: () => step(['search_threads', { q: '' }]),
    trash: (...at: number[]) =>
      step(...at.map((n): [string, object] => ['trash_thread', { threadId: ids[n - 1] }])),
    asked: cards,
    /** Waits until there is a card nobody answered. */
    async card(): Promise<Approval> {
      for (let i = 0; i < 400; i += 1) {
        const open = cards().find((card) => card.status === 'pending')
        if (open) return open
        await tick(2)
      }
      throw new Error(`No card came: ${world.errors.map(String).join('; ')}`)
    },
    /** As the page does it: a yes on a card of one call says that this one was shown. */
    async press(choice: ApprovalChoice, list: ListAnswer = {}) {
      const alone = choice !== 'deny' && cards().at(-1)?.list?.calls.length === 1
      expectTaken(await world.answer(choice, { ...(alone && { ticked: [1] }), ...list }))
    },
    /** Gmail asks in its own words and the person says yes for this once; `remember`: also for the same question later. */
    async pressGmail(remember = false): Promise<Approval> {
      const card = await this.card()
      if (card.list!.asks !== 'server') throw new Error('This card is Score’s own')
      await this.press('once', { ticked: all(card), answer: ONCE, ...(remember && { remember }) })
      return card
    },
    /** The questions that were answered for good. */
    answered: () => rows(made.db, 'SELECT * FROM answered_questions ORDER BY rowid'),
    confirms: () => rows(made.db, 'SELECT * FROM server_confirms ORDER BY rowid'),
    /** The calls of a tool that went to the server. */
    sent: (tool = 'trash_thread') =>
      services.sent
        .filter(({ body }) => body.includes('"tools/call"') && body.includes(tool))
        .map(({ body }) => JSON.parse(body) as { params: Record<string, unknown> }),
  }
}
export type AsksWorld = Awaited<ReturnType<typeof asksWorld>>

function expectTaken(taken: boolean): void {
  if (!taken) throw new Error('The card took no answer')
}
export const ONCE = { approval_choice: 'ALLOW_ONCE' }
export const all = (card: Approval): number[] => card.list!.calls.map(({ n }) => n)
