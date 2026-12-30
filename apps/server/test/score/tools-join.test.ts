import { expect, test, vi } from 'vitest'
import { calls, say, settled, start, stop, until } from './join-helpers.ts'
import {
  addWorker,
  cards,
  closedReason,
  decide,
  said,
  status,
  toolRows,
  waitingCard,
} from './tools-join-helpers.ts'
import { rows } from './engine-helpers.ts'

// 13 #23 for tools: fake mode with whole turns that use them, while nothing may start a process. No test can reach the
// network or look a name up (`helpers/no-network.ts`).

const started = vi.hoisted(() => ({ list: [] as string[] }))
vi.mock('node:child_process', async (original) => {
  const real = await original<Record<string, unknown>>()
  // Git is for the notes' folder and python for the check of the coding programs' starter. Neither is a tool.
  const known = /^(?:git|(?:.*\/)?python3)$/
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork', 'exec', 'execSync']
  const guarded = (name: string) => {
    const work = real[name] as (...args: unknown[]) => unknown
    const guard = (...args: unknown[]) => {
      started.list.push(String(args[0]))
      if (!known.test(String(args[0]))) throw new Error(`Fake mode started ${String(args[0])}`)
      return work(...args)
    }
    return Object.assign(guard, work)
  }
  return { ...real, ...Object.fromEntries(names.map((name) => [name, guarded(name)])) }
})
const NOT_ALLOWED = "The command did not run: The person didn't allow this."

test('a command runs, a dangerous one waits for the person and runs once, and nothing leaves this computer', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const run = await say(joined, chat, 'Look around [fake:tool]')
  await settled(joined, run)
  expect(said(joined, run)).toBe('The command ran: README.md\nbuild')
  expect(toolRows(joined, run)).toMatchObject([{ state: 'ok' }])
  expect(calls(joined, run)).toHaveLength(2)

  const second = await say(joined, chat, 'Tidy up [fake:dangerous]')
  const card = await waitingCard(joined, second)
  expect(card).toMatchObject({ origin: 'score-agent', command: 'rm -rf build', profile: id })
  expect([toolRows(joined, second), status(joined, second)]).toEqual([[], 'waiting_for_approval'])
  const answers = await Promise.all([1, 2].map(() => decide(joined, card, 'once')))
  expect(answers.some(({ statusCode }) => statusCode < 300)).toBe(true)
  await settled(joined, second)
  expect(said(joined, second)).toBe('The command ran: Removed 1 file(s) of build.')
  expect(toolRows(joined, second)).toMatchObject([{ state: 'ok' }])

  // The folder of the next turn is the one the last command left.
  const third = await say(joined, chat, 'And again [fake:dangerous]')
  await decide(joined, await waitingCard(joined, third), 'deny')
  await settled(joined, third)
  expect(said(joined, third)).toBe(NOT_ALLOWED)
  expect(toolRows(joined, third)).toEqual([])
  const fourth = await say(joined, chat, 'What is left? [fake:tool]')
  await settled(joined, fourth)
  expect(said(joined, fourth)).toBe('The command ran: README.md')

  expect(await joined.api('GET', '/api/settings/sandbox')).toEqual({
    docker: { ready: true, reason: null },
    local: { ready: true, reason: null, note: null },
    // With the made-up desks of RT.R6-8.
    desk: { ready: true, reason: null },
    desktop: { ready: true, reason: null },
  })
  await stop(joined)
  expect(started.list.filter((name) => /docker|bwrap|systemd|prlimit/.test(name))).toEqual([])
  expect(joined.log.join('\n')).not.toMatch(/Fake mode started|outside this machine|global fetch/)
}, 60_000)

test('an agent without a folder is told of no command, and one that loses it asks nobody any more', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const run = await say(joined, chat, 'Tidy up [fake:dangerous]')
  await waitingCard(joined, run)
  await joined.api('PATCH', `/api/agents/${id}/profile`, { workspace: null })
  await settled(joined, run)
  expect(said(joined, run)).toBe("The command did not run: The agent's settings changed.")
  expect(cards(joined, run)).toMatchObject([
    { status: 'withdrawn', closed_reason: 'settings_changed' },
  ])
  expect(await closedReason(joined, run)).toBe('settings_changed')
  expect(toolRows(joined, run)).toEqual([])
  const next = await say(joined, chat, 'Look around [fake:tool]')
  await settled(joined, next)
  expect(said(joined, next)).toBe('I have no tool for commands here.')
}, 60_000)

test('Stop while the card waits closes it, and the answer that comes later runs nothing', async () => {
  const joined = await start()
  const { chat } = await addWorker(joined)
  const run = await say(joined, chat, 'Tidy up [fake:dangerous]')
  const card = await waitingCard(joined, run)
  await joined.api('POST', `/api/jobs/${chat.id}/stop`, {})
  await until(() => status(joined, run) === 'cancelled')
  expect((await decide(joined, card, 'once')).statusCode).toBeGreaterThanOrEqual(400)
  expect(cards(joined, run)).toMatchObject([{ status: 'withdrawn' }])
  expect(await closedReason(joined, run)).toBe('stopped')
  expect(toolRows(joined, run)).toEqual([])
  expect(rows(joined.server.db, "SELECT 1 FROM agent_questions WHERE status = 'pending'")).toEqual(
    [],
  )
}, 60_000)
