import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import {
  codexAgent,
  codexInfo,
  moreOptions,
  openAdd,
  opened,
  type,
} from './add-agent-test-helpers.tsx'
import { button, field } from './providers/providers-test-utils.tsx'

// Add an agent with Claude Code (RT.CC-1): in the list while it is installed and nobody turned it off (RT.CC-5).

const info = codexInfo({ runtime: 'claude-code', label: 'Claude Code', version: '2.1.300' })
const served = (on: boolean, signedIn = 'signed_in') => ({
  'GET coding-agents/runtimes': () =>
    Response.json({ items: on ? [codexInfo(), info] : [codexInfo()] }),
  'GET coding-agents/switches': () =>
    Response.json({
      items: [
        {
          ...{ runtime: 'claude-code', label: 'Claude Code', on, atOnce: 1 },
          program: on ? { state: 'ready', version: '2.1.300', message: null, signedIn } : null,
        },
      ],
    }),
  'GET coding-agents/runtimes/claude-code/models': () =>
    Response.json({ models: [{ id: 'sonnet', name: 'Sonnet' }], source: 'aliases' }),
  'POST coding-agents': (body: unknown) =>
    Response.json(
      { ...codexAgent((body as { id: string }).id), runtime: 'claude-code', quotaFloorPercent: 20 },
      { status: 201 },
    ),
})
const engines = () =>
  [...(field('Engine') as unknown as HTMLSelectElement).options].map((one) => one.textContent)

test('turned off: it isn’t in the list, and nothing asks for it', async () => {
  const { sent } = openAdd(served(false))
  await waitFor(() => expect(sent.some(({ path }) => path === 'coding-agents/runtimes')).toBe(true))
  expect(engines()).toEqual(['Score runtime', 'Codex'])
  expect(sent.some(({ path }) => path.includes('claude-code'))).toBe(false)
})

test('not installed: it is no engine to pick, and no program is asked for its sign-in (RT.CC-5)', async () => {
  const gone = { ...info, state: 'not_installed', version: null, message: 'Not there.' }
  const { sent } = openAdd({
    ...served(true),
    'GET coding-agents/runtimes': () => Response.json({ items: [codexInfo(), gone] }),
  })
  await waitFor(() => expect(sent.some(({ path }) => path === 'coding-agents/runtimes')).toBe(true))
  await Promise.resolve()
  expect(engines()).toEqual(['Score runtime', 'Codex'])
  expect(sent.some(({ path }) => path === 'coding-agents/switches')).toBe(false)
})

test('gone since it was chosen: it stays chosen and says so, and nothing can be added (RT.CC-5)', async () => {
  let there = true
  openAdd({
    ...served(true, 'signed_out'),
    'GET coding-agents/runtimes': () =>
      Response.json({
        items: [
          codexInfo(),
          there ? info : { ...info, state: 'not_installed', version: null, message: 'Not there.' },
        ],
      }),
  })
  await screen.findByRole('option', { name: 'Claude Code' })
  type('Engine', 'claude-code')
  type('Name', 'rev')
  await screen.findByText('Not signed in')
  there = false
  fireEvent.click(button('Check again'))
  expect(await screen.findByText('You get it at claude.com/claude-code.')).toBeDefined()
  expect(screen.getByText('Not there.')).toBeDefined()
  expect(engines()).toEqual(['Score runtime', 'Codex', 'Claude Code'])
  fireEvent.click(screen.getByRole('checkbox', { name: /Claude Code can read any file/ }))
  expect(button('Add agent').disabled).toBe(true)
})

test('on: it is added like Codex, with its own words and the tick about reading files', async () => {
  const { by, router } = openAdd(served(true))
  await screen.findByRole('option', { name: 'Claude Code' })
  expect(engines()).toEqual(['Score runtime', 'Codex', 'Claude Code'])
  type('Engine', 'claude-code')
  expect(await screen.findByText('Ready · uses your Claude plan')).toBeDefined()
  type('Name', 'rev')
  moreOptions()
  await screen.findByRole('option', { name: 'Claude Code’s own choice', selected: true })
  type('Model', 'sonnet')
  expect(button('Add agent').disabled).toBe(true)
  const tick = screen.getByRole('checkbox', {
    name: /Claude Code can read any file my account can/,
  })
  fireEvent.click(tick)
  // Another engine is another tick.
  type('Engine', 'codex')
  expect(
    screen.getByRole<HTMLInputElement>('checkbox', { name: /Codex can read any file/ }).checked,
  ).toBe(false)
  type('Engine', 'claude-code')
  fireEvent.click(button('Add agent'))
  await opened(router, 'rev')
  expect(by('POST')[0]!.body).toMatchObject({
    ...{ id: 'rev', runtime: 'claude-code', permission: 'workspace-write', model: 'sonnet' },
    acknowledgeReads: true,
  })
})

test('not signed in: how to do it, and no button that would', async () => {
  openAdd(served(true, 'signed_out'))
  await screen.findByRole('option', { name: 'Claude Code' })
  type('Engine', 'claude-code')
  expect(await screen.findByText('Sign in by running claude in a terminal.')).toBeDefined()
  expect(screen.getByText('Not signed in')).toBeDefined()
  expect(button('Check again').disabled).toBe(false)
  expect(screen.queryByRole('button', { name: /^Sign in/ })).toBeNull()
})

// RT.CC-2
test('Antigravity: listed by itself while the other is off; nobody knows if it is signed in, and a level says what it can’t do', async () => {
  const agy = codexInfo({ runtime: 'antigravity', label: 'Antigravity', version: '1.4.0' })
  const { by, router } = openAdd({
    ...served(false),
    'GET coding-agents/runtimes': () => Response.json({ items: [codexInfo(), agy] }),
    'GET coding-agents/switches': () =>
      Response.json({
        items: [
          { runtime: 'claude-code', label: 'Claude Code', on: false, atOnce: 1, program: null },
          {
            ...{ runtime: 'antigravity', label: 'Antigravity', on: true, atOnce: 1 },
            program: { state: 'ready', version: '1.4.0', message: null, signedIn: 'unknown' },
          },
        ],
      }),
    'GET coding-agents/runtimes/antigravity/models': () =>
      Response.json({ models: [], source: 'none' }),
  })
  await screen.findByRole('option', { name: 'Antigravity' })
  expect(engines()).toEqual(['Score runtime', 'Codex', 'Antigravity'])
  type('Engine', 'antigravity')
  expect(await screen.findByText('Sign in by running agy in a terminal.')).toBeDefined()
  expect(screen.getByText('Couldn’t check')).toBeDefined()
  expect(screen.queryByRole('button', { name: /^Sign in/ })).toBeNull()
  type('Name', 'gem')
  moreOptions()
  // RT.CC-4: only the levels that Score's lock has, in its words.
  const levels = screen.getByLabelText<HTMLSelectElement>('What it may change')
  expect([...levels.options].map((option) => option.value)).toEqual([
    'read-only',
    'workspace-write',
  ])
  expect(screen.getByText('Changes files in its folder. Runs no commands.')).toBeDefined()
  type('What it may change', 'read-only')
  expect(screen.getByText('Reads its folder. Can’t change anything.')).toBeDefined()
  // The tick is asked for at every level.
  expect(button('Add agent').disabled).toBe(true)
  fireEvent.click(
    screen.getByRole('checkbox', { name: /Antigravity can use the network and its own Google/ }),
  )
  fireEvent.click(button('Add agent'))
  await opened(router, 'gem')
  expect(by('POST')[0]!.body).toMatchObject({
    ...{ id: 'gem', runtime: 'antigravity', permission: 'read-only', acknowledgeReads: true },
  })
})
