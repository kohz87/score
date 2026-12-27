import {
  AppScreenDetailSchema,
  AppScreensSchema,
  type AppScreenDetail,
  type AppScreens,
} from '@score/contract'
import { browse, FORM, nextCard, screened, SHOP } from '../score/r6-helpers.ts'
import { rowsOf, until, type Chat, type Joined } from '../score/join-helpers.ts'
import { cards, decide } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// An agent at work on a made-up screen, and a linked phone that looks at it (decision 237).

export async function screenWorld() {
  const { score } = await withDoor()
  const chat = await screened(score)
  return { score, chat, phone: await linkPhone(score) }
}
/** What the made-up model does: it opens a page, reads it, and then waits for a yes to go to another one. */
export const AT_WORK = `open ${FORM}; read; open ${SHOP}`
/** Waits until it stands at the second page. The first one is asked for only once in a chat. */
export async function untilAtWork(score: Joined, runId: string): Promise<void> {
  const hasRead = () =>
    rowsOf(score, "SELECT 1 FROM watch_frames WHERE run_id = ? AND caption = 'Read the page'", runId).length > 0 // prettier-ignore
  for (;;) {
    const { card } = await nextCard(score, runId)
    if (!card) throw new Error('It ended')
    if (hasRead()) return
    await decide(score, card, 'session')
    await until(() => cards(score, runId).every((one) => one['id'] !== card['id'] || one['status'] !== 'pending')) // prettier-ignore
  }
}
/** Its work waits for a yes on the second page, so it goes on until somebody ends it. */
export async function atWork(score: Joined, chat: Chat, steps = AT_WORK): Promise<string> {
  const runId = await browse(score, chat, steps)
  await untilAtWork(score, runId)
  return runId
}
export const screens = async (phone: MadeUpPhone): Promise<AppScreens> =>
  AppScreensSchema.strict().parse(await phone.good('GET', '/screens'))
export const screen = async (phone: MadeUpPhone, id = 'writer'): Promise<AppScreenDetail> =>
  AppScreenDetailSchema.strict().parse(await phone.good('GET', `/screens/${id}`))
export const statusOf = (score: Joined, runId: string) =>
  String(rowsOf(score, 'SELECT status FROM runs WHERE id = ?', runId)[0]?.['status'])
