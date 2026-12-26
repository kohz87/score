import type { FakeToolReply } from './fake-tools.ts'
import { resultsOf } from './fake-tools.ts'
import type { ModelRequest } from './types.ts'

// What the made-up model does with a mailbox (RT.R3-31): `[fake:trash 9]` looks for mails and moves nine to the trash in one step,
// `[fake:trash-each 3]` asks for one, waits, and asks for the next, as a real one did. Words after the number are looked for.

/** Null unless this is the last `[fake:…]` word. */
export function mailReply(input: string, request: ModelRequest): FakeToolReply | null {
  const last = [...input.matchAll(/\[fake:([a-z-]+)(?: (\d+))?(?: ([^\]]*))?\]/g)].at(-1)
  if (last?.[1] !== 'trash' && last?.[1] !== 'trash-each') return null
  const tool = (name: string) => request.tools.find((each) => each.name.endsWith(name))?.name
  const [search, trash] = [tool('_search_threads'), tool('_trash_thread')]
  if (!search || !trash) return { say: 'I have no mailbox here.' }
  const [found, ...done] = resultsOf(request)
  if (!found) return { call: [{ name: search, args: { q: last[3] ?? '' } }] }
  const count = Number(last[2] ?? 9)
  const ids = [...found.text.matchAll(/"id":"([^"]+)"/g)].map((match) => match[1]!).slice(0, count)
  const calls = ids.map((threadId) => ({ name: trash, args: { threadId } }))
  const next =
    last[1] === 'trash' ? (done.length ? [] : calls) : calls.slice(done.length, done.length + 1)
  if (next.length > 0) return { call: next }
  const moved = done.filter(({ ok }) => ok).length
  return { say: `I moved ${moved} of ${ids.length} conversations to the trash.` }
}
