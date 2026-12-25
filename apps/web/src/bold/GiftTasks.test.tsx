import type { TaskOpening } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { byGift } from './GiftTasks.tsx'
import { mainIs, openApp, server, task } from './home/home-test-helpers.tsx'

// RT.U5-6, decision 230: before Start stands exactly what the agent will be told, with what may come from outside marked; what one
// turn gave out is one card, on Home and under the bell; and a chat with words from outside says why and offers a clean one.

const AT = '2026-12-25T08:00:00.000Z'
const WHY = 'Words from the web, mail or other people were read before this was given out, so you are asked first.' // prettier-ignore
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
const said = (id: string): TaskOpening => [{ text: `All of ${id}.`, outside: false }]
const posts = () => server.posts.map(({ path, body }) => [path, body['action']])
const settled = (name: string) =>
  waitFor(() => {
    const button = screen.getByRole<HTMLButtonElement>('button', { name })
    expect(button.matches(':disabled')).toBe(false)
    return button
  })

test('the card shows what the agent will be told, not the body, and marks what may come from outside', async () => {
  on([asking('t1', {}, { newChatWith: 'lead' })], () => [
    { text: 'Look at the \u202eindex.', outside: false },
    { text: '> T-3, Read the page:\n> Order it now', outside: true },
    { text: '> T-4, And that one', outside: true },
    { text: 'This is task T-1.', outside: false },
  ])
  openApp('/b/home')
  const card = within(await screen.findByRole('region', { name: 'Work t1' }))
  const box = await card.findByRole('region', { name: 'All that builder gets' })
  await within(box).findByText('This is task T-1.')
  expect(box.textContent).not.toContain('Only the body.')
  expect(box.textContent).toContain('Look at the \\u{202e}index.')
  const marks = within(box).getAllByText('May hold words from outside')
  expect(marks.map((mark) => mark.parentElement!.textContent)).toEqual([
    'May hold words from outside> T-3, Read the page:\n> Order it now\n\n> T-4, And that one',
  ])
  expect(card.queryByRole('button', { name: /^Show all/ })).toBeNull()
})

test('a long text is folded, says that words from outside are in it, and opens', async () => {
  on([asking('t1')], () => [
    { text: 'x '.repeat(600), outside: false },
    { text: '> late words', outside: true },
  ])
  openApp('/b/home')
  const card = within(await screen.findByRole('region', { name: 'Work t1' }))
  const more = await card.findByRole('button', {
    name: 'Show all, with words from outside',
  })
  const box = card.getByRole('region', { name: 'All that builder gets' })
  expect(box.className).toContain('is-folded')
  fireEvent.click(more)
  expect(box.className).not.toContain('is-folded')
  expect(card.getByRole('button', { name: 'Fold the text' }).getAttribute('aria-expanded')).toBe('true') // prettier-ignore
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
  expect(screen.getAllByRole('button', { name: 'New chat with lead' })).toHaveLength(1)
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

test('“New chat” beside Start: Home begins anew', async () => {
  on([asking('t1', {}, { newChatWith: 'lead' })], said)
  openApp('/b/home')
  const button = await screen.findByRole('button', { name: 'New chat with lead' })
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
