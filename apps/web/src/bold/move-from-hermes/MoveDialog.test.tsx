import type { HermesCopyPreview } from '@score/contract'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { button, field, refusal } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import {
  builder,
  designer,
  digestOf,
  leadBlocked,
  leadFree,
  HOLD,
  PAUSE,
  STOP,
} from './move-fixtures.ts'
import { answer, moved, next, openMove, toLast, fakeDialogs } from './move-test-utils.tsx'
import { NO_CHANGES, NO_CHOICES } from './move-model.ts'
import { MoveParts } from './MoveParts.tsx'

fakeDialogs()
const PATH = 'agents/lead/hermes-copy'
const GET = `GET ${PATH}`
const POST = `POST ${PATH}`
const tick = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name })
const later = () => {
  let give: (response: Response) => void = () => {}
  const promise = new Promise<Response>((resolve) => (give = resolve))
  return { promise, give: (response: Response) => act(async () => give(response)) }
}
/** On the screen as it is: in no closed row. */
const open = (element: Element) =>
  element.closest('details:not([open])') === null || element.closest('summary') !== null
const isOpen = (text: string) => screen.getAllByText(text, { exact: false }).some(open)

test('lead: every step, what is sent, and what is left to do', async () => {
  const { by, onClose } = openMove({ [GET]: answer(leadFree()), [POST]: () => moved() })
  expect(screen.getByRole('status').textContent).toMatch(/Reading its texts.*ten seconds/)
  expect(button('Next').disabled).toBe(true)
  expect(await screen.findByText('It uses an API key, so Score fits.')).toBeDefined()
  await next('What comes along')
  // The step takes the keyboard along.
  expect(document.activeElement?.textContent).toBe('What comes along')
  expect(isOpen('It can’t be reached on Telegram any more.')).toBe(true)
  // Its texts as they are, never as markdown.
  const persona = screen.getByLabelText('Text of Persona')
  expect(persona.textContent).toBe('# You are calm\nNever show [redacted] to anybody.')
  expect(isOpen('A key was removed from this text.')).toBe(true)
  fireEvent.click(tick(/release-notes/))
  fireEvent.click(tick(/Prefers short answers/))
  await next('First, in Hermes')
  expect(screen.getByText('Score never changes your Hermes.')).toBeDefined()
  // R7-5g: what waits there can still start, and how to stop it.
  expect(screen.getByText(/can still start after the move/).textContent).toMatch(
    /^Its tasks also stay in Hermes\..*Hold it there with its command, or archive it there/,
  )
  await next('Move')
  expect(screen.getByText(/lead will run on Score with small\./).textContent).toContain(
    'its role, persona and instructions, 1 note, 1 skill, 1 repeating job (turned off) and 1 task',
  )
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.click(button('Move lead to Score'))
  fireEvent.click(button(/Moving|Move lead/))
  expect(await screen.findByText('lead now runs on Score')).toBeDefined()
  expect(by('POST').map(({ body }) => body)).toEqual([
    {
      ...{ digest: digestOf('b'), to: 'score', model: { providerId: 'demo', model: 'small' } },
      ...{ notes: ['n1'], skills: ['s1'], jobs: ['j1'], tasks: ['t1'], keep: [] },
    },
  ])
  expect(screen.getByRole('link', { name: 'Turn on its repeating job' })).toBeDefined()
  expect(screen.getByText(STOP.command)).toBeDefined()
  fireEvent.click(button('Done'))
  expect(onClose).toHaveBeenCalledOnce()
})

test('builder signs in with ChatGPT: Codex is suggested, and its password is asked and never kept', async () => {
  const path = 'agents/builder/hermes-copy'
  let tries = 0
  let reads = 0
  const { by } = openMove(
    {
      [`GET ${path}`]: () => Response.json(builder(reads++ === 0 ? 'score' : 'codex')),
      [`POST ${path}`]: () =>
        ++tries === 1
          ? refusal('wrong_password', 403)
          : moved({ engine: 'codex', reset: ['access'], screenOff: true }),
    },
    'builder',
  )
  expect(
    await screen.findByText(
      'It uses your ChatGPT sign-in, so Codex fits. Codex can’t lead a team.',
    ),
  ).toBeDefined()
  await waitFor(() => expect(field('Codex').checked).toBe(true))
  await toLast()
  for (const password of ['wrong-secret', 'right-secret']) {
    expect(button('Move builder to Codex').disabled).toBe(true)
    fireEvent.change(field('Security password'), { target: { value: password } })
    fireEvent.click(button('Move builder to Codex'))
    await waitFor(() => expect(screen.queryByText('Moving…')).toBeNull())
    expect(document.body.innerHTML).not.toContain(password)
  }
  expect(await screen.findByText('builder now runs on Codex')).toBeDefined()
  expect(screen.getByText('Its screen and browser are off.')).toBeDefined()
  const [first, second] = by('POST')
  expect(second!.body).toMatchObject({ to: 'codex', model: null, password: 'right-secret' })
  // An answered attempt is over: the next one is another.
  expect(second!.key).not.toBe(first!.key)
})

test('designer: a part that couldn’t be read is said, and a model has to be picked', async () => {
  openMove({ 'GET agents/designer/hermes-copy': answer(designer()) }, 'designer')
  await screen.findByText(/Score couldn’t see how it signs in/)
  expect(button('Next').disabled).toBe(true)
  await screen.findByRole('option', { name: 'Demo models' })
  fireEvent.change(field('Endpoint'), { target: { value: 'demo' } })
  await screen.findByRole('option', { name: 'Small' })
  fireEvent.change(field('Model'), { target: { value: 'small' } })
  await next('What comes along')
  expect(isOpen('Its settings aren’t readable.')).toBe(true)
  expect(isOpen('Score couldn’t count the chats outside Score.')).toBe(true)
  expect(screen.getByText(/^Nothing found in Hermes: Role, Persona/)).toBeDefined()
})

test('no endpoint yet: a link to where a key is added', async () => {
  openMove({
    [GET]: answer(leadFree()),
    'GET model-providers': () => Response.json({ items: [] }),
  })
  const link = await screen.findByRole('link', { name: 'Add one under Models and keys' })
  expect(link.getAttribute('href')).toBe('/b/settings/connections')
})

test('blockers, the commands exactly as the server wrote them, and looking again', async () => {
  const writeText = vi.fn(() => Promise.resolve())
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  let reads = 0
  openMove({ [GET]: () => Response.json(++reads === 1 ? leadBlocked() : leadFree()) })
  await next('What comes along')
  await next('First, in Hermes')
  const blockers = screen.getByRole('list', { name: 'What is in the way' })
  const link = await within(blockers).findByRole('link', { name: 'Team room' })
  expect(link.getAttribute('href')).toBe('/b?room=room-1')
  expect(blockers.textContent).toContain('Morning overview: this job is still on in Hermes')
  expect(blockers.textContent).toContain('Read the plan: Hermes can start this task at any time')
  expect(button('Next').disabled).toBe(true)
  const commands = screen.getByRole('list', { name: 'Commands for Hermes' })
  expect(commands.getAttribute('data-protected')).toBe('block')
  expect([...commands.querySelectorAll('code')].map((code) => code.textContent)).toEqual([
    PAUSE.command,
    HOLD.command,
    STOP.command,
  ])
  fireEvent.click(within(commands).getAllByRole('button', { name: 'Copy' })[0]!)
  expect(await within(commands).findByText('Copied.')).toBeDefined()
  expect(writeText).toHaveBeenCalledWith(PAUSE.command)
  fireEvent.click(button('Look again'))
  expect(await screen.findByText('Nothing is in the way.')).toBeDefined()
  // Turning the job off changed nothing a person has to look at again.
  await next('Move')
})

test('copy_changed: reads anew, keeps the ticks, marks the change and never moves by itself', async () => {
  let reads = 0
  const newer = leadFree({ digest: digestOf('d') })
  newer.parts = newer.parts.map((one) =>
    one.part === 'tasks'
      ? { ...one, items: [...one.items, { ...one.items[0]!, id: 't9', label: 'Order paper' }] }
      : one,
  )
  const { by } = openMove({
    [GET]: () => Response.json(++reads === 1 ? leadFree() : newer),
    [POST]: () => (by('POST').length === 1 ? refusal('copy_changed') : moved()),
  })
  await next('What comes along')
  fireEvent.click(tick(/release-notes/))
  fireEvent.click(tick(/Prefers short answers/))
  await next('First, in Hermes')
  await next('Move')
  fireEvent.click(button('Move lead to Score'))
  expect(await screen.findByText('Something changed since you looked.')).toBeDefined()
  expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('What comes along')
  expect(tick(/Order paper/).closest('label')!.textContent).toContain('New')
  expect(tick(/release-notes/).checked).toBe(true)
  expect(tick(/Prefers short answers/).checked).toBe(false)
  expect(by('POST')).toHaveLength(1)
  await next('First, in Hermes')
  await next('Move')
  fireEvent.click(button('Move lead to Score'))
  await screen.findByText('lead now runs on Score')
  expect(by('POST')[1]!.body).toMatchObject({
    ...{ digest: digestOf('d'), notes: ['n1'], skills: ['s1'], tasks: ['t1', 't9'] },
  })
})

test('something came in the way after the preview: back to the list, nothing moved', async () => {
  const blockers = [{ kind: 'run', id: 'room-1', label: 'Team room', target: 'room' }]
  openMove({
    [GET]: answer(leadFree()),
    [POST]: () => refusal('agent_busy', 409, { blockers }),
  })
  await toLast()
  fireEvent.click(button('Move lead to Score'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/It wasn’t moved/)
  expect(screen.getByRole('list', { name: 'What is in the way' }).textContent).toMatch(/Team room/)
  expect(button('Next').disabled).toBe(true)
  fireEvent.click(button('Look again'))
  expect(await screen.findByText('Nothing is in the way.')).toBeDefined()
})

test('no answer: pressing again sends the same attempt, with the same key', async () => {
  const { by } = openMove({
    [GET]: answer(leadFree()),
    [POST]: () => {
      if (by('POST').length === 1) throw new TypeError('Failed to fetch')
      return moved()
    },
  })
  await toLast()
  fireEvent.click(button('Move lead to Score'))
  expect((await screen.findByRole('alert')).textContent).toBe('Score didn’t answer. Try again.')
  fireEvent.click(button('Move lead to Score'))
  await screen.findByText('lead now runs on Score')
  const [first, second] = by('POST')
  expect(second).toEqual(first)
})

test('closed in the middle and opened again: still one move, then what came of it', async () => {
  const sent = later()
  const { by, view, ui } = openMove({
    [GET]: answer(leadFree()),
    [POST]: () => sent.promise,
  })
  view.unmount()
  let toggle = () => {}
  function Page() {
    const [shown, setShown] = useState(true)
    toggle = () => setShown((now) => !now)
    return shown ? ui : <p>The page</p>
  }
  renderInRoom(<Page />)
  await toLast()
  fireEvent.click(button('Move lead to Score'))
  // It can be closed while it goes on.
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Close' })).disabled).toBe(
    false,
  )
  act(() => toggle())
  expect(screen.getByText('The page')).toBeDefined()
  act(() => toggle())
  expect(screen.getByText(/lead is being moved/)).toBeDefined()
  expect(screen.queryByRole('button', { name: /Move lead/ })).toBeNull()
  await sent.give(moved())
  expect(await screen.findByText('lead now runs on Score')).toBeDefined()
  expect(by('POST')).toHaveLength(1)
})

test('not paired, and a server without the move, are said', async () => {
  let paired = false
  openMove({ [GET]: () => (paired ? refusal('not_found', 404) : refusal('not_paired', 403)) })
  expect((await screen.findByRole('alert')).textContent).toMatch(/^Pair this browser/)
  paired = true
  fireEvent.click(button('Try again'))
  expect(await screen.findByText('This agent can’t be moved on this Score.')).toBeDefined()
})

test('a text changed in Score since the last move: Hermes’ is taken unless the person keeps it', async () => {
  const { by } = openMove({
    [GET]: answer(leadFree({ changedInScore: [{ part: 'persona', text: 'Now cheerful.' }] })),
    [POST]: () => moved(),
  })
  await next('What comes along')
  expect(field('Take the one from Hermes').checked).toBe(true)
  fireEvent.click(field('Keep the one in Score'))
  await next('First, in Hermes')
  await next('Move')
  fireEvent.click(button('Move lead to Score'))
  await screen.findByText('lead now runs on Score')
  expect(by('POST')[0]!.body).toMatchObject({ keep: ['persona'] })
})

const anyItem = fc.record({
  id: fc.uuid(),
  label: fc.uuid(),
  text: fc.option(fc.string()),
  result: fc.constantFrom('copied', 'changed', 'left'),
  why: fc.uuid(),
})
test('R7-6a: whatever stays or changes is on the screen without opening anything', () => {
  fc.assert(
    fc.property(
      fc.array(fc.array(anyItem, { maxLength: 4 }), { minLength: 12, maxLength: 12 }),
      fc.array(fc.option(fc.uuid()), { minLength: 12, maxLength: 12 }),
      (found, failed) => {
        const base = leadFree()
        const preview = {
          ...base,
          parts: base.parts.map(({ part }, index) => ({
            part,
            failed: failed[index] ?? null,
            items: found[index]!.map((item) => ({
              ...{ ...item, bytes: item.text?.length ?? 9 },
              why: item.result === 'copied' ? null : item.why,
            })),
          })),
        } as HermesCopyPreview
        const { container } = renderInRoom(
          <MoveParts
            {...{ preview, choices: NO_CHOICES, changes: NO_CHANGES }}
            onTick={() => {}}
            onKeep={() => {}}
          />,
        )
        const seen = (words: string) =>
          [...container.querySelectorAll('*')].some(
            (one) =>
              open(one) &&
              [...one.childNodes].some(
                (node) => node.nodeType === 3 && node.textContent!.includes(words),
              ),
          )
        for (const part of preview.parts) {
          if (part.failed) expect(seen(part.failed)).toBe(true)
          for (const { label, why, result } of part.items)
            if (result !== 'copied') {
              expect(seen(label)).toBe(true)
              expect(seen(why!)).toBe(true)
            }
        }
        disposeRoomTest()
      },
    ),
    { numRuns: 25 },
  )
})

test('R7-6b: the digest sent is that of what was shown, in whatever order the answers come', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('score', 'codex', 'answer', 'answer-last'), { maxLength: 8 }),
      async (steps) => {
        const asked: { to: string; give: (response: Response) => Promise<void> }[] = []
        let made = 0
        /** Each reading is another one: its digest is in the words of a note. */
        const preview = (to: string) => {
          const digest = (++made).toString(16).padStart(64, '0')
          const one = to === 'codex' ? builder('codex') : leadFree()
          return Response.json({
            ...{ ...one, agentId: 'lead', digest },
            parts: one.parts.map((part) =>
              part.part === 'role'
                ? { ...part, items: [{ ...part.items[0]!, label: `Role ${digest}` }] }
                : part,
            ),
          })
        }
        const { by, sent } = openMove({
          [GET]: () => {
            const wait = later()
            // The path without its query says too little, so the open choice names it.
            asked.push({ to: field('Codex').checked ? 'codex' : 'score', give: wait.give })
            return wait.promise
          },
          [POST]: () => moved(),
        })
        const settle = async (index: number) => {
          const [one] = asked.splice(index, 1)
          if (one) await one.give(preview(one.to))
        }
        for (const step of steps) {
          if (step === 'answer') await settle(0)
          else if (step === 'answer-last') await settle(asked.length - 1)
          else fireEvent.click(field(step === 'codex' ? 'Codex' : 'Score'))
          await act(async () => {})
        }
        while (asked.length > 0) await settle(asked.length - 1)
        await act(async () => {})
        while (asked.length > 0) await settle(0)
        await next('What comes along')
        const shown = /Role ([0-9a-f]{64})/.exec(document.body.textContent!)![1]
        await next('First, in Hermes')
        await next('Move')
        const password = screen.queryByLabelText('Security password')
        if (password) fireEvent.change(password, { target: { value: 'secret' } })
        fireEvent.click(button(/^Move lead to/))
        await waitFor(() => expect(by('POST')).toHaveLength(1))
        expect(by('POST')[0]!.body).toMatchObject({ digest: shown })
        expect(sent.length).toBeGreaterThan(1)
        await screen.findByRole('button', { name: 'Done' })
        disposeRoomTest()
      },
    ),
    { numRuns: 20 },
  )
})
