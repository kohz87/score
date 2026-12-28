import type { Approval } from '@score/contract'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { refusal, serve } from '../../bold/providers/providers-test-utils.tsx'
import { sendAnswer, useAnswers } from './approval-answers.ts'
import type { ListPress } from './approval-list-model.ts'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'

// "Always for this agent…" on a card (decision 245): with the password, at a computer, and only where the server offers it.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const asked: Approval = {
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'lead', cwd: null, choices: ['once', 'deny'] },
  ...{ title: 'Run a command', command: 'npm run check', description: 'It asks' },
  ...{ createdAt: '2026-12-25T08:00:00.000Z', expiresAt: '2026-12-25T09:00:00.000Z' },
  ...{ decision: null, delivery: 'none', blocking: null, refs: [], grant: null },
  sandbox: { kind: 'local', network: true, folder: '/srv/example/shop' },
}
const forAgent = { command: 'npm run check', folder: '/srv/example/shop', known: true }
function show(approval: Approval) {
  const decide = vi.fn<(choice: string, answer?: ListPress) => void>()
  render(
    <ScoreApprovalParts {...{ approval, agentName: 'lead', busy: false, error: null, decide }} />,
  )
  return decide
}
const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name })

test('it opens in place, says exactly what it allows, and needs the password', () => {
  const decide = show({ ...asked, forAgent })
  fireEvent.click(button('Always for this agent…')!)
  expect(button('Approve')).toBeNull()
  const form = screen.getByRole('form', { name: 'Always for this agent' })
  expect(form.textContent).toContain('Exactly this, in /srv/example/shop and in')
  expect(form.textContent).toContain('The agent can change the code it runs')
  fireEvent.submit(form)
  expect(button('Add and approve')!.disabled).toBe(true)
  expect(decide).not.toHaveBeenCalled()
  fireEvent.click(button('Back')!)
  expect(button('Approve')).not.toBeNull()
  fireEvent.click(button('Always for this agent…')!)
  fireEvent.change(screen.getByLabelText('Security password'), { target: { value: 'made up' } })
  fireEvent.click(button('Add and approve')!)
  expect(decide.mock.calls).toEqual([['once', { forAgent: true, password: 'made up' }]])
})

test('it isn’t there without the server’s word, nor on a phone', () => {
  show(asked)
  expect(button('Always for this agent…')).toBeNull()
  cleanup()
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile' })
  show({ ...asked, forAgent })
  expect(button('Always for this agent…')).toBeNull()
  expect(document.body.textContent).toContain('“Always” can be added on a computer.')
  expect(button('Approve')).not.toBeNull()
})

test('the keyboard goes into the field as it opens, and back to the button', () => {
  show({ ...asked, forAgent: { ...forAgent, known: false } })
  fireEvent.click(button('Always for this agent…')!)
  expect(document.activeElement).toBe(screen.getByLabelText('Security password'))
  const { textContent } = screen.getByRole('form')
  expect(textContent).toContain('Score doesn’t know this program')
  expect(textContent).toContain('in Score’s own copies of it')
  fireEvent.click(button('Back')!)
  expect(document.activeElement).toBe(button('Always for this agent…'))
})

test('a wrong password says so, and the form stays open with an empty field', async () => {
  const { by } = serve({ 'POST approvals/a1/decision': () => refusal('wrong_password', 403) })
  const approval = { ...asked, forAgent }
  function Card() {
    const client = useQueryClient()
    const answer = useAnswers().get('a1')
    // As in a chat: the card leaves while its answer is on its way.
    if (answer?.state === 'sending') return null
    return (
      <ScoreApprovalParts
        {...{ approval, agentName: 'lead', busy: false }}
        error={answer?.state === 'failed' ? answer.reason : null}
        decide={(choice, list) => sendAnswer(client, 'a1', approval, choice, list)}
      />
    )
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Card />
    </QueryClientProvider>,
  )
  fireEvent.click(button('Always for this agent…')!)
  const field = () => screen.getByLabelText<HTMLInputElement>('Security password')
  fireEvent.change(field(), { target: { value: 'made up' } })
  fireEvent.click(button('Add and approve')!)
  const said = (await screen.findByRole('alert')).textContent
  expect(said).toMatch(/password/i)
  expect(said).not.toContain('Pair')
  expect(by('POST')).toHaveLength(1)
  await waitFor(() => expect(document.activeElement).toBe(field()))
  expect(field().value).toBe('')
  expect(button('Add and approve')!.disabled).toBe(true)
})
