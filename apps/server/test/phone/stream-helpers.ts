import { APP_ROOT, AppNoticeSchema, type AppNotice } from '@score/contract'
import { request } from 'node:http'
import { until } from '../score/join-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// Listening to the stream of the door as the app does.

const ends: (() => void)[] = []
/** For `afterEach`. */
export const endStreams = () => ends.splice(0).forEach((end) => end())
export const atEnd = (end: () => void) => void ends.push(end)

export interface Frame {
  id: number | null
  event: string
  data: any // eslint-disable-line @typescript-eslint/no-explicit-any -- of every event
}
/** Listens as the app does: `last` is the number it keeps, and it goes on from there. */
export async function listen(phone: MadeUpPhone, query = '') {
  const frames: Frame[] = []
  const at = { last: null as number | null, over: false }
  const socket = await phone.connect(phone.door!.port, phone.door!.key)
  const asked = request({
    ...{ createConnection: () => socket, path: `${APP_ROOT}/stream${query}`, host: 'score' },
    headers: { 'x-score-app': '1' },
  })
  asked.on('error', () => (at.over = true))
  asked.on('response', (response) => {
    let text = ''
    response.setEncoding('utf8')
    response.on('data', (part: string) => {
      text += part
      for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
        const lines = text.slice(0, end).split('\n')
        const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) // prettier-ignore
        const id = field('id') === undefined ? null : Number(field('id'))
        if (id !== null) at.last = id
        const data = field('data')
        if (data !== undefined) frames.push({ id, event: field('event')!, data: JSON.parse(data) })
      }
    })
    response.on('close', () => (at.over = true))
  })
  asked.end()
  const end = () => void socket.destroy()
  ends.push(end)
  await until(() => frames.length > 0)
  const { epoch, seq } = frames[0]!.data as { epoch: string; seq: number }
  return { frames, at, end, epoch, seq }
}
export const notices = (frames: Frame[]): AppNotice[] =>
  frames.flatMap(({ event, data }) => (event === 'notice' ? [AppNoticeSchema.parse(data)] : []))
