import type { AgentSummary, BotScreenStatus } from '@score/contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { BoldScreenView } from '../BoldScreen.tsx'
import { builder, frames, markers, ScreenRoot } from '../BoldScreen-helpers.tsx'
import { addressParts, cardLine, screenWords, shortAddress } from './screen-state.ts'
import { noteTall } from './picture-shape.ts'
import { ScreenAddress } from './ScreenAddress.tsx'
import type { LiveScreen } from './use-live-screen.ts'

// One opened screen in every state, of a Score agent and of a Hermes agent, from one table (RT.R6-9); and invariant R6-9b's
// half of the page: a site is shown only as the server's `address` of this picture.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const desktop = (over: Partial<LiveScreen>): LiveScreen => ({
  status: undefined,
  failed: false,
  hidden: false,
  toggleHidden: vi.fn(),
  confirming: false,
  ask: vi.fn(),
  taken: vi.fn(),
  ended: null,
  session: { push: vi.fn(), lastInputAt: { current: 0 }, handBack: vi.fn() },
  handBack: vi.fn(),
  ...over,
})
const score: AgentSummary = { ...builder, engine: 'score' }
const size = { width: 800, height: 600, frameSeq: 1 }
const control = {
  takeoverId: 'to1',
  since: '2026-12-24T09:08:00.000Z',
  idleExpiresAt: '2026-12-24T09:13:00.000Z',
  expiresAt: '2026-12-24T09:38:00.000Z',
}
const open = (agent: AgentSummary, live: LiveScreen, working = false) =>
  render(
    <ScreenRoot>
      <BoldScreenView
        agent={agent}
        working={working}
        frames={frames}
        markers={markers}
        approvals={[]}
        desktop={live}
      />
    </ScreenRoot>,
  ).container

test('a coding agent has a browser, everybody else a desktop, in every name of the screen', () => {
  const live = () => desktop({ status: { state: 'running', ...size }, confirming: true })
  const codex = open({ ...builder, engine: 'codex' }, live()).textContent
  expect(codex).toContain('builder’s browser')
  expect(codex).toContain('Take over builder’s browser?')
  expect(codex).not.toContain('desktop')
  cleanup()
  expect(open(builder, live()).textContent).toContain('Take over builder’s desktop?')
})

test('an agent with a Linux desktop: its name, no address line, and the words of a desktop of its own (decision 263)', () => {
  const live = () =>
    desktop({ status: { state: 'running', ...size, kind: 'desktop' }, confirming: true })
  for (const [engine, about] of [
    ['score', 'A Linux desktop in a box of its own, without your files and sign-ins.'],
    ['codex', 'A Linux desktop in a box of its own, with the work’s own copy of the app.'],
  ] as const) {
    const text = open({ ...builder, engine }, live()).textContent
    expect(text).toContain('builder’s desktop')
    expect(text).toContain('Take over builder’s desktop?')
    expect(text).toContain('builder’s desktop tools pause until you hand back.')
    expect(text).toContain(about)
    expect(text).not.toContain('No site yet')
    cleanup()
  }
  // Until the server has said which it is, it is only a screen.
  const unknown = open(score, desktop({}))
  expect(unknown.querySelector('h1')!.textContent).toBe('builder’s screen')
})

test('a picture as narrow as a phone is shown whole, a wide one fills its window', () => {
  const image = document.createElement('img')
  for (const [width, height, tall] of [
    [390, 844, true],
    [1440, 900, false],
  ] as const) {
    Object.defineProperties(image, {
      naturalWidth: { value: width, configurable: true },
      naturalHeight: { value: height, configurable: true },
    })
    noteTall({ currentTarget: image })
    expect(image.hasAttribute('data-tall')).toBe(tall)
  }
})

test('a coding agent’s screen is Score’s own only while its browser is on (decision 249)', () => {
  const codex: AgentSummary = { ...builder, engine: 'codex' }
  const gone = open(codex, desktop({ status: { state: 'unavailable', reason: 'None.' } }))
  expect(gone.textContent).not.toContain('Other sites are closed')
  cleanup()
  expect(open(codex, desktop({ status: { state: 'off' } })).textContent).toContain(
    'Nobody works here now. The app comes when builder looks at it in long work.',
  )
  cleanup()
  expect(open(codex, desktop({ status: { state: 'running', ...size } })).textContent).toContain(
    'This is the work’s own copy of the app. Other sites are closed.',
  )
})

type Case = [
  name: string,
  live: Partial<LiveScreen>,
  chip: string,
  words: string | null,
  todo?: [role: 'link' | 'button', name: string],
]
const SCORE: Case[] = [
  ['off', { status: { state: 'off' } }, 'off', 'Off. It turns on when builder needs it.'],
  ['starting', { status: { state: 'off', starting: true } }, 'starting', 'It is starting…'],
  [
    'three screens on',
    { status: { state: 'off', starting: true, reason: 'Three screens are on. It waits for one.' } },
    'starting',
    'Three screens are on. It waits for one.',
  ],
  [
    'switched off',
    { status: { state: 'unavailable', why: 'switched_off', reason: 'x' } },
    'off',
    'builder has no screen: “Browser” and “Desktop” are off.',
    ['link', 'Turn one on for builder'],
  ],
  [
    'not ready',
    { status: { state: 'unavailable', why: 'not_ready', reason: 'Docker isn’t running.' } },
    'off',
    'Docker isn’t running.',
    ['link', 'Open Settings › Computer'],
  ],
  [
    'ended three times',
    { status: { state: 'unavailable', why: 'failed', reason: 'The browser closed three times.' } },
    'off',
    'The browser closed three times.',
    ['button', 'Try again'],
  ],
  [
    'nobody can read it',
    { failed: true },
    'off',
    'Score can’t read this screen now. It keeps trying.',
  ],
  [
    'hidden',
    { hidden: true, status: { state: 'running', ...size } },
    'Watching · read-only',
    'The live picture is hidden.',
    ['button', 'Show the live picture'],
  ],
  ['live', { status: { state: 'running', ...size } }, 'Watching · read-only', null],
  ['a person elsewhere', { status: { state: 'human' } }, 'Watching · read-only', null],
  ['in control', { status: { state: 'running', ...size, control } }, 'You have control', null],
]
test.each(SCORE)('a Score agent’s screen, %s', (_name, live, chip, words, todo) => {
  const page = open(score, desktop(live))
  expect(page.querySelector('.bold-screen-head')!.textContent).toContain(chip)
  if (chip === 'off' || chip === 'starting')
    expect(page.querySelector('.bold-screen-head')!.textContent).not.toContain('Watching')
  const note = page.querySelector('.bold-screen-note')
  expect(note?.textContent ?? null)[words === null ? 'toBeNull' : 'toContain'](words)
  if (todo) expect(screen.getByRole(todo[0], { name: todo[1] })).toBeDefined()
  else expect(note?.querySelector('a, button') ?? null).toBeNull()
  // Hermes' app has no part in it.
  expect(page.textContent).not.toContain('Hermes')
})

const HERMES: Case[] = [
  ['off', { status: { state: 'off' } }, 'off', 'The screen is off.'],
  [
    'in a sandbox',
    { status: { state: 'sandboxed' } },
    'not shown',
    'This screen runs inside the agent’s sandbox',
  ],
  [
    'no bridge',
    { status: { state: 'unavailable', reason: 'No bridge.' } },
    'not shown',
    'Score can’t show this screen. No bridge.',
  ],
  ['live', { status: { state: 'running', ...size } }, 'Watching · read-only', null],
  ['in control', { status: { state: 'running', ...size, control } }, 'You have control', null],
]
test.each(HERMES)('a Hermes desktop, %s', (_name, live, chip, words) => {
  const page = open(builder, desktop(live))
  const head = page.querySelector('.bold-screen-head')!.textContent
  expect(head).toContain(chip)
  if (chip === 'off' || chip === 'not shown') expect(head).not.toContain('Watching')
  if (words) expect(screen.getByText(new RegExp(words))).toBeDefined()
  // Nothing of a Score screen: no address line, no button of its own.
  expect(page.querySelector('.bold-screen-address, .bold-screen-note')).toBeNull()
})

// DT-28: its desktops were removed while the page was open. The server then says no more than that there is nothing.
test('a coding agent whose screen was taken away: nothing says that it is watched', () => {
  const page = open({ ...score, engine: 'claude-code' }, desktop({ status: { state: 'unavailable' } })) // prettier-ignore
  expect(page.textContent).toContain('Score can’t show this screen.')
  expect(page.textContent).not.toContain('Watching')
  expect(page.querySelector('.bold-screen-readonly, [data-tone="live"]')).toBeNull()
})

// DT-30
test.each([
  ['off', { status: { state: 'off' } }, true],
  ['it starts', { status: { state: 'off', starting: true } }, true],
  ['ended', { status: { state: 'unavailable', why: 'failed', reason: 'x' } }, true],
  ['running', { status: { state: 'running', ...size } }, false],
  ['a person has it', { status: { state: 'human' } }, false],
  ['the picture is put away', { hidden: true, status: { state: 'running', ...size } }, false],
] as [string, Partial<LiveScreen>, boolean][])(
  'nothing is “live” of a screen that is off: %s',
  (_name, live, isOff) => {
    const page = open(score, desktop(live))
    const words = () => page.querySelector('.bold-screen-stage')!.textContent
    const end = () => screen.getByRole('button', { name: isOff ? 'Back to the last step' : 'Back to live' }) // prettier-ignore
    expect(/live/i.test(words()!.replace('The live picture is hidden', ''))).toBe(!isOff)
    expect(end().textContent).toBe(isOff ? '● Last' : '● Live')
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe(
      isOff ? 'Last step' : 'Live',
    )
  },
)

// DT-31: its steps still came in, from a terminal, say, and the page called them the last ones.
test.each([
  ['Hermes', builder, { status: { state: 'off' } }],
  ['Hermes, it starts', builder, { status: { state: 'off', starting: true } }],
  ['Score', score, { status: { state: 'off' } }],
  ['Score, it ended', score, { status: { state: 'unavailable', why: 'failed', reason: 'x' } }],
  ['coding', { ...builder, engine: 'codex' }, { status: { state: 'off' } }],
] as [string, AgentSummary, Partial<LiveScreen>][])(
  'the steps of an agent that works are live, though its screen is off: %s',
  (_name, agent, live) => {
    const page = open(agent, desktop(live), true)
    expect(page.querySelector('.bold-sc-chip--off')!.textContent).toMatch(/^(off|starting)$/)
    expect(screen.getByRole('button', { name: 'Back to live' }).textContent).toBe('● Live')
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('Live')
    expect(page.querySelector('.bold-screen-where')!.textContent).toBe('live')
    expect(screen.getByText('Live', { selector: '.sr-only' })).toBeDefined()
    expect(page.textContent).toContain('This is its newest recorded step.')
    expect(page.textContent).not.toMatch(/last recorded|last step|Nobody works/i)
  },
)

// DT-34: after "Remove" a coding agent has no screen of Score's any more, and the page said "Live" beside "not shown".
test('nothing is “live” of a screen that the server doesn’t know any more', () => {
  const page = open({ ...builder, engine: 'claude-code' }, desktop({ status: { state: 'unavailable' } })) // prettier-ignore
  expect(page.querySelector('.bold-sc-chip--off')!.textContent).toBe('not shown')
  expect(screen.getByRole('button', { name: 'Back to the last step' }).textContent).toBe('● Last')
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('Last step')
})

test('NEW R6-9d: “Try again” asks the server once, and a refusal is said', async () => {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url}`)
    return new Response(JSON.stringify({ error: { code: 'internal', message: 'no' } }), {
      status: 500,
    })
  })
  open(score, desktop({ status: { state: 'unavailable', why: 'failed', reason: 'It ended.' } }))
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'That didn’t work. Try again in a moment.',
  )
  expect(calls.filter((call) => call.startsWith('POST'))).toEqual([
    'POST /api/agents/builder/bot-screen/try-again',
  ])
})

const states = ['off', 'human', 'sandboxed', 'unavailable', 'running'] as const
const anyStatus = fc.record({
  state: fc.constantFrom(...states),
  held: fc.boolean(),
  hidden: fc.boolean(),
  failed: fc.boolean(),
  address: fc.option(
    fc.oneof(
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.constantFrom(
        ...['javascript:alert(1)', 'data:text/html,x', 'about:blank', 'not an address', ''],
        'https://xn--bcher-kva.example/a',
        'https://a.example/\u202emoc.knab',
        'https://good.example@evil.example/',
      ),
    ),
    { nil: undefined },
  ),
})
test('R6-9b: the line names the site of the server’s answer for this picture, or none', () => {
  const seen = { named: 0, none: 0, gone: 0 }
  fc.assert(
    fc.property(anyStatus, ({ state, held, hidden, failed, address }) => {
      const status: BotScreenStatus = { state, ...size }
      if (held) status.control = control
      if (address !== undefined) status.address = address
      const { container } = render(<ScreenAddress live={desktop({ status, hidden, failed })} />)
      try {
        const line = container.querySelector('.bold-screen-address')
        if (state !== 'running' || hidden) {
          seen.gone += 1
          expect(line).toBeNull()
          return
        }
        expect(line!.getAttribute('data-protected')).toBe('block')
        // Text and nothing to press, whatever the page is called.
        expect(line!.querySelector('a, input, button')).toBeNull()
        const site = line!.querySelector('b')?.textContent ?? null
        const url = address === undefined ? null : URL.parse(address)
        if (held || !url || !/^https?:$/.test(url.protocol)) {
          seen.none += 1
          expect(site).toBeNull()
        } else {
          seen.named += 1
          expect(site).toBe(url.protocol === 'https:' ? url.host : url.origin)
          // No query and no fragment: they may hold a secret.
          if (url.search.length > 1) expect(line!.textContent).not.toContain(url.search)
          expect(line!.textContent).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/)
        }
      } finally {
        cleanup()
      }
    }),
    { numRuns: 200 },
  )
  for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(5)
})

test('an address in short: the host and the path, the scheme only where it isn’t the safe one', () => {
  expect(addressParts('https://docs.example/')).toEqual({ host: 'docs.example', path: '' })
  expect(shortAddress('https://docs.example/upgrade?a=1#b')).toBe('docs.example/upgrade')
  expect(shortAddress('http://docs.example/a')).toBe('http://docs.example/a')
  expect(shortAddress('file:///etc/passwd')).toBeNull()
})

test('the words of the shared browser name no agent; a card has one line for each state', () => {
  const words = (status: BotScreenStatus) =>
    screenWords({ status, failed: false, hidden: false }, null)
  expect(words({ state: 'off' })?.text).toMatch(/^Nobody uses it now/)
  expect(words({ state: 'unavailable', why: 'switched_off', reason: 'It is off.' })).toEqual({
    text: 'It is off.',
  })
  expect(cardLine({ state: 'off' }, 'builder')).toBe('Turns on when builder needs it')
  expect(cardLine({ state: 'off', starting: true }, 'builder')).toBe('Starting…')
  expect(cardLine({ state: 'unavailable', why: 'not_ready' }, 'builder')).toMatch(/^Not ready/)
  expect(cardLine({ state: 'unavailable', why: 'failed' }, 'builder')).toMatch(/three times/)
  expect(cardLine({ state: 'running', address: 'https://a.example/b' }, 'x')).toBe('a.example/b')
  expect(cardLine({ state: 'running' }, 'x')).toBeNull()
  expect(cardLine(undefined, 'x')).toBeNull()
})
