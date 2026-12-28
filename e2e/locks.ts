import { join } from 'node:path'
import { test } from '@playwright/test'
import { takeTurn } from './lock-queue.ts'

// Specs run in parallel workers on ONE server, so some of its state is shared. A spec that changes such state, or reads
// something that depends on it, takes the matching lock around the part that matters (T3, 2026-10-18):
//  - 'model-lists': the chosen-models list (Settings, 5.31) is server-wide. While model-settings.spec.ts has it
//    narrowed, every picker lists only "Local server", so model-picker.spec.ts timed out waiting for its options.
//  - 'roster': the team. model-picker.spec.ts adds an agent for a moment; reports.spec.ts and team.spec.ts count agents.
//  - 'builder-questions': builder's pending questions show in every one of its chats, so two question tests at once
//    see each other's cards (bold-agent-questions.spec.ts).
//  - 'keeper-chat': the one private room of keeper, the agent on the made-up Hermes. A question of one test there took the
//    context details of another away while it compacted (bold-room-admin.spec.ts, bold-agent-questions.spec.ts).
//  - 'keeper-place': where keeper works. While bold-workspace.spec.ts or bold-team.spec.ts has it in Docker, it takes no
//    folder (bold-workspaces.spec.ts).
//  - 'score-password': the one security password of the server of Score's own agents. Two tests that set it for the first
//    time at once are refused, as two people would be (score-worker.ts).
// Who waits longest is next (lock-queue.ts). Always take 'roster' before 'model-lists'.
const STUCK_MS = 120_000
export type LockName =
  'model-lists' | 'roster' | 'builder-questions' | 'keeper-chat' | 'keeper-place' | 'score-password'

/**
 * Waits for the lock and returns the function that releases it. Waiting is not the test's own time: without this, a test ran out
 * before it began, with no word of where, and a wait cut short that way could still take the lock and never give it back. The wait
 * ends by itself when one holder keeps the lock for two minutes.
 */
export async function acquireLock(name: LockName): Promise<() => void> {
  const info = test.info()
  const own = info.timeout
  const from = Date.now()
  const waited = (more = 0) => {
    if (own > 0) info.setTimeout(own + Date.now() - from + more)
  }
  try {
    return await takeTurn(join(process.env.SCORE_E2E_HOME!, `${name}.lock`), {
      stuckMs: STUCK_MS,
      onMove: () => waited(STUCK_MS + 10_000),
    })
  } catch (error) {
    throw new Error(`Timed out waiting for the ${name} lock.`, { cause: error })
  } finally {
    waited()
  }
}

export async function withLock<T>(name: LockName, work: () => Promise<T>): Promise<T> {
  const release = await acquireLock(name)
  try {
    return await work()
  } finally {
    release()
  }
}

/**
 * For a whole spec file that only reads the team: each test runs while no spec is adding an agent. With a tag, only for the
 * tests that have it.
 */
export function holdLockPerTest(name: LockName, tag?: string): void {
  let release: (() => void) | undefined
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(async ({}, info) => {
    if (tag && !info.tags.includes(tag)) return
    release = await acquireLock(name)
  })
  test.afterEach(() => {
    release?.()
    release = undefined
  })
}
