import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import {
  addAgent,
  boot,
  calls,
  coding,
  db,
  finished,
  home,
  makeRoom,
  pidAlive,
  processRows,
  rebootWith,
  replies,
  request,
  roomId,
  runRow,
  runs,
  say,
  setupCodingRuntime,
  spawned,
} from './coding-runtime-helpers.ts'
import { allEnded, answer, cards, grants, untilAsked } from './coding-asks-helpers.ts'

// LW-2: a long turn from the person's message to the answer, with the made-up Claude Code (fixtures/coding/fake-long.mjs).

setupCodingRuntime()

const TRIED = '2.1.358'
type Options = NonNullable<Parameters<typeof boot>[0]>
async function begin(options: Options = {}, permission = 'workspace-write'): Promise<void> {
  await rebootWith({ version: TRIED, ...options })
  await addAgent({ permission })
  db.sqlite.prepare("UPDATE coding_agents SET long_work = 1 WHERE id = 'coder'").run()
  await makeRoom()
}
const text = () => JSON.stringify(replies().map(({ parts }) => parts))
const stop = async () => {
  const at = db.sqlite
    .prepare("SELECT message_id AS id FROM message_runs WHERE state = 'active'")
    .get()!
  const said = await request('POST', `/api/rooms/${roomId}/messages/${at['id']}/stop`)
  expect(said.statusCode, said.body).toBeLessThan(300)
}
const until = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 20 })
const work = async () =>
  (await request('GET', `/api/coding-agents/runs/${runs()[0]!.id}/work`)).json()
const pending = () =>
  db.sqlite.prepare("SELECT count(*) AS n FROM message_runs WHERE state = 'pending'").get()!['n']
const quiet = () =>
  db.sqlite.prepare('SELECT quiet_since AS q FROM messages WHERE id = ?').get(replies()[0]!.id)![
    'q'
  ]
const running = (id: string) =>
  until(() =>
    expect(coding.workOf(runs()[0]!.id)?.commands.map((one) => one.id) ?? []).toContain(id),
  )

test('off for all: an ordinary turn is started as ever, and has no work to show', async () => {
  await rebootWith({ version: TRIED })
  await addAgent()
  await makeRoom()
  await say('@coder hello')
  await finished()
  const { args } = calls()[0]!
  expect(args).not.toContain('--input-format')
  expect(args.join(' ')).not.toContain('stdio')
  expect(calls()[0]!.env).toContain('CLAUDE_CODE_DISABLE_BACKGROUND_TASKS')
  expect(await work()).toEqual({ work: null })
})

test('a version it wasn’t tried with keeps today’s way, and that is said once', async () => {
  await begin({ version: '2.1.355' })
  await say('@coder hello')
  await finished()
  await say('@coder again')
  await finished(2)
  expect(calls()[0]!.args).not.toContain('--input-format')
  expect(text().match(/hasn’t been tried with Claude Code 2\.1\.355 for long work/g)).toHaveLength(
    1,
  )
})

test('how a long turn is started', async () => {
  await begin()
  await say('@coder [long:env]')
  await finished()
  const [call] = calls() as unknown as [
    { args: string[]; settings: string; appended: { content: string } },
  ]
  const after = (flag: string) => call.args[call.args.indexOf(flag) + 1]
  expect(after('--input-format')).toBe('stream-json')
  expect(after('--permission-prompt-tool')).toBe('stdio')
  expect(call.args).not.toContain('--mcp-config')
  expect(after('--disallowed-tools')).toMatch(/AskUserQuestion,Monitor$/)
  expect(call.appended.content).toMatch(/no time limit[^]*don’t get this text/)
  const settings = JSON.parse(call.settings)
  expect(settings).toMatchObject({
    worktree: { baseRef: 'head' },
    pluginConfigs: {
      'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } },
    },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ onFailure: 'block' }] }] },
  })
  expect(settings.permissions.deny.length).toBeGreaterThan(0)
  expect(JSON.parse((replies()[0]!.parts[0] as { text: string }).text)).toEqual({
    BASH_DEFAULT_TIMEOUT_MS: '86400000',
    BASH_MAX_TIMEOUT_MS: '86400000',
    CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
  })
  // Nothing of the turn stays behind in the agent's folder.
  expect(readdirSync(join(home, 'coding', 'coder'))).toEqual([])
})

test('a message during a step is read after it, answered by this turn, and by no other', async () => {
  await begin()
  await say('@coder [long:message]')
  await until(() => expect(runs()[0]?.status).toBe('running'))
  await say('@coder /review use tabs')
  await finished()
  expect(runs().map((run) => run.status)).toEqual(['completed'])
  expect(text()).toContain('/review use tabs')
  // It never begins with a word that the program could take for its own command.
  expect(text()).toContain('read: The person writes, while you work:')
  expect(pending()).toBe(0)
  expect(
    db.sqlite
      .prepare(
        'SELECT count(*) AS n FROM turn_messages WHERE turn_id IN (SELECT turn_id FROM message_runs)',
      )
      .get(),
  ).toEqual({ n: 2 })
  expect(calls()).toHaveLength(1)
})

test('a message that wasn’t read any more is answered by the next turn', async () => {
  await begin()
  await say('@coder [long:unread]')
  await until(() => expect(runs()[0]?.status).toBe('running'))
  await say('@coder [long:basic] and this')
  await finished(2)
  expect(calls().map((call) => call.prompt.includes('and this'))).toEqual([false, true])
  expect(runs().map((run) => run.status)).toEqual(['completed', 'completed'])
  expect(pending()).toBe(0)
})

test('two results with a command between them: one answer, and the command with its output', async () => {
  await begin()
  await say('@coder [long:background]')
  await running('bg1')
  // It rests until the command ends: that is no silence.
  await until(() => expect(coding.workOf(runs()[0]!.id)?.state).toBe('waiting'))
  await until(() => expect(quiet()).toBeNull())
  expect((await work()).work.commands[0]).toMatchObject({ id: 'bg1', state: 'running' })
  await finished()
  expect(runs()).toMatchObject([{ status: 'completed', input_tokens: 20, output_tokens: 4 }])
  expect(text()).toContain('ended.')
  const { work: over } = await work()
  expect(over).toMatchObject({
    state: 'ended',
    commands: [{ id: 'bg1', text: 'sleep bg1', state: 'done', exitCode: 0 }],
  })
  const url = `/api/coding-agents/runs/${runs()[0]!.id}/commands`
  expect((await request('GET', `${url}/bg1/output`)).json()).toEqual({
    ...{ text: 'output of bg1\n', cut: false },
  })
  expect((await request('GET', `${url}/other/output`)).statusCode).toBe(404)
})

test.each(['stop', 'deaf'])(
  'Stop with a command in the background (%s): nothing runs on',
  async (name) => {
    await begin({ graceMs: 300 })
    await say(`@coder [long:${name}]`)
    await running('bg1')
    const [run] = runs()
    await stop()
    await allEnded()
    expect(runRow(run!.id).status).toBe('cancelled')
    expect(processRows()).toEqual([])
    for (const pid of spawned) expect(pidAlive(-pid)).toBe(false)
    expect(coding.workOf(run!.id)).toMatchObject({
      state: 'ended',
      commands: [{ state: 'stopped' }],
    })
    expect(existsSync(join(home, 'coding', 'coder', `places-${run!.id}`))).toBe(false)
  },
)

test('LW2-d: Stop at any moment: nothing runs on', async () => {
  await begin({ graceMs: 200 })
  await fc.assert(
    fc.asyncProperty(
      ...([fc.constantFrom('stop', 'deaf', 'background', 'hang'), fc.nat(900)] as const),
      async (name, after) => {
        const before = runs().length
        await say(`@coder [long:${name}]`)
        await until(() => expect(runs()).toHaveLength(before + 1))
        await new Promise((resolve) => setTimeout(resolve, after))
        await stop()
        await allEnded()
        expect(runs().at(-1)!.status).toBe('cancelled')
        expect(processRows()).toEqual([])
        for (const pid of spawned) expect(pidAlive(-pid)).toBe(false)
      },
    ),
    { numRuns: 6 },
  )
}, 60_000)

test('no end by the clock: the limit of an ordinary turn doesn’t end a long one', async () => {
  await begin({ maxTurnMs: 200 })
  await say('@coder [long:background]')
  await finished()
  expect(runs()[0]).toMatchObject({ status: 'completed', error: null })
})

test('an ordinary question: "always" holds until this long work ends, then no more', async () => {
  await begin()
  await say('@coder [long:ask]')
  const [card] = await untilAsked()
  expect(card).toMatchObject({ expiresAt: null })
  expect(JSON.stringify(card)).toContain('until this long work ends')
  await answer(card!.id, 'session')
  await allEnded()
  expect(text()).toContain('allow')
  expect(grants()).toMatchObject([{ ended_at: expect.any(String) }])
})

test('the "ask" of a check: with its words, without "always", and a no is kept', async () => {
  await begin()
  await say('@coder [long:ask-hook]')
  const [card] = await untilAsked()
  expect(card!.choices).toEqual(['once', 'deny'])
  expect(JSON.stringify(card)).toContain('The project wants a person to look.')
  await answer(card!.id, 'deny')
  await allEnded()
  expect(text()).toContain('deny: The person didn')
})

test.each(['once', 'deny'] as const)(
  'nobody answers: the program goes on, the card stays, and its "%s" is told to the turn',
  async (choice) => {
    await begin({ askTimes: { waitMs: 150 } })
    await say('@coder [long:ask]')
    const [card] = await untilAsked()
    await until(() => expect(text()).toContain('Nobody has answered yet'))
    await until(() => expect(runs()[0]!.status).toBe('running'))
    expect(cards()).toMatchObject([{ status: 'pending' }])
    // Everything else is done, and it still waits for the answer.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(runs()[0]!.status).toBe('running')
    await answer(card!.id, choice)
    await allEnded()
    expect(cards()).toHaveLength(1)
    expect(runs()[0]!.status).toBe('completed')
    expect(text()).toContain(choice === 'once' ? 'toolu_ask2 allow' : 'The person said no')
    // The yes was for the call that was asked about, and the later one that used it stands beside it.
    expect(db.sqlite.prepare('SELECT tool_use_id, used_call FROM coding_allows').all()).toEqual(
      choice === 'once' ? [{ tool_use_id: 'toolu_ask1', used_call: 'toolu_ask2' }] : [],
    )
  },
)

test('Stop while a card stays open closes the card with the turn', async () => {
  await begin({ askTimes: { waitMs: 150 } })
  await say('@coder [long:ask]')
  await untilAsked()
  await until(() => expect(text()).toContain('Nobody has answered yet'))
  await stop()
  await allEnded()
  expect(cards()).toMatchObject([{ status: 'withdrawn' }])
})
