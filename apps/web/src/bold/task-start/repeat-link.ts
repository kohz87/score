import type { OnceForm } from '../repeating/once.ts'
import type { RepeatingForm } from '../repeating/repeating-form.ts'

// "Repeat it…": what was written for a task goes on to Tasks > Repeating. It travels in the history of the browser and not in the
// address, where long words don't fit and would stay to be read.

export interface RepeatOf {
  title: string
  body: string
  agentId: string
  roomId: string
  at?: OnceForm | undefined
}

export const repeatLink = ({ title, body, agentId, roomId, at }: RepeatOf) => ({
  to: `/b/workflows/scheduled?${new URLSearchParams({ new: '1', ...(agentId ? { agent: agentId } : {}) }).toString()}`,
  state: {
    repeat: {
      title: title.trim(),
      prompt: body.trim() || title.trim(),
      roomId,
      time: at?.time ?? '',
    },
  },
})

/** What a link brought, for the empty form of a new schedule; nothing for a page that was opened any other way. */
export function carriedForm(state: unknown): Partial<RepeatingForm> {
  const carried = (state as { repeat?: Record<string, unknown> } | null | undefined)?.repeat
  const text = (name: string) => (typeof carried?.[name] === 'string' ? carried[name] : '')
  const [title, prompt, roomId, time] = ['title', 'prompt', 'roomId', 'time'].map(text) as [string, string, string, string] // prettier-ignore
  if (!title && !prompt) return {}
  return {
    ...{ title, prompt },
    ...(time ? { time } : {}),
    ...(roomId ? { deliver: 'chat' as const, roomId } : {}),
  }
}
