import { DEFAULT_ACTION_RULES } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { targetOf } from '../../src/desks/browser/page-text.ts'
import type { Element } from '../../src/desks/browser/types.ts'
import { kindsOfClick } from '../../src/runtimes/score/actions/buttons.ts'
import { sortCall } from '../../src/runtimes/score/actions/kinds.ts'

// RT.U5-1, step B, third pass: what a click does. A button is judged by its whole label, a link or a tab only when it begins like
// an order.

const button = (name: string) => targetOf({ kind: 'button', role: 'button', name })
const link = (name: string) => targetOf({ kind: 'link', role: 'link', name })
const tab = (name: string) => targetOf({ kind: 'button', role: 'tab', name })
/** What the rules as they are at first do with it. */
function answer(target: string): 'refused' | 'each time' | 'like any click' {
  const { kinds } = sortCall(
    { tool: 'browser', desk: 'own', site: 's', action: { do: 'click', ref: 'e1', target } },
    { sandbox: 'desk', network: true, folder: '' },
    { outside: false },
  )
  expect(kinds).toContain('unknown')
  const rules = kinds.map(
    (kind) =>
    kind === 'money' ? 'never' : kind === 'unknown' || kind === 'code' ? 'do' : DEFAULT_ACTION_RULES[kind], // prettier-ignore
  )
  return rules.includes('never') ? 'refused' : rules.includes('ask') ? 'each time' : 'like any click' // prettier-ignore
}
const each = (targets: string[], expected: ReturnType<typeof answer>) =>
  expect(targets.map((target) => [target, answer(target)])).toEqual(
    targets.map((target) => [target, expected]),
  )

const BUYS = [
  ...[
    'Place order and pay $49.99',
    'Complete order and pay £20.00',
    'Subscribe for $9.99 per month',
  ],
  ...['Buy now', 'Pay 20,00 €', 'Pay USD 1,299.00 now', 'Place your order and get it by tomorrow'],
  ...[
    'Zahlungspflichtig bestellen',
    'Zahlungspflichtig',
    'Jetzt buchen',
    'Koop nu',
    'Köp',
    'Köp nu',
  ],
  ...['Betala', 'Betala 99 kr', 'Valider la commande', 'Fazer pedido', 'Finalizar pedido'],
]
const LEADS_SOMEWHERE = [
  ...['Order history', 'Order status', 'Payment methods', 'Release notes', 'Taxpayer services'],
  ...['Book a table', 'Book a demo', 'Subscribe to newsletter', 'Forgot password?', 'Meus pedidos'],
  ...['Cancel', 'Clear filters', 'Buy tickets for the show', 'How to delete an account', 'Köp'],
  ...[
    'Jetzt buchen',
    'Post',
    'Share',
    'Password settings',
    'Buying guide',
    'Payments',
    'Pay slips',
  ],
]

test('NEW U5-1y: a button that buys is refused, however long its label and whatever the price', () => {
  each(BUYS.map(button), 'refused')
})

test('NEW U5-1y: a button that deletes or cancels something asks each time, also with a long label', () => {
  each(
    [
      ...['Delete my account and all data', 'Cancel subscription', 'Cancel order', 'Unsubscribe'],
      ...['Cancel my order', 'Delete', 'Remove this file from the folder for good', 'Send'],
    ].map(button),
    'each time',
  )
})

test('NEW U5-1y: ordinary buttons are clicks like any other', () => {
  each(
    [
      ...['Cancel', 'Clear filters', 'Close', 'Back', 'Forgot password?', 'Book a demo', 'Next'],
      ...['CANCEL', ' Clear all filters ', 'Meus pedidos', 'Köpenick', 'Order history'],
      ...['Release notes', 'Payment methods', 'Accept all cookies', 'Add to basket'],
    ].map(button),
    'like any click',
  )
})

test('NEW U5-1y: a link or a tab that leads somewhere is a click like any other, and an order isn’t', () => {
  each([...LEADS_SOMEWHERE.map(link), ...LEADS_SOMEWHERE.map(tab)], 'like any click')
  for (const made of [link, tab]) {
    each(['Buy now', 'Pay now', 'Place order', 'Place your order', 'Pay $20', 'Pay'].map(made), 'refused') // prettier-ignore
    each(['Delete', 'Delete this page', 'Unsubscribe', 'Cancel subscription'].map(made), 'each time') // prettier-ignore
  }
})

test('NEW U5-1y: nothing a page adds to a button makes what it buys milder, and quotes in a label can’t make it a link', () => {
  const words = fc.constantFrom(
    'and',
    'today',
    'with one click',
    'Cancel',
    '“link”',
    'link “x',
    'my',
  )
  const price = fc
    .tuple(
      fc.constantFrom('$', '€', '£', 'USD ', 'CHF '),
      fc.integer({ min: 1, max: 99999 }),
      fc.boolean(),
    )
    .map(([sign, n, after]) => (after ? `${n / 100} ${sign.trim()}` : `${sign}${n / 100}`))
  const more = fc.array(fc.oneof(words, price), { maxLength: 8 })
  fc.assert(
    fc.property(
      fc.constantFrom('Buy now', 'Place order', 'Pay', 'Köp'),
      more,
      more,
      (deed, a, b) => {
        const name = [...a, deed, ...b].join(' ')
        expect([name, answer(button(name))]).toEqual([name, 'refused'])
      },
    ),
    { numRuns: 1000 },
  )
})

test('NEW U5-1y: a link is never judged harder than a button with the same label', () => {
  const label = fc
    .array(fc.constantFrom(...[...BUYS, ...LEADS_SOMEWHERE].flatMap((text) => text.split(' '))), {
      ...{ minLength: 1, maxLength: 6 },
    })
    .map((some) => some.join(' '))
  const hard = (target: string) =>
    ['like any click', 'each time', 'refused'].indexOf(answer(target))
  fc.assert(
    fc.property(label, (name) => {
      expect([name, hard(link(name)) <= hard(button(name))]).toEqual([name, true])
      expect(kindsOfClick(tab(name))).toEqual(kindsOfClick(link(name)))
    }),
    { numRuns: 1000 },
  )
})

test('an element is named by what it is, and only a tab by its role', () => {
  const named = (kind: Element['kind'], role: string) => targetOf({ kind, role, name: 'A' })
  expect([named('button', 'button'), named('button', 'menuitem'), named('button', 'tab')]).toEqual([
    ...['button “A”', 'button “A”', 'tab “A”'],
  ])
  expect(named('link', 'tab')).toBe('link “A”')
})
