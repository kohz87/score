import { COSTS_DATA, COSTS_PAGES, COSTS_QUESTION, TIMER_PAGE } from './fake-app-pages.ts'
import { resultsOf, type FakeToolReply } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// What the made-up model of fake mode does with apps (RT.U3-8). It knows the two requests that Score itself writes, by the start
// of a line: to renew the data of an app, and "Change the app …" from its page. A `[fake:…]` word after it wins, so that a
// person can see a refresh fail, by an app that is called `costs [fake:busy]`. And it answers what the sample dashboard
// asks. `[fake:timer]` and `[fake:dashboard]` type a page into the chat that is worth saving as an app.

const RENEW = /^Renew the data of the app “(.*)” \(`([^`]+)`\)/gm
const CHANGE = /^Change the app "(.*)":[ \t]*(.*)$/gm
const PAGES: Record<string, string> = { timer: TIMER_PAGE, dashboard: COSTS_PAGES[1].html }
const WORD = /\[fake:[a-z-]+[^\]]*\]/

type Next = { say: string } | { name: string; args: object }
type Results = ReturnType<typeof resultsOf>

/** Null unless the message asks for one of these. */
export function appReply(input: string, request: ModelRequest): FakeToolReply | null {
  if (input.startsWith(COSTS_QUESTION))
    return { say: dearest(input.slice(COSTS_QUESTION.length).split('\n')[0]!) }
  const page = PAGES[[...input.matchAll(/\[fake:([a-z-]+)[^\]]*\]/g)].at(-1)?.[1] ?? '']
  const [renew, change] = [RENEW, CHANGE].map((words) => [...input.matchAll(words)].at(-1))
  const asked = renew ?? change
  if (!asked || WORD.test(input.slice(asked.index)))
    return page
      ? { say: `Here it is.\n\n\`\`\`html\n${page}\`\`\`\n\nTell me what to change.` }
      : null
  const results = resultsOf(request)
  const bad = results.find((result) => !result.ok)
  if (bad) return { say: `That did not work: ${bad.text}` }
  const next = renew ? renewing(renew[2]!, results) : changing(change![1]!, change![2]!, results)
  if ('say' in next) return next
  const name = modelName(next.name)
  if (!request.tools.some((tool) => tool.name === name))
    return { say: 'I have no tool for apps here.' }
  return { call: [{ name, args: next.args }] }
}

interface Read {
  id: string
  version: number
  page: string
  page_next: number | null
  data: string | null
}
/** What agents made comes with who made it around it. */
const contentOf = <T>({ text }: Results[number]) => (JSON.parse(text) as { content: T }).content

function renewing(app: string, results: Results): Next {
  if (results.length === 0) return { name: 'apps.read', args: { app } }
  if (results.length > 1) return { say: 'I brought new data.' }
  const { version, data, page } = contentOf<Read>(results[0]!)
  // Like a real model it reads in the page what form the first data has.
  const first = page.includes('shown.days') ? COSTS_DATA : null
  const args = {
    app,
    version,
    data: data === null && first ? first : newData(data === null ? null : JSON.parse(data)),
  }
  return { name: 'apps.set_data', args }
}

/** Of the same form, and seen to be other data: each day costs a dollar more, or the list has one line more. */
function newData(old: unknown): unknown {
  const { days, items } = (old ?? {}) as { days?: { cost: number }[]; items?: string[] }
  if (days) return { ...(old as object), days: days.map((day) => ({ ...day, cost: day.cost + 1 })) }
  const lines = items ?? []
  return { items: [...lines, `Made-up line ${lines.length + 1}`] }
}

function changing(name: string, wish: string, results: Results): Next {
  if (results.length === 0) return { name: 'apps.list', args: {} }
  if (results.length === 1) {
    const { apps } = contentOf<{ apps: { id: string; name: string }[] }>(results[0]!)
    const app = apps.find((one) => one.name === name)?.id
    return app ? { name: 'apps.read', args: { app } } : { say: `There is no app called “${name}”.` }
  }
  if (results.length > 2) return { say: 'I made a new version. It waits until you look at it.' }
  const { id, version, page, page_next } = contentOf<Read>(results[1]!)
  if (page_next !== null) return { say: 'This page is too long for me.' }
  const line = `<p>Changed: ${wish.replace(/[<>&]/g, '') || 'a little'}</p>`
  const end = page.lastIndexOf('</body>')
  const html = end < 0 ? page + line : page.slice(0, end) + line + page.slice(end)
  return { name: 'apps.new_version', args: { app: id, version, html, note: wish || 'A little' } }
}

function dearest(json: string): string {
  const days = JSON.parse(json) as { day: string; cost: number }[]
  if (days.length === 0) return 'There are no figures yet.'
  const top = days.reduce((best, day) => (day.cost > best.cost ? day : best))
  const all = days.reduce((sum, { cost }) => sum + cost, 0)
  const share = Math.round((top.cost / all) * 100)
  return `${top.day} cost the most, $${top.cost.toFixed(2)}: ${share}% of the week. (Made-up reply.)`
}
