import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import {
  chooseCodex,
  codexAgent,
  codexInfo,
  moreOptions,
  openAdd,
  opened,
  type,
  where,
} from './add-agent-test-helpers.tsx'
import { button, field, refusal } from './providers/providers-test-utils.tsx'

// Add an agent (RT.CX-2) with Codex: its state in one line, what it can read, and what it may change.

const SIGN_IN = 'GET coding-agents/runtimes/codex/sign-in'
const RUNTIMES = 'GET coding-agents/runtimes'
const accept = () =>
  screen.getByRole<HTMLInputElement>('checkbox', { name: /Codex can read any file my account can/ })
const made = (cli = {}) => ({
  'POST coding-agents': (body: unknown) =>
    Response.json(codexAgent((body as { id: string }).id, cli), { status: 201 }),
})

test('Codex takes a name and one tick; nothing it doesn’t need is sent', async () => {
  const { by, router } = openAdd(made())
  await chooseCodex()
  type('Name', 'rev')
  expect(button('Add agent').disabled).toBe(true)
  // The tick stands directly above the button, where no look can hide it.
  const consent = accept().closest('label')!
  expect(consent.hasAttribute('data-protected')).toBe(true)
  expect(consent.nextElementSibling).toBe(button('Add agent').closest('footer'))
  fireEvent.click(accept())
  fireEvent.click(button('Add agent'))
  await opened(router, 'rev')
  expect(by('POST')[0]!.body).toEqual({
    ...{ id: 'rev', name: 'rev', runtime: 'codex', permission: 'workspace-write' },
    style: { color: '#6b8cff', shape: expect.any(String) },
    acknowledgeReads: true,
  })
})

test('what was chosen is sent: what it does, model, folder, level and look', async () => {
  const { by, router } = openAdd(made())
  await chooseCodex()
  type('Name', 'rev')
  type('What it does', ' Reviewer ')
  moreOptions()
  await screen.findByRole('option', { name: 'Codex’s own choice', selected: true })
  type('Model', 'fast')
  type('Folder', ' /home/you/code ')
  type('What it may change', 'read-only')
  fireEvent.click(screen.getByRole('radio', { name: 'ball' }))
  fireEvent.click(accept())
  fireEvent.click(button('Add agent'))
  await opened(router, 'rev')
  expect(by('POST')[0]!.body).toMatchObject({
    ...{ role: 'Reviewer', model: 'fast', workspace: '/home/you/code', permission: 'read-only' },
    acknowledgeReads: true,
  })
})

test('full access opens the options and takes the security password, which goes with its field', async () => {
  const answers = [
    () => refusal('wrong_password', 403, undefined, 'That isn’t the security password.'),
    () => Response.json(codexAgent('rev'), { status: 201 }),
  ]
  const { by, router } = openAdd({ 'POST coding-agents': () => answers.shift()!() })
  await chooseCodex()
  type('Name', 'rev')
  moreOptions()
  type('What it may change', 'full')
  expect(screen.getByRole('alert').textContent).toMatch(/turns Codex’s own sandbox off/)
  // No look can hide Codex's state, the level or the password.
  for (const [surface, kind] of [
    ['coding-add-context', 'block'],
    ['team-coding-permission', 'flex'],
    ['security-password', 'any'],
  ] as const)
    expect(document.querySelector(`.${surface}`)?.getAttribute('data-protected')).toBe(kind)
  fireEvent.click(accept())
  expect(button('Add agent').disabled).toBe(true)
  type('Security password', 'wrong one')
  expect(document.body.innerHTML).not.toContain('wrong one')
  // Looking at another engine forgets it.
  type('Engine', 'score')
  await chooseCodex()
  expect(field('Security password').value).toBe('')
  expect(button('Add agent').disabled).toBe(true)
  type('Security password', 'wrong one')
  fireEvent.click(button('Add agent'))
  expect(await screen.findByText('That isn’t the security password.')).toBeDefined()
  expect(field('Security password').value).toBe('')
  type('Security password', 'right one')
  fireEvent.click(button('Add agent'))
  await opened(router, 'rev')
  expect(by('POST').map(({ body }) => (body as { password: string }).password)).toEqual([
    ...['wrong one', 'right one'],
  ])
})

test('a level Score hasn’t verified can’t be chosen, and one already chosen opens the options', async () => {
  openAdd({
    [RUNTIMES]: () =>
      Response.json({ items: [codexInfo({ unverifiedPermissions: ['workspace-write'] })] }),
  })
  await chooseCodex()
  type('Name', 'rev')
  fireEvent.click(accept())
  const level = await screen.findByRole<HTMLOptionElement>('option', { name: /not verified/ })
  expect(level.disabled).toBe(true)
  expect(screen.getByRole('alert').textContent).toMatch(/hasn’t verified this level/)
  expect(button('Add agent').disabled).toBe(true)
  type('What it may change', 'read-only')
  expect(button('Add agent').disabled).toBe(false)
})

test('Codex that isn’t signed in offers the sign-in in place; one that isn’t there can be looked for again', async () => {
  const { sent } = openAdd({ [SIGN_IN]: () => Response.json({ status: 'signed_out', run: null }) })
  type('Engine', 'codex')
  expect(await screen.findByText('Not signed in')).toBeDefined()
  expect(await screen.findByRole('button', { name: 'Sign in with ChatGPT' })).toBeDefined()
  // Nothing about Codex is asked before it is chosen.
  expect(sent.findIndex(({ path }) => path.startsWith('coding-agents'))).toBeGreaterThan(0)
  cleanup()

  let items = [codexInfo({ state: 'not_installed', version: null, message: 'Install it first.' })]
  openAdd({ [RUNTIMES]: () => Response.json({ items }) })
  type('Engine', 'codex')
  expect(await screen.findByText('Not installed')).toBeDefined()
  expect(screen.getByText('Install it first.')).toBeDefined()
  type('Name', 'rev')
  fireEvent.click(accept())
  expect(button('Add agent').disabled).toBe(true)
  items = [codexInfo()]
  fireEvent.click(button('Check again'))
  expect(await screen.findByText('Ready · uses your ChatGPT plan')).toBeDefined()
  expect(button('Add agent').disabled).toBe(false)
})

test('a newer version is no warning; what the check found in it is said', async () => {
  const newer = { state: 'untested_version' as const, version: '0.170.0' }
  let agents: unknown[] = []
  const answers = {
    [RUNTIMES]: () => Response.json({ items: [codexInfo(newer)] }),
    'GET coding-agents': () => Response.json({ items: agents }),
  }
  openAdd(answers)
  await chooseCodex()
  expect(screen.getByRole('dialog').textContent).not.toMatch(/tested|0\.170/)
  cleanup()
  agents = [codexAgent('old', { ...newer, problem: 'Codex 0.170.0 dropped --sandbox.' })]
  openAdd(answers)
  type('Engine', 'codex')
  expect(await screen.findByText('Codex 0.170.0 dropped --sandbox.')).toBeDefined()
  expect(screen.queryByText('Ready · uses your ChatGPT plan')).toBeNull()
})

test('a new agent that can’t work yet says why before its page opens; a taken name stands at the name', async () => {
  const answers = [
    () => refusal('conflict'),
    () => Response.json(codexAgent('rev', { problem: 'It dropped --sandbox.' }), { status: 201 }),
  ]
  const { router } = openAdd({ 'POST coding-agents': () => answers.shift()!() })
  await chooseCodex()
  type('Name', 'old')
  fireEvent.click(accept())
  fireEvent.click(button('Add agent'))
  expect(await screen.findByText('This name is taken. Choose another.')).toBeDefined()
  expect(field('Name').getAttribute('aria-invalid')).toBe('true')
  type('Name', 'rev')
  fireEvent.click(button('Add agent'))
  expect(await screen.findByText('It can’t work yet. It dropped --sandbox.')).toBeDefined()
  expect(where(router).pathname).toBe('/b/agents')
  fireEvent.click(screen.getByRole('link', { name: 'Open rev' }))
  await waitFor(() => expect(where(router).pathname).toBe('/b/agents/rev'))
})
