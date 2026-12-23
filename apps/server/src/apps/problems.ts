import { APP_SCRIPTS_MAX } from '@score/contract'
import { quiet } from '../http/page-guard.ts'
import { appPage, type Problem } from './page.ts'
import { rewrite, type Attribute } from './scan.ts'

// What of a page won't work as an app, in words (RT.U3-3), from what `appPage` left out.

export interface Found {
  left: readonly Problem[]
  /** How often each handler stands in the page. */
  handlers: ReadonlyMap<string, number>
}

/** Reads the whole page: a good moment to remember the answer. */
export function findProblems(html: string): Found {
  const { left } = appPage(html)
  const handlers = new Map<string, number>()
  if (left.some(({ kind }) => kind === 'handler')) {
    // `left` names each once.
    const count = ({ name }: Attribute) => {
      if (/^on[a-z]+$/.test(name)) handlers.set(name, (handlers.get(name) ?? 0) + 1)
      return true
    }
    rewrite(quiet(html), { keeps: count, script: (all) => (all.forEach(count), ' ') })
  }
  return { left, handlers }
}

const NAMED = 3
const listed = (all: readonly string[]): string => {
  const more = all.length - NAMED
  const words = more > 0 ? [...all.slice(0, NAMED), `${more} more`] : [...all]
  const last = words.pop()!
  return words.length === 0 ? last : `${words.join(', ')} and ${last}`
}
const short = (address: string): string => {
  const line = address.replace(/[\s\p{Cc}]+/gu, ' ')
  return line.length <= 80 ? line : `${line.slice(0, 79).toWellFormed()}…`
}

/** Sentences for a person. `maker` is the agent to ask, by name. */
export function problemsIn({ left, handlers }: Found, maker: string | null): string[] {
  const names = (kind: Problem['kind']) =>
    left.filter((one) => one.kind === kind).map(({ name }) => name)
  const ask = (what: string) => `Ask ${maker ?? 'an agent'} ${what}.`
  const said: string[] = []

  const [count] = names('too many scripts')
  if (count !== undefined)
    said.push(
      `This page has ${count} different scripts, and Score runs at most ${APP_SCRIPTS_MAX}, so none of them runs. ` +
        ask('for a page that has them in one script'),
    )
  const used = names('handler').map((name) => {
    const times = handlers.get(name) ?? 1
    return `${name} (${times === 1 ? 'once' : `${times} times`})`
  })
  if (used.length > 0)
    said.push(
      `The page uses ${listed(used)}, which ${used.length === 1 ? 'doesn’t' : 'don’t'} work in an app. ${ask('to change it')}`,
    )
  if (names('script address').length > 0)
    said.push(
      `A link or a button has a script as its address, which doesn’t work in an app. ${ask('to change it')}`,
    )
  const outside = names('outside script').map(short)
  if (outside.length > 0)
    said.push(
      `The page takes scripts from ${listed(outside)}, and an app can’t reach other files or the network. ` +
        ask('to put them into the page'),
    )
  if (names('import').length + names('import map').length > 0)
    said.push(
      `The page imports scripts from other files, which an app can’t reach. ${ask('to put everything into one script')}`,
    )
  if (names('speculation rules').length > 0)
    said.push('The page wants to load other pages ahead of time. An app can’t, and works without.')
  return said
}
