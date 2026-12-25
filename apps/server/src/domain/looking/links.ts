import { GOOGLE_CONNECTORS } from '../connector-sign-in/google.ts'
import { jsonIn, objectOf } from './pieces.ts'

// The link behind "From Gmail" (RT.U5-1, step C). What a service answers holds the words of strangers, and anybody can write an
// address into a mail. So only a whole field of the very thing counts, and only when it leads to that service. Pure.

/** A task's own page in Score, as the web makes it (`boldTaskLink`). */
export const taskLink = (id: string): string => `/b/tasks/${encodeURIComponent(id)}`

const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host : '')
const [MAIL, CALENDAR] = [GOOGLE_CONNECTORS.gmail, GOOGLE_CONNECTORS.calendar].map(({ url }) => hostOf(url)) as [string, string] // prettier-ignore

/** Whether this address leads to the service behind `server`. */
export function isOwnLink(server: string, link: string): boolean {
  if (!URL.canParse(link) || !URL.canParse(server)) return false
  const url = new URL(link)
  const [host, own] = [url.host, hostOf(server)]
  if (url.protocol !== 'https:' || url.username || url.password || own === '') return false
  if (own === MAIL) return host === 'mail.google.com'
  if (own === CALENDAR)
    return (
      host === 'calendar.google.com' ||
      (host === 'www.google.com' && url.pathname.startsWith('/calendar/'))
    )
  if (host === own) return true
  // `mcp.example.com` serves what people see at `example.com`.
  const parent = /^(?:mcp|api)\.([^.:]+\.[^:]+)$/.exec(own)?.[1]
  return parent !== undefined && [parent, `www.${parent}`, `app.${parent}`].includes(host)
}

/** The address that the service gave for the thing with this id; null: none, or not one of its own. */
export function givenLink(
  server: string,
  link: string | null | undefined,
  id: string,
  answers: readonly string[],
): string | null {
  if (!link || !isOwnLink(server, link)) return null
  const given = answers.some((text) => {
    const thing = objectOf(jsonIn(text), id)
    return thing !== null && Object.values(thing).includes(link)
  })
  return given ? link : null
}

/** Gmail's own server gives a conversation's id and no address for it. */
export const mailLink = (server: string, id: string): string | null =>
  hostOf(server) === MAIL && /^[0-9a-f]{12,20}$/.test(id)
    ? `https://mail.google.com/mail/#all/${id}`
    : null
