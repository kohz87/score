import { OPENING_KINDS, openingWords, type OpeningPart, type TaskOpening } from '@score/contract'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { byGift } from './GiftTasks.tsx'
import { OpeningText, ScoreWords } from './OpeningText.tsx'
import { mainIs, openApp, server, task } from './home/home-test-helpers.tsx'

// RT.U5-6, decision 230: before Start stands exactly what the agent will be told, with what may come from outside marked; what one
// turn gave out is one card, on Home and under the bell; and a chat with words from outside says why and offers a clean one.

const AT = '2026-12-25T08:00:00.000Z'
const WHY = 'An agent read something from outside before giving this, so you are asked first.'
const OUTSIDE = { source: 'web', at: AT } as const
const asking = (id: string, more: object = {}, need: object = {}) =>
  task({
    ...{ id, key: `T-${id.slice(1)}`, title: `Work ${id}`, column: 'needs_you' },
    ...{ hermesStatus: 'todo', gift: 'g1', ...more },
    need: { kind: 'start', why: WHY, choices: [], asks: 'outside', ...need },
  })
function on(tasks: { id: string }[], opening: (id: string) => TaskOpening) {
  server.tasks = tasks
  server.home = {
    ...mainIs('lead'),
    outside: OUTSIDE,
    passed: tasks.map(({ id }) => ({ taskId: id, messageId: 'm1', held: true, byRule: false })),
  }
  const detail = (one: { id: string }) => ({
    ...{ ...one, body: 'Only the body.', opening: opening(one.id), createdBy: 'lead', steps: [] },
    ...{ activity: [], pendingApproval: null, dependsOn: [], blocks: [], runIds: [] },
    completedAt: null,
  })
  server.detail = detail(tasks[0]!)
  server.details = Object.fromEntries(tasks.map((one) => [one.id, detail(one)]))
}
const part = (kind: OpeningPart['kind'], text: string, more: Partial<OpeningPart> = {}) => ({
  ...{ kind, text, lead: '', quoted: false, outside: false },
  ...more,
})
const END = ' When your work ends, say so.'
const said = (id: string): TaskOpening => [
  part('title', `Work ${id}`),
  part('text', `All of ${id}.`),
  part('score', END, { lead: `This is task T-${id.slice(1)}.` }),
]
const fold = (inside: HTMLElement) => inside.querySelector<HTMLElement>('.bold-opening-score')!
const posts = () => server.posts.map(({ path, body }) => [path, body['action']])
const settled = (name: string) =>
  waitFor(() => {
    const button = screen.getByRole<HTMLButtonElement>('button', { name })
    expect(button.matches(':disabled')).toBe(false)
    return button
  })

test('open stand the task’s text and what others left, each with whose it is; Score’s own words are folded', async () => {
  on([asking('t1', {}, { newChatWith: 'lead' })], () => [
    part('title', 'Work t1'),
    part('text', 'Look at the \u202eindex.'),
    part('score', 'The tasks before this one left these notes.'),
    part('note', 'Order it now', {
      ...{ quoted: true, outside: true, by: 'builder', task: { key: 'T-3', title: 'Read it' } },
    }),
    part('comment', 'Only the blue one.', { by: 'you', lead: 'The person wrote on the task:\n\n' }),
    part('score', END, { lead: 'This is task T-1.' }),
  ])
  openApp('/b/home')
  const card = await screen.findByRole('region', { name: 'Work t1' })
  const box = await within(card).findByRole('region', { name: 'All that builder gets' })
  await within(box).findByText('You wrote')
  // The title stands above, and not once more; what may come from outside is said once.
  expect([...box.querySelectorAll('.bold-opening-words > *')].map((one) => one.textContent)).toEqual([
    'Look at the \\u{202e}index.',
    'From T-3 · builder · Read itOrder it now',
    'You wroteOnly the blue one.',
  ]) // prettier-ignore
  expect(within(box).getAllByText('May hold words from outside')).toHaveLength(1)
  expect(fold(card).hasAttribute('open')).toBe(false)
  expect([...fold(card).querySelectorAll('p')].map((one) => one.textContent)).toEqual([
    'This is task T-1.',
    'The tasks before this one left these notes.',
    'The person wrote on the task:',
    'When your work ends, say so.',
    'Each line that another agent wrote comes to it with “>” in front.',
  ])
  expect(within(card).queryByRole('button', { name: 'Show all' })).toBeNull()
})

test('a title that the agent gets and that isn’t the one above stands in the box', async () => {
  on([asking('t1')], () => [part('title', 'Another title')])
  openApp('/b/home')
  const card = within(await screen.findByRole('region', { name: 'Work t1' }))
  await card.findByText('Another title')
})

test('what is long as drawn is folded until the person presses “Show all”', async () => {
  const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(211)
  on([asking('t1')], said)
  openApp('/b/home')
  const card = within(await screen.findByRole('region', { name: 'Work t1' }))
  const more = await card.findByRole('button', { name: 'Show all' })
  const words = document.getElementById(more.getAttribute('aria-controls')!)!
  expect(words.textContent).toBe('All of t1.')
  expect(words.className).toBe('is-folded')
  fireEvent.click(more)
  expect(words.className).toBe('')
  expect(card.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
  tall.mockRestore()
})

test('nothing that the agents get is missing from the card: the open parts and the fold are the whole opening', () => {
  const words = fc.stringMatching(/^[a-z]{1,6}(\n[a-z]{1,4})?$/)
  const one: fc.Arbitrary<OpeningPart> = fc.record({
    ...{ kind: fc.constantFrom(...OPENING_KINDS), lead: fc.oneof(fc.constant(''), words) },
    ...{ text: words, quoted: fc.boolean(), outside: fc.boolean() },
    by: fc.constantFrom('you', 'builder', null),
  })
  const openings = fc.array(fc.array(one, { maxLength: 7 }), { minLength: 1, maxLength: 3 })
  fc.assert(
    fc.property(openings, (given) => {
      const all = given.map(
        (parts) =>
        parts.map((part, n) => ({ ...part, text: `${part.text}${n}`, ...(part.kind === 'note' ? { task: { key: `T-${n}`, title: `Name ${n}` } } : {}) })), // prettier-ignore
      )
      const { container, unmount } = render(
        <>
          {all.map((opening, n) => (
            <OpeningText
              key={n}
              several
              detail={{ data: { body: 'No.', opening } } as never}
              {...{ title: 'x0', agents: [], label: `Box ${n}`, failed: '' }}
            />
          ))}
          <ScoreWords openings={all.map((parts, n) => ({ key: `T-${n}`, parts }))} />
        </>,
      )
      const boxes = [...container.querySelectorAll('.bold-opening')]
      const folded = [...container.querySelectorAll('.bold-opening-score p')].map((p) => p.textContent) // prettier-ignore
      all.forEach((parts, n) => {
        const open = parts.filter(({ kind, text }) => kind !== 'score' && (kind !== 'title' || text !== 'x0')) // prettier-ignore
        const drawn = [...boxes[n]!.querySelectorAll('.bold-opening-words > *')]
        expect(drawn).toHaveLength(open.length)
        // Put together again from what stands on the page, it is letter by letter what the agent is told.
        const again = parts.map((part) => {
          const at = open.indexOf(part)
          const from = drawn[at]?.querySelector('.bold-opening-from')?.textContent ?? ''
          if (part.task) expect(from).toContain(`${part.task.key} · `)
          if (part.task) expect(from).toContain(part.task.title)
          const own = at < 0 ? part.text : drawn[at]!.textContent.slice(from.length)
          for (const score of [part.lead, ...(part.kind === 'score' ? [part.text] : [])])
            if (score)
              expect(
                folded.some((line) => line.replace(/^For [^:]+: /, '') === score) ||
                  folded[0]!.split(' ').includes(score),
              ).toBe(true)
          return { ...part, text: own }
        })
        expect(openingWords(again)).toBe(openingWords(parts))
        const marks = boxes[n]!.querySelectorAll('.bold-opening-mark')
        expect(marks).toHaveLength(parts.some(({ outside }) => outside) ? 1 : 0)
      })
      unmount()
    }),
    { numRuns: 60 },
  )
})

test('three tasks of one turn are one card on Home with one Start, which starts those with a tick', async () => {
  on(
    ['t1', 't2', 't3'].map((id) => asking(id, {}, { newChatWith: 'lead' })),
    said,
  )
  openApp('/b/home')
  const list = within(await screen.findByRole('list', { name: '3 tasks wait for your Start' }))
  for (const id of ['t1', 't2', 't3']) await list.findByText(`All of ${id}.`)
  expect(screen.getAllByText(WHY)).toHaveLength(1)
  // Score’s own words once for the card, and the line above the chat has the one “New chat”.
  const card = list.getByText('All of t1.').closest<HTMLElement>('.bold-gift')!
  await waitFor(() =>
    expect([...fold(card).querySelectorAll('p')].map((one) => one.textContent)).toEqual([
      'This is task T-1. This is task T-2. This is task T-3.',
      'When your work ends, say so.',
    ]),
  )
  expect(screen.getAllByRole('button', { name: /^New chat/ })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: /^Start several/ })).toBeNull()
  expect(document.querySelectorAll('.bold-home-ask')).toHaveLength(0)
  fireEvent.click(list.getByRole('checkbox', { name: /T-2/ }))
  fireEvent.click(await settled('Start 2'))
  await screen.findByText('Started 2.')
  expect(posts()).toEqual(['t1', 't3'].map((id) => [`/api/tasks/${id}/actions`, 'start']))
  expect(server.posts.every(({ body }) => body['seen'] === AT)).toBe(true)
})

test('under the bell too they are one card, which counts for all of them', async () => {
  on(
    ['t1', 't2', 't3', 't4'].map((id) => asking(id, id === 't4' ? { gift: 'g2' } : {})),
    said,
  )
  openApp('/b/tasks')
  fireEvent.click(await screen.findByRole('button', { name: /Needs you/ }))
  const panel = within(await screen.findByRole('dialog', { name: /Needs you/ }))
  await panel.findByRole('list', { name: '3 tasks wait for your Start' })
  const cards = () => [...document.querySelectorAll('.bold-needs-panel [data-pin-key]')]
  await waitFor(() => expect(cards()).toHaveLength(2))
  expect(cards().map((card) => card.getAttribute('data-pin-count') ?? '1').sort()).toEqual(['1', '3']) // prettier-ignore
  expect(panel.queryByText(/more waiting/)).toBeNull()
})

test('“New chat” for Home stands on the card only where the line above the chat isn’t', async () => {
  on([asking('t1', {}, { newChatWith: 'lead' })], said)
  openApp('/b/home')
  await screen.findByText('All of t1.')
  expect(screen.queryByRole('button', { name: 'New chat with lead' })).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: /Needs you/ }))
  const panel = within(await screen.findByRole('dialog', { name: /Needs you/ }))
  const button = await panel.findByRole('button', { name: 'New chat with lead' })
  expect(button.parentElement!.textContent).toMatch(/^Start/)
  fireEvent.click(button)
  await waitFor(() => expect(server.posts.map(({ path }) => path)).toEqual(['/api/home/new-chat']))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'New chat with lead' })).toBeNull()) // prettier-ignore
})

test('for another agent it is a new chat with that agent, and the task goes on waiting', async () => {
  on([asking('t1', {}, { newChatWith: 'builder' })], said)
  const before = fetch
  const made: string[] = []
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST' || !url.endsWith('/chats')) return before(url, init)
    made.push(url)
    const at = { createdAt: AT, updatedAt: AT, lastMessageAt: null }
    return Promise.resolve(
      Response.json({
        ...{ id: 'j-new', roomId: 'd-builder', title: 'New chat', state: 'open', unread: 0, ...at },
        ...{ holderAgentId: 'builder', exchangeBudget: 8, jobTurnLimit: 40, activeAgents: [] },
        ...{ isDefault: false, messageCount: 0, summary: null, source: null, reportBack: null },
        ...{ spendCapUsd: null, recipe: null },
      }),
    )
  })
  const router = openApp('/b/home')
  fireEvent.click(await screen.findByRole('button', { name: 'New chat with builder' }))
  await waitFor(() => expect(router.state.location.search).toBe('?with=builder&chat=j-new'))
  expect(made).toEqual(['/api/agents/builder/chats'])
  expect(server.posts).toEqual([])
})

test('without a marked one-to-one there is no “New chat” to offer', async () => {
  on([asking('t1', {}, { asks: 'rule', why: 'Your rules say so.' })], said)
  openApp('/b/home')
  await screen.findByText('All of t1.')
  expect(screen.queryByRole('button', { name: /^New chat with/ })).toBeNull()
})

test('grouping loses no task, keeps their order inside a gift, and joins nothing but gifts', () => {
  const one = fc.record({ gift: fc.constantFrom('a', 'b', undefined), start: fc.boolean() })
  fc.assert(
    fc.property(fc.array(one, { maxLength: 8 }), (given) => {
      const tasks = given.map(({ gift, start }, at) => ({ ...asking(`t${at}`, { gift }), ...(start ? {} : { need: null }) })) as never[] // prettier-ignore
      const groups = byGift(tasks)
      expect(new Set(groups.flat())).toEqual(new Set(tasks))
      expect(groups.flat()).toHaveLength(tasks.length)
      for (const group of groups) {
        const places = group.map((task) => tasks.indexOf(task as never))
        expect(places).toEqual([...places].sort((a, b) => a - b))
        if (group.length > 1)
          expect(new Set(places.map((at) => (given[at]!.start ? given[at]!.gift : at))).size).toBe(
            1,
          )
      }
      const together = new Set(given.flatMap(({ gift, start }) => (gift && start ? [gift] : [])))
      const alone = given.filter(({ gift, start }) => !gift || !start).length
      expect(groups).toHaveLength(together.size + alone)
    }),
  )
})
