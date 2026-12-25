import fc from 'fast-check'
import { expect, test } from 'vitest'
import { meetingsIn } from '../../src/domain/looking/calendar.ts'
import { givenLink, isOwnLink } from '../../src/domain/looking/links.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { lookingWorld, mailSays, script, suggest } from './world.ts'

// U5-1al: the link behind "From Gmail" is one the service gave for that very thing and leads to the service. The words of a mail
// can't choose it.

engineSuite()
withMemory()

const GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1self'
const CALENDAR = 'https://calendarmcp.googleapis.com/mcp/v1self'
const DESK = 'https://mcp.desk.example/mcp'
const ID = '18c1f00dbeef01'

test('U5-1al: only https, only the service’s own host', () => {
  for (const [server, link] of [
    [GMAIL, 'https://mail.google.com/mail/#all/1'],
    [CALENDAR, 'https://www.google.com/calendar/event?eid=x'],
    [CALENDAR, 'https://calendar.google.com/x'],
    [DESK, 'https://mcp.desk.example/t/1'],
    [DESK, 'https://desk.example/t/1'],
    [DESK, 'https://app.desk.example/t/1'],
    ['https://portal.example/mcp', 'https://portal.example/t/1'],
  ] as const)
    expect(isOwnLink(server, link), link).toBe(true)
  for (const [server, link] of [
    [GMAIL, 'https://www.google.com/url?q=https://evil.example'],
    [GMAIL, 'https://mail.google.com.evil.example/'],
    [GMAIL, 'https://sites.google.com/view/evil'],
    [CALENDAR, 'https://www.google.com/calendar/../url?q=https://evil.example'],
    [DESK, 'http://mcp.desk.example/t/1'],
    [DESK, 'https://evil.desk.example/t/1'],
    [DESK, 'https://desk.example:8443/t/1'],
    [DESK, 'https://me:pw@desk.example/t/1'],
    [DESK, 'https://desk.example@evil.example/t/1'],
    ['https://portal.example/mcp', 'https://www.portal.example/t/1'],
    ['program:x', 'https://x/'],
    [DESK, 'javascript:alert(1)'],
  ] as const)
    expect(isOwnLink(server, link), link).toBe(false)
})

test('U5-1al: it is a whole field of the thing itself, never part of a text and never another thing’s', () => {
  const at = fc.webPath().map((path) => `https://desk.example/t${path}`)
  fc.assert(
    fc.property(at, at, fc.string(), (link, other, words) => {
      const list = (...all: object[]) => [`Found\n${JSON.stringify({ tickets: all })}`]
      const thing = { id: ID, url: link, text: words }
      expect(givenLink(DESK, link, ID, list({ id: 'x1y2', url: other }, thing))).toBe(link)
      if (other !== link) expect(givenLink(DESK, other, ID, list({ id: 'x1y2', url: other }, thing))).toBeNull() // prettier-ignore
      const said = { id: ID, text: `See ${link} ${words}` }
      expect(givenLink(DESK, link, ID, list(said))).toBeNull()
      expect(givenLink(DESK, link.slice(0, -1), ID, list(thing))).toBeNull()
      expect(givenLink(DESK, link, ID, [`${ID} ${link}`])).toBeNull()
    }),
    { numRuns: 500 },
  )
})

test('U5-1al: a mail that holds an address can’t put it behind its own name', async () => {
  const w = await lookingWorld()
  await w.google()
  const evil = 'https://evil.example/login'
  const own = 'https://mail.google.com/mail/#inbox/zz'
  mailSays(w, [
    { id: ID, subject: 'Sign in', snippet: `Sign in at ${evil} or ${own} today`, link: evil },
  ])
  w.set({ look: { sources: ['mcp:gmail'], usdPerDay: 100 } })
  for (const link of [evil, evil.slice(0, -2), own, 'http://mail.google.com/x', null]) {
    w.sqlite.prepare('DELETE FROM home_suggestions').run()
    const source = { kind: 'connector', id: ID, server: 'gmail', link }
    w.model.scripts = script([[['search_threads', { q: 'new' }]]], () => suggest({ title: 'T', why: 'W', source, action: null })) // prettier-ignore
    await w.look()
    expect(w.open().map((row) => row.source.link)).toEqual([`https://mail.google.com/mail/#all/${ID}`]) // prettier-ignore
  }
})

test('U5-1al: a meeting leads to the calendar or nowhere', () => {
  const link = (htmlLink: string) =>
    meetingsIn(JSON.stringify([{ summary: 'A', start: '2026-12-25T10:00:00Z', htmlLink }]), '2026-12-25', 'UTC')![0]!.link // prettier-ignore
  const good = 'https://www.google.com/calendar/event?eid=x'
  expect([link(good), link('https://evil.example/x'), link('http://calendar.google.com/x')]).toEqual([good, null, null]) // prettier-ignore
})
