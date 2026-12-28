import { ACTION_KINDS, ACTION_NAMES, DEFAULT_ACTION_RULES, needsPassword } from '@score/contract'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { emit, mainIs, openApp, server } from '../home/home-test-helpers.tsx'

// U5-1o: the Rules page, whatever a person presses and types, and whatever another window sets meanwhile.

const LABELS = { do: 'Do it', ask: 'Ask me', never: 'Never' } as const
const kind = fc.constantFrom(...ACTION_KINDS)
const rule = fc.constantFrom('do' as const, 'do' as const, 'ask' as const, 'never' as const)
const press = fc.record({ op: fc.constant('press' as const), kind, rule })
const type = fc.record({
  op: fc.constant('type' as const),
  text: fc.constantFrom('right', 'right', 'wrong', 'wrong', ''),
})
const submit = fc.record({ op: fc.constant('submit' as const) })
const cancel = fc.record({ op: fc.constant('cancel' as const) })
const elsewhere = fc.record({ op: fc.constant('elsewhere' as const), kind, rule })
/** Often in the order a person has in mind, else in any. */
const steps = fc
  .array(
    fc.oneof(
      fc.tuple(press, type, submit),
      fc.tuple(press, type, press, submit),
      fc.tuple(press, type, elsewhere, submit),
      fc.tuple(fc.oneof(press, type, submit, cancel, elsewhere)),
    ),
    { minLength: 3, maxLength: 7 },
  )
  .map((parts) => parts.flat())
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)))
const field = () => screen.queryByLabelText<HTMLInputElement>('Security password')
const met = { sent: 0, widened: 0, refused: 0, moved: 0 }

test('U5-1o: a password goes only to the kind it was typed for, and the page never shows a rule the server hasn’t', async () => {
  await fc.assert(
    fc.asyncProperty(steps, async (steps) => {
      Object.assign(server, { home: mainIs('lead'), rules: DEFAULT_ACTION_RULES, posts: [] })
      openApp('/b/settings/rules')
      await screen.findByRole('region', { name: 'What lead may do' })
      const group = (name: string) => screen.getByRole('group', { name })
      /** The kind that is asked for, and what was typed since. */
      let asked: string | null = null
      let typed = ''
      for (const one of steps) {
        const before = server.posts.length
        const rules = server.rules
        if (one.op === 'press') {
          if (typed) met.moved += 1
          fireEvent.click(within(group(ACTION_NAMES[one.kind])).getByRole('button', { name: LABELS[one.rule] })) // prettier-ignore
          const changes = rules[one.kind] !== one.rule
          asked = changes && needsPassword(one.kind, one.rule) ? one.kind : null
          typed = ''
          await settle()
          expect(server.posts.length - before).toBe(changes && asked === null ? 1 : 0)
        } else if (one.op === 'type' && asked) {
          fireEvent.change(field()!, { target: { value: one.text } })
          typed = one.text
        } else if (one.op === 'cancel' && asked) {
          fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
          asked = null
          typed = ''
        } else if (one.op === 'elsewhere') {
          server.rules = { ...server.rules, [one.kind]: one.rule }
          act(() => emit('home.changed', { main: 'lead' }))
          await settle()
        } else if (one.op === 'submit' && asked) {
          fireEvent.submit(field()!.form!)
          await settle()
          const news = server.posts.slice(before).map(({ body }) => body)
          if (!typed) expect(news).toEqual([])
          else {
            met.sent += 1
            expect(news).toEqual([{ agentId: 'lead', kind: asked, rule: 'do', password: typed }])
            if (typed === 'right') {
              met.widened += 1
              asked = null
            } else met.refused += 1
            typed = ''
          }
        }
        expect(field() === null).toBe(asked === null)
        if (asked) expect(field()!.value).toBe(typed)
        for (const kind of ACTION_KINDS) {
          const on = within(group(ACTION_NAMES[kind])).getAllByRole('button').filter((button) => button.getAttribute('aria-pressed') === 'true') // prettier-ignore
          expect(on.map((button) => button.textContent)).toEqual([LABELS[server.rules[kind]]])
        }
      }
      cleanup()
    }),
    { numRuns: 60 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5)
}, 240_000)
