import type { Approval, TelegramCode, TelegramSetting } from '@score/contract'
import { MADE_UP_TOKEN, type MadeUpTelegram, type SentByBot } from '../../src/fake/telegram.ts'
import { addAgent, PASSWORD, rowsOf, start, until, type Joined } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'

// A whole server in fake mode with a made-up Telegram at the other end (RT.U5-2).

export const ME = { id: 4711, name: 'Sam' }
export const OTHER = { id: 4712, name: 'Sam' }
export const ROOT = '/api/settings/telegram'

export const there = ({ server }: Joined): MadeUpTelegram => server.app.madeUpTelegram!
export const setting = ({ api }: Joined) => api<TelegramSetting>('GET', ROOT)

export async function connect(joined: Joined): Promise<TelegramSetting> {
  await withPassword(joined)
  const { items } = await joined.api<{ items: { agentId: string }[] }>(
    'GET',
    '/api/model-providers/key-readers',
  )
  return joined.api('PUT', `${ROOT}/key`, {
    ...{ key: MADE_UP_TOKEN, password: PASSWORD },
    acceptReaders: items.map(({ agentId }) => agentId),
  })
}
export async function link(joined: Joined, who = ME): Promise<TelegramSetting> {
  const { code } = await joined.api<TelegramCode>('POST', `${ROOT}/link`)
  there(joined).write(who, `/start ${code}`)
  await until(() => rowsOf(joined, 'SELECT 1 FROM telegram_bot WHERE asked_id IS NOT NULL')[0])
  return joined.api('POST', `${ROOT}/link/confirm`, { userId: who.id, password: PASSWORD })
}
/** Connected, linked, and `helper` picked. Answers with its room. */
export async function ready(home?: string): Promise<{ joined: Joined; roomId: string }> {
  const joined = await start(home)
  await addAgent(joined)
  await joined.api('GET', '/api/rooms')
  await connect(joined)
  await link(joined)
  const { chats } = await setting(joined)
  const roomId = chats.find(({ name }) => name === 'The helper')!.roomId
  await joined.api('PUT', ROOT, { roomId })
  await said(joined, ({ text }) => text.startsWith('Connected to Score'))
  return { joined, roomId }
}
/** The first thing the bot sent that is meant, once it is there. */
export const said = (joined: Joined, isIt: (sent: SentByBot) => boolean): Promise<SentByBot> =>
  until(() => there(joined).sent.find(isIt))
export const approvals = async ({ api }: Joined): Promise<Approval[]> =>
  (await api<{ items: Approval[] }>('GET', '/api/approvals?status=all')).items
