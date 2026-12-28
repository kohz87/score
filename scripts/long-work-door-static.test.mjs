// Decision 245, invariant LS-c: long work is switched on, and its list of commands is filled, in one place each, and only the
// routes for a paired browser with the security password lead there. No agent, trigger, phone or MCP does.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, test } from 'vitest'

const ROOT = 'apps/server/src'
const text = new Map(
  readdirSync(ROOT, { recursive: true })
    .filter((name) => /\.(?:ts|mjs)$/.test(name))
    .map((name) => join(ROOT, name).split(sep).join('/'))
    .map((path) => [path, readFileSync(path, 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')]),
)
const having = (pattern) =>
  [...text].flatMap(([path, all]) => (pattern.test(all) ? [path] : [])).sort()
const LONG = `${ROOT}/runtimes/coding/long-work`

test('one function writes the switches', () => {
  // The one of domain/agents.ts names its two columns, colour and shape.
  expect(having(/UPDATE coding_agents SET/)).toEqual([
    `${ROOT}/domain/agents.ts`,
    `${LONG}/settings.ts`,
    `${ROOT}/runtimes/coding/store.ts`,
  ])
  expect(having(/\bSET [^`'"]*long_(?:work|background)\s*=/)).toEqual([])
  expect(having(/\bturnLongWork\(/)).toEqual([
    `${ROOT}/http/long-work-settings.ts`,
    `${LONG}/settings.ts`,
  ])
})
test('one file writes the list, for its routes and for a card with the password', () => {
  expect(
    having(/(?:INSERT INTO|UPDATE|DELETE FROM) (?:long_commands|coding_ask_commands)\b/),
  ).toEqual([`${LONG}/list-store.ts`])
  expect(having(/\baddCommand\(/)).toEqual([
    `${ROOT}/http/long-work-settings.ts`,
    `${LONG}/list-store.ts`,
  ])
  expect(having(/\baddFromCard\(/)).toEqual([`${ROOT}/http/approvals.ts`, `${LONG}/list-store.ts`])
})
test('one file writes the list for goals, and only its routes lead there', () => {
  expect(having(/(?:INSERT INTO|UPDATE|DELETE FROM) goal_commands\b/)).toEqual([
    `${LONG}/goal-list.ts`,
  ])
  expect(having(/\baddGoalCommand\(/)).toEqual([
    `${ROOT}/http/goal-commands.ts`,
    `${LONG}/goal-list.ts`,
  ])
  const routes = text.get(`${ROOT}/http/goal-commands.ts`)
  expect(routes).toMatch(
    /await confirm\(request, password\)\s+db\.tx\(\(sqlite\) => addGoalCommand\(/,
  )
})
test('in the routes the password comes before each write that gives an agent more', () => {
  const routes = text.get(`${ROOT}/http/long-work-settings.ts`)
  for (const [write, before] of [
    ["'long_work', body.on", 'if (body.on) {'],
    ["'long_background', body.on", 'if (body.on) await confirm('],
    ['addCommand(sqlite', 'await confirm(request, password)'],
  ]) {
    const handler = routes.slice(routes.lastIndexOf('async (request) =>', routes.indexOf(write)))
    expect(handler.indexOf(before), write).toBeGreaterThan(-1)
    expect(handler.indexOf(before), write).toBeLessThan(handler.indexOf(write))
    expect(handler.indexOf('await confirm('), write).toBeLessThan(handler.indexOf(write))
  }
  const card = text.get(`${ROOT}/http/approvals.ts`)
  expect(card).toMatch(
    /if \(list\.remember \|\| forAgent\)[\s\S]*security\.verify[\s\S]*addFromCard\(/,
  )
})
