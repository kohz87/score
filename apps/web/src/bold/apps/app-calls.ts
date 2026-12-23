import { AppAskResponseSchema, AppDataSchema, type AppJson } from '@score/contract'
import { apiFetch } from '../../data/api.ts'

// What a running app makes Score ask its server for (RT.U3-4): its data, its state, one question. Nothing else.

const path = (id: string, rest: string) => `apps/${encodeURIComponent(id)}/${rest}`

export const pageOf = (id: string, version: number): string =>
  `/api/${path(id, `versions/${version}/page`)}`

/** A browser sends no more than 64 KB for a page that is going away. */
const KEEPALIVE_MAX = 60_000
/** The write of each app that is still on its way. */
const writing = new Map<string, Promise<unknown>>()

/** One state after the other, so that an older one never lands on a newer one. */
export function saveState(id: string, state: AppJson, leaving = false): Promise<unknown> {
  const body = JSON.stringify({ state })
  const keepalive = leaving && new TextEncoder().encode(body).length <= KEEPALIVE_MAX
  const send = () => apiFetch(path(id, 'state'), { method: 'PUT', body, keepalive })
  const before = writing.get(id)
  // A page that is going away can't wait for the one before.
  const sent = before && !leaving ? before.then(send, send) : send()
  writing.set(id, sent)
  const over = () => {
    if (writing.get(id) === sent) writing.delete(id)
  }
  sent.then(over, over)
  return sent
}

/** What the frame is given; after a restart only once the state from before it has landed. */
export async function readData(id: string) {
  await writing.get(id)?.catch(() => undefined)
  return AppDataSchema.parse(await apiFetch(path(id, 'data')))
}

/** `version`: the one whose page asks. A page that runs no more can't spend anything (contract section 29). */
export const askModel = async (id: string, version: number, prompt: string) =>
  AppAskResponseSchema.parse(
    await apiFetch(path(id, 'ask'), { method: 'POST', body: JSON.stringify({ version, prompt }) }),
  )
