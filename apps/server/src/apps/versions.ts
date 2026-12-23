import { APP_VERSIONS_MAX, type AppVersion } from '@score/contract'
import { HttpError } from '../errors.ts'

// Who makes a version of an app, and what then runs (RT.U3-3). Pure: what is stored goes in, what to store comes out.

export interface Versions {
  /** The number of the one that runs. */
  current: number
  /** All there are, in any order. */
  all: readonly { n: number; sha256: string; state: AppVersion['state'] }[]
}
export type Act =
  /** A person saves a file. */
  | { do: 'save'; sha256: string }
  /** An agent brings one. */
  | { do: 'propose'; sha256: string }
  /** What only a person does with one that is there. */
  | { do: 'accept' | 'decline' | 'restore' | 'forget'; n: number }
export interface Steps {
  /** In this order: the newest version can only go once there is a newer one. */
  decline?: number
  accept?: number
  add?: { n: number; state: 'accepted' | 'waiting'; note: string }
  forget?: number
  /** What runs from now on. */
  run?: number
}

const conflict = (message: string) => new HttpError(409, 'conflict', message)

/** Null: nothing changes, the text is there already. */
export function stepsFor({ current, all }: Versions, act: Act): Steps | null {
  const running = all.find(({ n }) => n === current)!
  const newest = Math.max(...all.map(({ n }) => n))
  const waiting = all.find(({ state }) => state === 'waiting')
  /** Without room the oldest declined one goes. One that ran or still waits is only a person's to delete. */
  const next = (state: 'accepted' | 'waiting', note = '') => {
    const add = { n: newest + 1, state, note }
    if (all.length < APP_VERSIONS_MAX) return { add }
    const declined = all.filter((one) => one.state === 'declined').map(({ n }) => n)
    if (declined.length === 0)
      throw conflict(`This app has ${APP_VERSIONS_MAX} versions. Delete an old one first.`)
    return { add, forget: Math.min(...declined) }
  }
  const accepted = (note?: string): Steps => ({ ...next('accepted', note), run: newest + 1 })
  if (act.do === 'save') return act.sha256 === running.sha256 ? null : accepted()
  if (act.do === 'propose') {
    if ([running.sha256, waiting?.sha256].includes(act.sha256)) return null
    return { ...(waiting && { decline: waiting.n }), ...next('waiting') }
  }

  const named = all.find(({ n }) => n === act.n)
  if (!named) throw new HttpError(404, 'not_found', 'Couldn’t find that version.')
  if (act.do === 'forget') {
    if (named === running) throw conflict('This version is running. Go back to another one first.')
    if (named.n === newest) throw conflict('The newest version of an app can’t be deleted.')
    return { forget: named.n }
  }
  if (act.do === 'restore') {
    if (named.state === 'waiting')
      throw conflict('Nobody has decided on this version yet. Use it, or say no to it.')
    return named.sha256 === running.sha256 ? null : accepted(`Back to version ${named.n}`)
  }
  if (named.state !== 'waiting') throw conflict('This version isn’t waiting any more.')
  return act.do === 'accept' ? { accept: named.n, run: named.n } : { decline: named.n }
}
