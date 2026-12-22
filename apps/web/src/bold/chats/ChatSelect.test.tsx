import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import type { ChatEntry, ChatLists } from './chat-model.ts'
import { ChatSelect, chatOptionLabel } from './ChatSelect.tsx'

afterEach(cleanup)

function entry(over: Partial<ChatEntry> & Pick<ChatEntry, 'kind' | 'id' | 'name'>): ChatEntry {
  return {
    line: '',
    unread: 0,
    needsYou: false,
    activity: '',
    at: '',
    color: null,
    everyone: false,
    ...over,
  }
}

const lists: ChatLists = {
  groups: [
    entry({ kind: 'group', id: 'r1', name: 'Launch' }),
    entry({ kind: 'group', id: 'r2', name: 'Ops', unread: 3 }),
  ],
  directs: [entry({ kind: 'direct', id: 'a1', name: 'Builder', needsYou: true })],
}

test('labels: a room gets #, a direct chat @, and the state follows', () => {
  expect(chatOptionLabel(entry({ kind: 'group', id: 'r', name: 'Launch' }))).toBe('# Launch')
  expect(chatOptionLabel(entry({ kind: 'direct', id: 'a', name: 'Builder' }))).toBe('@ Builder')
  expect(chatOptionLabel(entry({ kind: 'group', id: 'r', name: 'Ops', unread: 3 }))).toBe(
    '# Ops · 3 unread',
  )
  // Needs you wins over unread: the one thing to act on is named.
  expect(
    chatOptionLabel(entry({ kind: 'direct', id: 'a', name: 'Builder', needsYou: true, unread: 2 })),
  ).toBe('@ Builder · needs you')
})

test('two groups, Rooms and Direct, and the empty group is left out', () => {
  const { container } = render(<ChatSelect lists={lists} selected="group:r1" onPick={() => {}} />)
  const groups = container.querySelectorAll('optgroup')
  expect([...groups].map((g) => g.label)).toEqual(['Rooms', 'Direct'])
  render(
    <ChatSelect lists={{ groups: [], directs: lists.directs }} selected={null} onPick={() => {}} />,
  )
  const direct = screen.getAllByRole('combobox', { name: 'Chat' })[1]!
  expect(direct.querySelectorAll('optgroup')).toHaveLength(1)
})

test('shows the open chat as selected', () => {
  render(<ChatSelect lists={lists} selected="group:r2" onPick={() => {}} />)
  expect((screen.getByRole('combobox', { name: 'Chat' }) as HTMLSelectElement).value).toBe(
    'group:r2',
  )
})

test('with no chat chosen, a disabled "Choose a chat" is selected', () => {
  render(<ChatSelect lists={lists} selected="group:gone" onPick={() => {}} />)
  const select = screen.getByRole('combobox', { name: 'Chat' })
  expect((select as HTMLSelectElement).value).toBe('none')
  expect(
    (within(select).getByRole('option', { name: 'Choose a chat' }) as HTMLOptionElement).disabled,
  ).toBe(true)
})

test('picking an option calls back with that exact entry', () => {
  const onPick = vi.fn()
  render(<ChatSelect lists={lists} selected="group:r1" onPick={onPick} />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Chat' }), {
    target: { value: 'direct:a1' },
  })
  expect(onPick).toHaveBeenCalledTimes(1)
  expect(onPick).toHaveBeenCalledWith(lists.directs[0])
})

test('property: every chat is an option exactly once, and each pick returns that chat', () => {
  const chatArb = fc.record({
    kind: fc.constantFrom('group' as const, 'direct' as const),
    name: fc.string({ minLength: 1, maxLength: 12 }),
    unread: fc.nat({ max: 5 }),
    needsYou: fc.boolean(),
  })
  fc.assert(
    fc.property(fc.array(chatArb, { maxLength: 6 }), (rows) => {
      cleanup()
      // Ids are unique by construction, so the value of each option names one chat.
      const built = rows.map((row, i) => entry({ ...row, id: `c${i}` }))
      const model: ChatLists = {
        groups: built.filter((e) => e.kind === 'group'),
        directs: built.filter((e) => e.kind === 'direct'),
      }
      const onPick = vi.fn()
      const { container } = render(<ChatSelect lists={model} selected={null} onPick={onPick} />)
      const options = [...container.querySelectorAll('option')].filter((o) => !o.disabled)
      expect(options.map((o) => o.value)).toEqual(
        [...model.groups, ...model.directs].map((e) => `${e.kind}:${e.id}`),
      )
      for (const option of options) {
        fireEvent.change(container.querySelector('select') as HTMLSelectElement, {
          target: { value: option.value },
        })
      }
      expect(onPick.mock.calls.map((call) => call[0])).toEqual([...model.groups, ...model.directs])
      cleanup()
    }),
    { numRuns: 25 },
  )
})

/** jsdom has no showPicker: stand one in, as the browsers that walk a closed select have it. */
function withPicker(showPicker: (() => void) | undefined) {
  render(<ChatSelect lists={lists} selected="group:r1" onPick={() => {}} />)
  const select = screen.getByRole('combobox', { name: 'Chat' })
  Object.defineProperty(select, 'showPicker', { value: showPicker, configurable: true })
  return select
}

test('property: a key that would walk the closed picker opens the list instead, and no other key does', () => {
  const walking = fc.oneof(
    fc.constantFrom(
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'PageUp',
      'PageDown',
    ),
    fc.string({ minLength: 1, maxLength: 1 }).filter((key) => key !== ' '),
  )
  const other = fc.constantFrom('Tab', 'Enter', ' ', 'Escape', 'Shift', 'F5')
  fc.assert(
    fc.property(
      fc.oneof(
        walking.map((k) => [k, true] as const),
        other.map((k) => [k, false] as const),
      ),
      ([key, walks]) => {
        cleanup()
        const showPicker = vi.fn()
        const select = withPicker(showPicker)
        // fireEvent returns false when the default was prevented.
        expect(fireEvent.keyDown(select, { key })).toBe(!walks)
        expect(showPicker).toHaveBeenCalledTimes(walks ? 1 : 0)
      },
    ),
    { numRuns: 40 },
  )
})

test('shortcuts, keys inside the open list and browsers without showPicker are left alone', () => {
  const showPicker = vi.fn()
  const select = withPicker(showPicker)
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey'])
    expect(fireEvent.keyDown(select, { key: 'ArrowDown', [modifier]: true })).toBe(true)
  expect(fireEvent.keyDown(select.querySelector('option')!, { key: 'ArrowDown' })).toBe(true)
  expect(showPicker).not.toHaveBeenCalled()
  cleanup()
  expect(fireEvent.keyDown(withPicker(undefined), { key: 'ArrowDown' })).toBe(true)
})
