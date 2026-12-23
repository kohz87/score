import { cards, decide, status } from './tools-join-helpers.ts'
import {
  addAgent,
  newChat,
  PASSWORD,
  say,
  settled,
  start,
  until,
  type Chat,
  type Joined,
} from './join-helpers.ts'

// A whole server in fake mode with an agent that has a screen (RT.R6-8): the real gate, lease, take-over and viewer over a
// made-up browser. The made-up model is told what to do with it by `[fake:browser …]`.

export const FORM = 'https://form.example/'
export const SHOP = 'https://shop.example/'

export async function withPassword(joined: Joined): Promise<void> {
  await joined.api('PUT', '/api/session/security/password', { password: PASSWORD })
}
export async function screened(joined: Joined, id = 'writer'): Promise<Chat> {
  await addAgent(joined, id)
  await joined.api('PATCH', `/api/agents/${id}/profile`, { screen: true })
  return newChat(joined, id)
}
export const browse = (joined: Joined, chat: Chat, steps: string): Promise<string> =>
  say(joined, chat, `Go on. [fake:browser ${steps}]`)

/** The next card of this run, once it is there; null when the run ended without one. */
export function nextCard(joined: Joined, runId: string) {
  return until(() => {
    const card = cards(joined, runId).find((one) => one['status'] === 'pending')
    if (card) return { card }
    return ['queued', 'running', 'waiting_for_approval'].includes(status(joined, runId))
      ? null
      : { card: null }
  })
}
/** Goes through with it; each card is answered with "for this session", and what was asked comes back. */
export async function through(joined: Joined, runId: string): Promise<Record<string, unknown>[]> {
  const asked = []
  for (;;) {
    const { card } = await nextCard(joined, runId)
    if (!card) break
    asked.push(card)
    const { statusCode } = await decide(joined, card, 'session')
    if (statusCode >= 300) throw new Error(`The answer was refused: ${statusCode}`)
    await until(() => cards(joined, runId).every((one) => one['status'] !== 'pending'))
  }
  await settled(joined, runId)
  return asked
}

export const placeOf = (card: Record<string, unknown>) =>
  JSON.parse(String(card['place'])) as { kind: string }

export interface Taken {
  takeoverId: string
}
/** Takes the screen as the page does: at first Score may have to wait for the agent. */
export const take = (joined: Joined, base: string) =>
  joined.api<Taken>('POST', `${base}/take-over`, { password: PASSWORD })
export const handBack = (joined: Joined, base: string, { takeoverId }: Taken) =>
  joined.api('POST', `${base}/hand-back`, { takeoverId })
export const input = (joined: Joined, base: string, { takeoverId }: Taken, events: object[]) =>
  joined.api('POST', `${base}/input`, { takeoverId, events })

/** A click in the middle of the n-th thing of a made-up page. */
export const clickAt = (x: number, y: number) => [
  { k: 'pointer', x, y, buttons: 1 },
  { k: 'pointer', x, y, buttons: 0 },
]
export const typed = (text: string) =>
  [...text].flatMap((letter) =>
    [true, false].map((down) => ({ k: 'key', keysym: letter.codePointAt(0)!, down })),
  )
export { start }
