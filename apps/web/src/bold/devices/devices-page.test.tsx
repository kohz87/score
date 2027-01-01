import type { Devices, LinkedPhone } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { protectedClasses } from '../../themes/protected-surfaces.ts'
import { sanitiseCss } from '../../themes/sanitise.ts'
import { button, field, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { readOutside } from './AddressForm.tsx'
import { DevicesPage } from './DevicesPage.tsx'

// Settings › Devices (decision 232).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const ID = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
const LINK = '0b8c7c0e-2f0e-4a55-8a0a-5a0a6d1f2c33'
const SECRET = 'made-up-secret-of-the-code'
const phone: LinkedPhone = {
  ...{ id: ID, name: 'My phone', linkedAt: '2026-12-20T10:00:00.000Z', approves: true },
  ...{ lastSeenAt: '2026-12-25T10:00:00.000Z', lastPlace: 'outside', here: false },
}
const shut: Devices = {
  door: {
    ...{ on: false, open: false, port: 8797, trouble: null, outside: null },
    ...{ home: ['192.168.1.20'], strangers: null, putBack: false },
  },
  ...{ phones: [], link: null, acts: [] },
}
const open: Devices = {
  ...shut,
  door: { ...shut.door, on: true, open: true, outside: { host: 'home.example.org', port: 41000 } },
}

/** The page is what the last change made of it. */
function show(first: Devices, changes: Record<string, Partial<Devices>> = {}) {
  let now = first
  const server = serve({
    'GET settings/devices': () => Response.json(now),
    ...Object.fromEntries(
      Object.entries(changes).map(([route, change]) => [
        route,
        () => Response.json((now = { ...now, ...change })),
      ]),
    ),
    'POST settings/devices/link': () => {
      const until = new Date(Date.now() + 300_000).toISOString()
      now = { ...now, link: { id: LINK, until, asks: null, stopped: false } }
      return Response.json({ id: LINK, code: JSON.stringify({ secret: SECRET }), until })
    },
  })
  renderInRoom(<DevicesPage />)
  return {
    last: () => server.sent.filter(({ method }) => method !== 'GET').at(-1),
    changed: () => server.sent.filter(({ method }) => method !== 'GET').length,
    then: (change: Partial<Devices>) => void (now = { ...now, ...change }),
  }
}
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const text = () => document.body.textContent

test('at the address of the network door it says where phones are linked', async () => {
  const message =
    'Phones are linked and removed on the computer that Score runs on, or at its home address, not at this one.'
  serve({
    'GET settings/devices': () =>
      Response.json({ error: { code: 'forbidden', message } }, { status: 403 }),
  })
  renderInRoom(<DevicesPage />)
  expect((await screen.findByRole('alert', {}, { timeout: 5000 })).textContent).toBe(message)
})

test('it is off, says that nothing listens, and goes on only with the password', async () => {
  const server = show(shut, { 'PUT settings/devices/door': { door: open.door } })
  const box = await screen.findByRole<HTMLInputElement>('checkbox')
  expect(box.checked).toBe(false)
  expect(text()).toContain('Off: Score doesn’t listen for phones at all.')
  expect(button('Link a phone').disabled).toBe(true)
  fireEvent.click(box)
  // Not on before the server says so.
  expect(box.checked).toBe(false)
  expect(server.changed()).toBe(0)
  type('Security password', 'made-up')
  fireEvent.click(button('Switch on'))
  await waitFor(() => expect(box.checked).toBe(true))
  expect(server.last()).toMatchObject({ path: 'settings/devices/door', body: { on: true, password: 'made-up' } }) // prettier-ignore
  expect(document.body.innerHTML).not.toContain('made-up')
})
test('one press shuts it, without a password', async () => {
  const server = show(open, { 'PUT settings/devices/door': { door: shut.door } })
  const box = await screen.findByRole<HTMLInputElement>('checkbox')
  fireEvent.click(box)
  await waitFor(() => expect(box.checked).toBe(false))
  expect(server.last()?.body).toEqual({ on: false })
})

test('what the router needs: this one port to this computer, never another, and no guess about the outside', async () => {
  show(open)
  const words = (await screen.findByText(/In your router/)).textContent
  expect(words).toBe('In your router, forward this one port to the computer that Score runs on (192.168.1.20): TCP 41000 outside to 8797 there. That computer then needs a fixed address, which most routers can give it (“DHCP reservation”).') // prettier-ignore
  const never = screen.getByText(/Never forward/).textContent
  for (const port of ['8750', '8795', window.location.port]) expect(never).toContain(port)
  expect(never).not.toContain('8797')
  expect(text()).toContain('Score can’t check from in here whether it is reachable from outside')
})

test('port and outside address: only while it is off, and with the password', async () => {
  show(open)
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Change' })).disabled).toBe(true) // prettier-ignore
  disposeRoomTest()
  const server = show(shut, {
    'PUT settings/devices/address': { door: { ...shut.door, outside: open.door.outside } },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Change' }))
  type('Security password', 'made-up')
  type('Outside address', 'https://home.example.org')
  expect(button('Save').disabled).toBe(true)
  type('Outside address', 'Home.example.org:41000')
  type('Port on Score’s computer', '80')
  expect(button('Save').disabled).toBe(true)
  type('Port on Score’s computer', '8797')
  fireEvent.click(button('Save'))
  expect(await screen.findByText('home.example.org:41000')).toBeDefined()
  expect(server.last()?.body).toEqual({ port: 8797, outside: { host: 'home.example.org', port: 41000 }, password: 'made-up' }) // prettier-ignore
})
test('an outside address is a name or an address, with or without a port', () => {
  const read = (typed: string) => readOutside(typed, 8797)
  expect(read(' ')).toEqual({ outside: null })
  expect(read('203.0.113.7')).toEqual({ outside: { host: '203.0.113.7', port: 8797 } })
  expect(read('a.example:1')).toEqual({ outside: { host: 'a.example', port: 1 } })
  for (const wrong of [
    'a.example:',
    'a.example:0',
    'a.example:70000',
    'a.example:x',
    'home',
    '[::1]:80',
    'a.example/x',
    'me@a.example',
  ])
    // prettier-ignore
    expect(typeof read(wrong), wrong).toBe('string')
})

test('a phone is linked with the code and the person’s yes to its number', async () => {
  const server = show(open, {
    'POST settings/devices/link/confirm': { link: null, phones: [phone] },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Link a phone' }))
  type('Security password', 'made-up')
  fireEvent.click(button('Show the code'))
  expect(await screen.findByRole('img', { name: 'Code for linking a phone' })).toBeDefined()
  expect(server.last()?.body).toEqual({ password: 'made-up' })
  // It is in the picture only, not as words.
  expect(document.body.innerHTML).not.toContain(SECRET)
  server.then({ link: { id: LINK, until: new Date().toISOString(), asks: { name: 'My phone', number: '247 937' }, stopped: false } }) // prettier-ignore
  const ask = await screen.findByRole('form', { name: 'Is this your phone?' }, { timeout: 4000 })
  expect(ask.textContent).toContain('247 937')
  expect(ask.textContent).toContain('“My phone” read the code.')
  expect(screen.queryByRole('img', { name: 'Code for linking a phone' })).toBeNull()
  const before = server.changed()
  expect(before).toBe(1)
  fireEvent.click(within(ask).getByRole('button', { name: 'Yes, that is my phone' }))
  expect(await screen.findByText('My phone is linked.')).toBeDefined()
  expect(server.last()?.body).toEqual({ id: LINK, number: '247 937' })
})
test('“No” ends the code, and a code that ran out says so', async () => {
  const server = show(open, { 'DELETE settings/devices/link': { link: null } })
  const begin = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Link a phone' }))
    type('Security password', 'made-up')
    fireEvent.click(button('Show the code'))
    await screen.findByRole('img', { name: 'Code for linking a phone' })
  }
  await begin()
  server.then({ link: { id: LINK, until: new Date().toISOString(), asks: { name: 'Other', number: '111 222' }, stopped: false } }) // prettier-ignore
  fireEvent.click(await screen.findByRole('button', { name: 'No' }, { timeout: 4000 }))
  await waitFor(() => expect(server.last()).toMatchObject({ method: 'DELETE', path: 'settings/devices/link' })) // prettier-ignore
  await begin()
  server.then({ link: null })
  expect(await screen.findByText(/no longer valid/, undefined, { timeout: 4000 })).toBeDefined()
}, 15_000)

test('a phone that stopped can’t be said yes to: the page says so and offers a new code', async () => {
  const server = show(open)
  fireEvent.click(await screen.findByRole('button', { name: 'Link a phone' }))
  type('Security password', 'made-up')
  fireEvent.click(button('Show the code'))
  await screen.findByRole('img', { name: 'Code for linking a phone' })
  const asks = { name: 'My phone', number: '247 937' }
  server.then({ link: { id: LINK, until: new Date().toISOString(), asks, stopped: false } })
  await screen.findByRole('form', { name: 'Is this your phone?' }, { timeout: 4000 })
  server.then({ link: { id: LINK, until: new Date().toISOString(), asks, stopped: true } })
  expect(await screen.findByText('The phone stopped. Nothing was linked. To try again, make a new code.', undefined, { timeout: 4000 })).toBeDefined() // prettier-ignore
  expect(screen.queryByRole('button', { name: 'Yes, that is my phone' })).toBeNull()
  expect(text()).not.toContain('247 937')
  expect(button('Link a phone').disabled).toBe(false)
}, 15_000)

test('the phones: when, from where, and Remove asks once', async () => {
  const other = { ...phone, id: LINK, name: 'Old phone', here: true, lastPlace: 'home', approves: false } as const // prettier-ignore
  const server = show(
    { ...open, phones: [phone, other] },
    { [`DELETE settings/devices/phones/${ID}`]: { phones: [other] } },
  )
  const [first, second] = await screen.findAllByRole('listitem').then((all) => all.slice(-2))
  expect(first!.textContent).toMatch(/Linked .*2026 · last seen .* from outside/)
  expect(second!.textContent).toContain('connected now at home')
  expect(second!.textContent).toContain('It has no fingerprint reader')
  fireEvent.click(button('Remove My phone'))
  expect(server.changed()).toBe(0)
  fireEvent.click(within(screen.getByRole('form')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.queryByText('My phone')).toBeNull())
  expect(server.last()).toMatchObject({ method: 'DELETE', path: `settings/devices/phones/${ID}` })
})

test('each trouble has its sentence, and many strangers have a line', async () => {
  for (const [trouble, words] of [
    ['port_taken', /Another program uses port 8797/],
    ['key_lost', /can’t read its own key/],
    ['failed', /couldn’t open/],
  ] as const) {
    show({ ...open, door: { ...open.door, open: false, trouble, strangers: 1200 } })
    expect((await screen.findByRole('alert')).textContent).toMatch(words)
    expect(screen.queryByRole('button', { name: 'Start anew' }) !== null).toBe(trouble === 'key_lost') // prettier-ignore
    expect(text()).toContain(`Somebody unknown knocked ${(1200).toLocaleString()} times`)
    disposeRoomTest()
  }
  show(open)
  await screen.findByRole('checkbox')
  expect(text()).not.toContain('Somebody unknown')
})

test('after a backup was put back it says why the door is shut and the phones are gone, until it is open again', async () => {
  const words = 'Score was put back from a backup, copied or moved to another folder, so the door was shut and every phone removed: switch it on and link your phones again.' // prettier-ignore
  show({ ...shut, door: { ...shut.door, putBack: true } })
  expect(await screen.findByText(words)).toBeDefined()
  disposeRoomTest()
  show(shut)
  await screen.findByRole('checkbox')
  expect(text()).not.toContain('put back')
})

test('the switch is the sliding one of the other settings', async () => {
  show(shut)
  const box = await screen.findByRole('checkbox', { name: /^Linked phones can connect/ })
  expect(box.closest('.setswitch')).not.toBeNull()
})

test('no look of a theme hides or covers the switch, the code or the question', () => {
  const at = (file: string) => readFileSync(join(__dirname, file), 'utf8')
  for (const name of ['bold-devices-switch', 'bold-telegram-ask']) {
    expect(protectedClasses).toContain(name)
    const { css } = sanitiseCss(`.${name} { opacity: 0; }`, { confine: true })
    expect(css).not.toContain(name)
  }
  expect(at('DoorCard.tsx')).toMatch(/className="bold-devices-switch" data-protected="flex"/)
  expect(at('LinkPhone.tsx')).toMatch(/className="bold-telegram-ask"\s+data-protected="flex"/)
})

test('what a phone changed stands there with its name, also when it is gone', async () => {
  const at = '2026-12-25T10:00:00.000Z'
  const act = { at, phone: 'Old phone', agent: 'Builder', detail: null }
  const { phones } = open
  show({
    ...{ ...open, phones },
    acts: [
      { ...act, act: 'model', detail: 'from large (one) to small (one)' },
      { ...act, act: 'stop', detail: 'Compare three offers' },
      { ...act, act: 'stop' },
      { ...act, act: 'resume' },
      { ...act, act: 'pause' },
      { ...act, act: 'pause_all', agent: null },
      { ...act, act: 'note_save', agent: null, detail: 'Work/Offer.md' },
      { ...act, act: 'note_delete', agent: null, detail: 'Old.md' },
      { ...act, act: 'fact_correct' },
      { ...act, act: 'fact_forget' },
    ],
  })
  await screen.findByText('What phones changed')
  const lines = [
    'Builder got another model, from large (one) to small (one)',
    'Builder was stopped: Compare three offers',
    'Builder may work again',
    'Builder was paused',
    'Everyone was paused',
    'The note Work/Offer.md was changed',
    'The note Old.md was deleted',
    'What Builder remembers was corrected',
    'Something Builder remembered was forgotten',
  ]
  for (const line of lines) expect(text()).toContain(line)
  expect(text()).toContain('from Old phone')
  expect(text()).toContain('It can’t change rules, permissions, keys, passwords or devices')
})
