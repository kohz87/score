import type { MessagePart } from '@score/contract'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import {
  allEnded,
  allows,
  answer,
  cards,
  grants,
  untilAsked,
  waiting,
} from './coding-asks-helpers.ts'
import { handedTurn } from './personal-helpers.ts'
import {
  addAgent,
  calls,
  coding,
  db,
  home,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  runs,
  say,
  setEnv,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'

// RT.CC-11: the whole way with the stand-in program: its question goes through the real bridge and socket, becomes a card,
// and the answer goes back.
setupCodingRuntime()

const steps = () =>
  replies()
    .flatMap((message) => message.parts)
    .filter((part): part is Extract<MessagePart, { kind: 'tool' }> => part.kind === 'tool')

async function start(fixture: string, over: Record<string, unknown> = {}) {
  await addAgent({ permission: 'workspace-write', ...over })
  await makeRoom()
  await say(`@coder [fixture:${fixture}]`)
}

test('a command becomes a card with the whole of it, and a yes lets it run', async () => {
  await start('asks')
  const [card] = await untilAsked()
  expect(card).toMatchObject({
    ...{ origin: 'score-agent', actionable: true, agentId: 'coder' },
    title: 'Run a command on this computer',
    command: 'npm run build -- --mode staging',
    // `npm` runs what the folder's files say, so there is no "always" for it.
    choices: ['once', 'deny'],
    sandbox: { kind: 'local', network: true, folder: workspace },
    program: { name: 'Claude Code', words: 'Builds the staging version', hides: false },
  })
  // It stands in the chat, and the reply isn't called silent while it waits.
  expect(replies().some((m) => m.parts.some((p) => p.kind === 'approval'))).toBe(true)
  expect(runs()[0]!.status).toBe('waiting_for_approval')
  const quiet = db.sqlite.prepare('SELECT quiet_since FROM messages WHERE streaming = 1').get()
  expect(quiet).toEqual({ quiet_since: null })

  expect((await answer(card!.id, 'once')).statusCode).toBe(202)
  await allEnded()
  expect(runs()[0]!.status).toBe('completed')
  expect(steps()).toMatchObject([{ tool: 'Bash', status: 'ok', result: 'done' }])
  expect(allows()).toMatchObject([
    { tool_use_id: 'toolu_ask1', allowed_by: 'approval', approval_id: card!.id },
  ])
  expect(grants()).toEqual([])
  const { args } = calls()[0]!
  expect(args.join(' ')).toContain(
    '--permission-prompts host --permission-prompt-tool mcp__score__ask --mcp-config ',
  )
  const denied = args[args.indexOf('--disallowed-tools') + 1]!.split(',')
  expect(denied).toContain('AskUserQuestion')
  // Its own settings decide what it asks, so no tool of its may write them; it still reads them.
  for (const path of ['**/.claude/settings*.json', '**/.claude/hooks/**', '**/.mcp.json'])
    expect(denied).toContain(`Edit(//${path})`)
  expect(denied.filter((rule) => rule.startsWith('Read(') && rule.includes('settings'))).toEqual([])
  // Both can write elsewhere (`--output`), so they are asked for like the rest.
  expect(args[args.indexOf('--allowed-tools') + 1]).toBe('Bash(git status:*),Bash(ls:*)')
  // The files with the token went with the run.
  expect(readdirSync(join(home, 'coding', 'coder')).filter((n) => /^(ask|mcp)-/.test(n))).toEqual(
    [],
  )
})

test('a no goes back as a sentence, and the turn goes on', async () => {
  await start('asks')
  const [card] = await untilAsked()
  await answer(card!.id, 'deny')
  await allEnded()
  expect(runs()[0]!.status).toBe('completed')
  expect(steps()).toMatchObject([
    { tool: 'Bash', status: 'error', result: "The person didn't allow this." },
  ])
  expect(allows()).toEqual([])
})

test('"Always for this job" covers the same command only, and ends with the folder', async () => {
  await start('askstwice')
  const [card] = await untilAsked()
  await answer(card!.id, 'session')
  await allEnded()
  expect(cards()).toHaveLength(1)
  expect(allows().map((row) => row.allowed_by)).toEqual(['approval', 'grant'])
  expect(grants()).toMatchObject([{ ended_at: null }])
  await say('@coder [fixture:askstwice]')
  await allEnded(2)
  expect(cards()).toHaveLength(1)
  expect(allows()).toHaveLength(4)
  // Another command of the same program still asks, in the same job too.
  await say('@coder [fixture:asks]')
  const [other] = await untilAsked()
  await answer(other!.id, 'deny')
  await allEnded(3)
  await request('PATCH', '/api/coding-agents/coder', { permission: 'read-only' })
  expect(grants().every((grant) => grant.ended_at !== null)).toBe(true)
  await request('PATCH', '/api/coding-agents/coder', { permission: 'workspace-write' })
  await say('@coder [fixture:askstwice]')
  await untilAsked()
})

test('several questions at once each have their card; a key is hidden and the card says so', async () => {
  await start('asksmany')
  const [bash, page, file] = await untilAsked(3)
  expect(bash!.description).toMatch(/Warnings: /)
  expect(bash!.program).toMatchObject({ hides: false, words: 'Clears the build folder' })
  expect(page).toMatchObject({ title: 'Open a web page', program: { words: null } })
  expect(page!.command).toBe(
    'https://docs.example.com/guide?page=2\n\nWhat it asks about the page:\nWhat are the steps?',
  )
  expect(page!.grant).toMatch(/^Every page of docs\.example\.com/)
  expect(file).toMatchObject({ title: 'Write a file', program: { hides: true } })
  expect(file!.command).toMatch(
    /^\/srv\/example\/notes\.md\n\n\+ # Notes\n\+ Line 1 of the notes\n/,
  )
  expect(file!.command).toContain('+ Line 39 of the notes')
  expect(JSON.stringify(cards())).not.toContain('made0up1')
  const kept = db.sqlite.prepare('SELECT shown FROM coding_asks').all()
  expect(JSON.stringify(kept)).not.toContain('made0up1')

  await answer(page!.id, 'once')
  await vi.waitFor(() => expect(waiting()).toHaveLength(2))
  expect(runs()[0]!.status).toBe('waiting_for_approval')
  await answer(bash!.id, 'deny')
  await answer(file!.id, 'once')
  await allEnded()
  expect(steps().map((step) => step.status)).toEqual(['error', 'ok', 'ok'])
})

test('a question of a subagent says so', async () => {
  await start('asksub')
  const [card] = await untilAsked()
  expect(card!.subagentId).toBe(`${runs()[0]!.id}:toolu_agent`)
  await answer(card!.id, 'once')
  await allEnded()
  expect(runs()[0]!.status).toBe('completed')
})

test('what Score keeps from every agent is refused and nobody is asked', async () => {
  await start('askskept')
  await allEnded()
  expect(cards()).toEqual([])
  expect(steps()[0]).toMatchObject({ status: 'error' })
  expect(steps()[0]!.result).toMatch(/^Score keeps this from every agent/)
})

test('the team’s Never list counts, also when it changes while a card waits', async () => {
  await start('asks')
  const [card] = await untilAsked()
  db.sqlite
    .prepare(
      `INSERT INTO team_rules (id, mode, go_ahead, never, updated_at) VALUES (1, 'manual', '[]', '["npm run build*"]', ?)
       ON CONFLICT (id) DO UPDATE SET never = excluded.never`,
    )
    .run(new Date().toISOString())
  await answer(card!.id, 'once')
  await allEnded()
  expect(steps()[0]).toMatchObject({ result: "This is on the team's Never list." })
  await say('@coder [fixture:asks]')
  await allEnded(2)
  expect(cards()).toHaveLength(1)
  expect(allows()).toEqual([])
})

test('a file that leads elsewhere by the time of the yes isn’t the one that was asked for', async () => {
  const [first, second] = ['first', 'second'].map((name) => join(home, '..', name))
  for (const folder of [first!, second!]) mkdirSync(folder)
  const link = join(workspace, 'out')
  symlinkSync(first!, link)
  await start('askslink')
  const [card] = await untilAsked()
  expect(card!.command).toContain(`This leads to ${first}/notes.md`)
  rmSync(link)
  symlinkSync(second!, link)
  await answer(card!.id, 'once')
  await allEnded()
  expect(allows()).toEqual([])
  expect(steps()).toMatchObject([{ tool: 'Write', status: 'error' }])
})

test('Stop closes the card and says so, and an answer after it lets nothing run', async () => {
  await start('asks')
  const [card] = await untilAsked()
  await coding.stopRun({ agentId: 'coder', runId: runs()[0]!.id })
  await allEnded()
  expect(runs()[0]!.status).toBe('cancelled')
  expect(cards()[0]).toMatchObject({ closedReason: 'stopped', actionable: false })
  expect((await answer(card!.id, 'once')).statusCode).toBe(409)
  expect(allows()).toEqual([])
})

test('a new start of Score closes the card and says so', async () => {
  await start('asks')
  await untilAsked()
  await rebootWith({})
  await coding.recover()
  expect(runs()[0]!.status).toBe('interrupted')
  expect(cards()[0]).toMatchObject({ closedReason: 'restarted', actionable: false })
  expect(allows()).toEqual([])
})

test('another level while a card waits closes it, and the program hears it', async () => {
  await start('asks')
  await untilAsked()
  await request('PATCH', '/api/coding-agents/coder', { permission: 'read-only' })
  await allEnded()
  expect(cards()[0]).toMatchObject({ closedReason: 'settings_changed' })
  expect(steps()[0]!.result).toBe("The agent's settings changed, so this wasn't allowed.")
})

test('nobody answers: it is refused after its time, and the turn’s own time stood still', async () => {
  await rebootWith({ maxTurnMs: 2_500, askTimes: { waitMs: 3_500 } })
  await start('asks')
  await untilAsked()
  await allEnded()
  expect(cards()[0]).toMatchObject({ status: 'expired', closedReason: 'expired' })
  expect(runs()[0]).toMatchObject({ status: 'completed', error: null })
  expect(steps()[0]!.result).toBe("Nobody answered in time, so this wasn't allowed.")
})

test('Read only and Full access ask nothing, as before', async () => {
  await start('asks', { permission: 'read-only' })
  await allEnded()
  const { args } = calls()[0]!
  expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none')
  expect(args).not.toContain('--mcp-config')
  expect(cards()).toEqual([])
  db.sqlite.prepare("UPDATE coding_agents SET permission = 'full'").run()
  await say('@coder [fixture:asks]')
  await allEnded(2)
  expect(calls()[1]!.args).not.toContain('--mcp-config')
  expect(cards()).toEqual([])
})

test('work nobody watches asks nobody: a schedule’s, and a step of an orchestration', async () => {
  await addAgent({ permission: 'workspace-write' })
  await request('PATCH', '/api/coding-agents/coder', { maySchedule: true })
  await makeRoom()
  const run = (began: 'person' | 'schedule', owner?: 'orchestration') =>
    coding.startRun({
      ...{ agentId: 'coder', input: '[fixture:asks]', turnId: handedTurn('coder', began) },
      ...(owner ? { owner } : {}),
    })
  await run('schedule')
  await run('person', 'orchestration')
  await allEnded(2)
  expect(cards()).toEqual([])
  for (const { args } of calls()) {
    expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none')
    expect(args).not.toContain('--mcp-config')
    // The settings are kept there too: what such a turn wrote would count in a chat.
    expect(args[args.indexOf('--disallowed-tools') + 1]).toContain(
      'Edit(//**/.claude/settings*.json)',
    )
  }
  // The same turn asks when a person began it.
  await run('person')
  await untilAsked()
})

test('a version whose help reads otherwise asks nobody, keeps its rights and says so once', async () => {
  const { writeFileSync } = await import('node:fs')
  const help = join(home, 'help.txt')
  writeFileSync(help, 'Usage: claude\n\nOptions:\n  --permission-prompts <target>  "none" only\n')
  setEnv('SCORE_CODING_FAKE_HELP', help)
  await rebootWith({})
  await start('asks')
  await allEnded()
  const { args } = calls()[0]!
  expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none')
  expect(args[args.indexOf('--permission-mode') + 1]).toBe('acceptEdits')
  expect(cards()).toEqual([])
  const said = () =>
    replies().filter((m) => JSON.stringify(m.parts).includes('can’t pass its questions on')).length
  await vi.waitFor(() => expect(said()).toBe(1))
  await say('@coder [fixture:asks]')
  await allEnded(2)
  expect(said()).toBe(1)
  expect(existsSync(help)).toBe(true)
})

test('deleting the chat takes the cards and their texts with it', async () => {
  await start('askstwice')
  const [card] = await untilAsked()
  await answer(card!.id, 'session')
  await allEnded()
  const { name } = db.sqlite.prepare('SELECT name FROM rooms WHERE id = ?').get(roomId)!
  const gone = await request('DELETE', `/api/rooms/${roomId}`, { confirm: name })
  expect(gone.statusCode, gone.body).toBeLessThan(300)
  for (const table of ['coding_asks', 'coding_grants', 'coding_allows'])
    expect(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
})
