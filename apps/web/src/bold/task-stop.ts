// Waiting for the end of a task's work after Stop (RT.U1-40). The run may write for a while after it was asked to stop, and
// the server takes no move until it has ended.

const EVERY_MS = 500
const LIMIT_MS = 90_000

export const NOT_STOPPED =
  'The work hasn’t ended yet, so nothing was moved. When it ends the task stands in Needs you.'

/** The task's status once it is no longer worked on; null when that takes too long. A read that fails is tried again. */
export async function untilEnded(
  read: () => Promise<string>,
  { every = EVERY_MS, limit = LIMIT_MS } = {},
): Promise<string | null> {
  const until = Date.now() + limit
  for (;;) {
    const status = await read().catch(() => 'running')
    if (status !== 'running') return status
    if (Date.now() >= until) return null
    await new Promise((done) => setTimeout(done, every))
  }
}
