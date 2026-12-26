import fc from 'fast-check'
import { expect, test } from 'vitest'
import { DOOR_LIMITS, Gate, type GateLimits, type Ticket } from '../../src/phone/gate.ts'
import { homeAddresses, placeOf } from '../../src/phone/places.ts'
import { Strangers } from '../../src/phone/strangers.ts'

const LIMITS: GateLimits = {
  ...{ under: 8, underEach: 2, underKnown: 4, reserved: 3 },
  ...{ burst: 10, perSecond: 2, burstEach: 4, perMinuteEach: 6 },
  ...{ burstKnown: 12, perMinuteKnown: 60, addresses: 6, knownMs: 60_000, knownEach: 2 },
}
const Step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('come' as const), who: fc.nat(11) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('end' as const), who: fc.nat(11) }) },
  {
    weight: 1,
    arbitrary: fc.record({ do: fc.constant('known' as const), who: fc.nat(11), phone: fc.nat(2) }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('forget' as const), phone: fc.nat(2) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('wait' as const), ms: fc.nat(20_000) }) },
)

test('whoever comes in whatever order: never more at once, of one or in all, than the limits say, never more is remembered, and only strangers make way', () => {
  fc.assert(
    fc.property(fc.array(Step, { maxLength: 200 }), (steps) => {
      let now = 1_000_000
      const gate = new Gate(LIMITS, () => now)
      const under: { who: number; ticket: Ticket }[] = []
      const of = (who: number) => under.filter((one) => one.who === who).length
      /** Of each phone its last addresses, and until when each counts. */
      const places = new Map<number, number[]>()
      const until = new Map<number, number>()
      const isKnown = (who: number) =>
        [...places.values()].flat().includes(who) && (until.get(who) ?? 0) > now
      const admitted: number[] = []
      for (const step of steps) {
        if (step.do === 'wait') now += step.ms
        else if (step.do === 'forget') {
          places.delete(step.phone)
          gate.forget(`p${step.phone}`)
        } else if (step.do === 'known') {
          const one = under.find(({ who }) => who === step.who)
          if (!one) continue
          gate.known(one.ticket, `p${step.phone}`)
          const before = (places.get(step.phone) ?? []).filter((who) => who !== step.who)
          places.set(step.phone, [...before, step.who].slice(-LIMITS.knownEach))
          until.set(step.who, now + LIMITS.knownMs)
        } else if (step.do === 'end') {
          const at = under.findIndex(({ who }) => who === step.who)
          if (at < 0) continue
          const [one] = under.splice(at, 1)
          gate.done(one!.ticket)
          // Its socket says so once more when it closes.
          gate.done(one!.ticket)
        } else {
          const known = isKnown(step.who)
          const before = [...under]
          const ticket: Ticket | null = gate.admit(`a${step.who}`, () => {
            const oldest = under.findIndex(({ who }) => !isKnown(who))
            expect(under[oldest]!.ticket).toBe(ticket)
            under.splice(oldest, 1)
          })
          if (!ticket) {
            expect(under).toEqual(before)
            continue
          }
          under.push({ who: step.who, ticket })
          expect(of(step.who)).toBeLessThanOrEqual(known ? LIMITS.underKnown : LIMITS.underEach)
          expect(under.length).toBeLessThanOrEqual(LIMITS.under - (known ? 0 : LIMITS.reserved))
          if (!known) admitted.push(now)
        }
        expect(gate.size.under).toBe(under.length)
        expect(gate.size.addresses).toBeLessThanOrEqual(LIMITS.addresses)
        expect(gate.size.known).toBe([...Array(12).keys()].filter(isKnown).length)
      }
      // The cost: in no stretch of time more handshakes of strangers than the burst and what comes back meanwhile.
      for (let from = 0; from < admitted.length; from++) {
        const span = (admitted.at(-1)! - admitted[from]!) / 1000
        expect(admitted.length - from).toBeLessThanOrEqual(LIMITS.burst + span * LIMITS.perSecond + 1) // prettier-ignore
      }
    }),
    { numRuns: 300 },
  )
})

const nothing = () => undefined
test('a flood from any number of addresses never keeps a linked phone out', () => {
  let now = 0
  const gate = new Gate(DOOR_LIMITS, () => now)
  const first = gate.admit('phone', nothing)!
  gate.known(first, 'p')
  gate.done(first)
  let let_in = 0
  for (let n = 0; n < 100_000; n++) {
    now += 1
    // Each holds its handshake for as long as it may.
    if (gate.admit(`x${n}`, nothing)) let_in += 1
    expect(gate.size.under).toBeLessThanOrEqual(DOOR_LIMITS.under - DOOR_LIMITS.reserved)
    if (n % 5000 === 0) {
      const own = gate.admit('phone', () => expect.unreachable('A phone never makes way'))
      expect(own, String(n)).not.toBeNull()
      gate.done(own!)
    }
  }
  expect(let_in).toBeLessThanOrEqual(DOOR_LIMITS.burst + (now / 1000) * DOOR_LIMITS.perSecond + 1)
  expect(gate.size.addresses).toBeLessThanOrEqual(DOOR_LIMITS.addresses)
})

/** Addresses that do nothing but hold as many places as they get, and a phone at an address of its own that comes every 5 s. */
function besieged(addresses: number, needsMs: number) {
  let now = 0
  const gate = new Gate(DOOR_LIMITS, () => now)
  const held = new Map<Ticket, number>()
  let [tried, through] = [0, 0]
  let phone: { ticket: Ticket; from: number; over: boolean } | null = null
  for (; now < 30 * 60_000; now += 100) {
    for (const [ticket, from] of held)
      if (now - from >= 10_000) {
        held.delete(ticket)
        gate.done(ticket)
      }
    for (let n = 0; n < addresses; n++)
      for (let k = 0; k < 4; k++) {
        const ticket: Ticket | null = gate.admit(`x${n}`, () => held.delete(ticket!))
        if (ticket) held.set(ticket, now)
      }
    if (phone && !phone.over && now - phone.from >= needsMs) {
      through += 1
      gate.done(phone.ticket)
      phone = null
    }
    if (now % 5000 === 0) {
      if (phone) gate.done(phone.ticket)
      tried += 1
      // Each time another address, as on mobile data: nothing of it is known.
      const mine = { over: false }
      const ticket = gate.admit(`mobile${tried}`, () => (mine.over = true))
      phone = ticket && Object.assign(mine, { ticket, from: now })
    }
  }
  return { tried, through }
}
test.each([
  [7, 1000],
  [7, 3000],
  [20, 1000],
])(
  '%i addresses that hold all places don’t keep out a phone at a new address that needs %i ms',
  (addresses, needs) => {
    const { tried, through } = besieged(addresses, needs)
    console.log(`${addresses} addresses, ${needs} ms: ${through} of ${tried}`)
    expect(tried).toBeGreaterThan(350)
    expect(through / tried).toBeGreaterThan(0.95)
  },
)

test('an address keeps its places only as long as a linked phone needs them', () => {
  let now = 0
  const gate = new Gate(DOOR_LIMITS, () => now)
  const come = (address: string, phoneId: string) => {
    const ticket = gate.admit(address, nothing)!
    gate.known(ticket, phoneId)
    gate.done(ticket)
  }
  come('home', 'one')
  come('home', 'two')
  // Removed: the address is a stranger's again, but not while another phone is there.
  gate.forget('one')
  expect(gate.size.known).toBe(1)
  gate.forget('two')
  expect(gate.size.known).toBe(0)
  // A phone that is on its way all day has its last three.
  for (let n = 0; n < 50; n++) {
    now += 60_000
    come(`mobile${n}`, 'three')
    expect(gate.size.known).toBeLessThanOrEqual(DOOR_LIMITS.knownEach)
  }
  now += DOOR_LIMITS.knownMs
  expect(gate.size.known).toBe(0)
})

test('one address that knocks without end uses up its own share and nobody else’s', () => {
  let now = 0
  const gate = new Gate(DOOR_LIMITS, () => now)
  let let_in = 0
  for (let n = 0; n < 60_000; n++) {
    now += 1
    const ticket = gate.admit('loud', nothing)
    if (!ticket) continue
    let_in += 1
    gate.done(ticket)
  }
  expect(let_in).toBeLessThanOrEqual(DOOR_LIMITS.burstEach + DOOR_LIMITS.perMinuteEach + 1)
  expect(gate.admit('somebody else', nothing)).not.toBeNull()
})

test('only what no router carries over the internet counts as home', () => {
  const home = ['192.168.1.4', '10.0.0.9', '172.16.0.1', '172.31.255.254', '127.0.0.1', '169.254.3.4', '::ffff:192.168.1.4', 'fd00::1', 'fe80::1'] // prettier-ignore
  const outside = ['203.0.113.7', '8.8.8.8', '100.64.0.1', '172.32.0.1', '192.169.0.1', '::ffff:8.8.8.8', '2001:db8::1', '0.0.0.0', '224.0.0.1', '', 'home', '192.168.1', '192.168.1.4 '] // prettier-ignore
  for (const address of home) expect(placeOf(address), address).toBe('home')
  for (const address of outside) expect(placeOf(address), address).toBe('outside')
})
test('the QR code names only addresses that a phone in the house can reach', () => {
  const one = (address: string, family = 'IPv4', internal = false) => ({
    ...{ address, family, internal, netmask: '', mac: '', cidr: null },
  })
  expect(
    homeAddresses({
      lo: [one('127.0.0.1', 'IPv4', true)],
      eth0: [one('192.168.1.20'), one('fe80::1', 'IPv6')],
      docker0: [one('172.17.0.1')],
      'br-12ab': [one('172.18.0.1')],
      ppp0: [one('203.0.113.7')],
      tailscale0: [one('100.80.1.2')],
    } as never),
  ).toEqual(['192.168.1.20'])
})

test('strangers are counted for a day in at most 24 numbers, whatever the clock does, and one line an hour is told', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.integer({ min: -9, max: 90 }), fc.integer({ min: 1, max: 80 })), {
        maxLength: 60,
      }),
      (steps) => {
        // prettier-ignore
        let hour = 500_000
        const told: number[] = []
        const strangers = new Strangers(() => hour * 3_600_000, () => void told.push(hour)) // prettier-ignore
        const came: number[] = []
        for (const [wait, times] of steps) {
          hour += wait
          for (let n = 0; n < times; n++) {
            strangers.came()
            came.push(hour)
          }
          const many = strangers.many
          if (many !== null) expect(many).toBeLessThanOrEqual(came.filter((at) => at > hour - 24 && at <= hour).length) // prettier-ignore
          expect((strangers as unknown as { hours?: Map<number, number> }).hours).toBeUndefined()
        }
        // Never two lines without an hour having passed in between.
        for (let at = 1; at < told.length; at++) expect(told[at]).not.toBe(told[at - 1])
      },
    ),
  )
  let now = 0
  const strangers = new Strangers(() => now)
  for (let n = 0; n < 49; n++) strangers.came()
  expect(strangers.many).toBeNull()
  strangers.came()
  expect(strangers.many).toBe(50)
  now += 24 * 3_600_000
  expect(strangers.many).toBeNull()
})
