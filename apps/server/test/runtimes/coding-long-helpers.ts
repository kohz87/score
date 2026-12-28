import { existsSync, readFileSync } from 'node:fs'
import { expect, vi } from 'vitest'
import { alive } from '../helpers/coding-harness.ts'
import { cardsIn } from './coding-cards-helpers.ts'
import {
  addAgent,
  afterEachHarness,
  app,
  boot,
  cliCalls,
  coding,
  db,
  fake,
  log,
  makeRoom,
  replies,
  request,
  roomId,
  runs,
  setEnv,
} from './coding-units-runtime-helpers.ts'

// Long turns in the tests (LW-2): the real runtime, supervisor and socket, a made-up systemd and Claude Code
// (fixtures/coding/fake-long.mjs).

/** The version that long work was tried with. */
export const TRIED = '2.1.358'
type Options = Omit<NonNullable<Parameters<typeof boot>[0]>, 'long'> &
  NonNullable<NonNullable<Parameters<typeof boot>[0]>['long']> & { version?: string }

export const { cards, untilAsked, answer, grants } = cardsIn({ db: () => db, request })

export async function reboot(all: Options = {}): Promise<void> {
  const { version = TRIED, askTimes, forgottenMs, longChecked, ...options } = all
  setEnv('SCORE_CODING_FAKE_VERSION', version)
  await coding.close()
  await app.close()
  // Its commands are in groups of their own, and the unit holds them all the same.
  fake.hooks.members = (pids) =>
    notes().flatMap(({ pid, child }) => (child && pids.includes(pid) ? [child] : []))
  const long = {
    ...{ ...(askTimes ? { askTimes } : {}), ...(forgottenMs ? { forgottenMs } : {}) },
    ...(longChecked ? { longChecked } : {}),
  }
  await boot({ ...options, long })
}
export async function begin(options: Options = {}, permission = 'workspace-write'): Promise<void> {
  await reboot(options)
  await addAgent({ permission })
  db.sqlite.prepare("UPDATE coding_agents SET long_work = 1 WHERE id = 'coder'").run()
  await makeRoom()
}

/** What the made-up program was told and started. */
export const notes = () =>
  existsSync(`${log}.notes`)
    ? readFileSync(`${log}.notes`, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { pid: number; child?: number; told?: string })
    : []
/** Of all it started, what still runs. */
export const leftRunning = () =>
  notes()
    .flatMap(({ pid, child }) => [pid, child ?? pid])
    .filter(alive)

/** After each test: whatever it did, nothing of a turn that has ended runs on. */
export async function nothingLeft(): Promise<void> {
  if (runs().every((run) => !/^(?:queued|running|waiting)/.test(run.status)))
    expect(leftRunning()).toEqual([])
  await afterEachHarness()
}

export const calls = () =>
  cliCalls() as unknown as {
    args: string[]
    env: string[]
    prompt: string
    settings: string
    appended: { content: string }
  }[]
export const text = () => JSON.stringify(replies().map(({ parts }) => parts))
export const until = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 20 })
export const count = (sql: string) =>
  db.sqlite.prepare(`SELECT count(*) AS n FROM ${sql}`).get()!['n']

/** Every turn has ended; one that waits for the person hasn't. */
export const allEnded = (least = 1) =>
  until(() => {
    expect(runs().length).toBeGreaterThanOrEqual(least)
    expect(runs().filter((run) => /^(?:queued|running|waiting)/.test(run.status))).toEqual([])
  })
export async function stop(): Promise<void> {
  const at = db.sqlite
    .prepare("SELECT message_id AS id FROM message_runs WHERE state = 'active'")
    .get()!
  const said = await request('POST', `/api/rooms/${roomId}/messages/${at['id']}/stop`)
  expect(said.statusCode, said.body).toBeLessThan(300)
}
export const running = (id: string) =>
  until(() =>
    expect(coding.workOf(runs()[0]!.id)?.commands.map((one) => one.id) ?? []).toContain(id),
  )

/** What Score itself asks about long work. */
export const questions = () =>
  db.sqlite
    .prepare('SELECT id, question, options, status, answer FROM agent_questions ORDER BY rowid')
    .all() as { id: string; question: string; options: string; status: string }[]
export async function press(n: number, option: number): Promise<void> {
  await until(() => expect(questions()[n]?.status).toBe('pending'))
  const one = questions()[n]!
  const answer = (JSON.parse(one.options) as string[])[option]
  const said = await request('POST', `/api/questions/${one.id}/answer`, { answer })
  expect(said.statusCode, said.body).toBe(202)
}
