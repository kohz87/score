import { screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { open, shellState } from '../BoldShell-helpers.tsx'
import { needsName, needsBadge } from './needs-badge.ts'

test('the phone Needs you badge waits for the team room and counts the approval', async () => {
  shellState.phone = true
  shellState.approvalFixture = true
  open('/b?job=job-notes', [
    { id: 'job-default', title: 'Team room', state: 'working', isDefault: true },
    { id: 'job-notes', title: 'Release notes', state: 'waiting_on_you', isDefault: false },
  ])
  const nav = screen.getByRole('navigation', { name: 'Main' })
  const room = within(nav).getByRole('button', { name: /^Needs you/ })
  // The cached team-room read is already successful in this harness; one approval waits.
  await waitFor(() => expect(room.getAttribute('aria-label')).toBe('Needs you, 1 waiting'))
  const badge = room.querySelector('.bold-tab-count')
  expect(badge?.textContent).toBe('1')
  expect(badge?.getAttribute('data-protected')).toBe('inline-flex')
})

// 3.19.1 review: below 1100px the team rings hide, so the rail carries the needs-you count (CSS shows it).
test('the desktop Needs you button carries the count, protected, for windows too narrow for the rings', async () => {
  shellState.approvalFixture = true
  open('/b?job=job-notes', [
    { id: 'job-default', title: 'Team room', state: 'working', isDefault: true },
    { id: 'job-notes', title: 'Release notes', state: 'waiting_on_you', isDefault: false },
  ])
  const nav = screen.getByRole('navigation', { name: 'Main' })
  const room = within(nav).getByRole('button', { name: /^Needs you/ })
  await waitFor(() => expect(room.querySelector('.bold-nav-count')?.textContent).toBe('1'))
  expect(room.querySelector('.bold-nav-count')?.getAttribute('data-protected')).toBe('inline-flex')
})

test('a needs-you badge is missing only when nothing waits and every read finished', () => {
  fc.assert(
    fc.property(fc.nat({ max: 500 }), fc.boolean(), (count, incomplete) => {
      const badge = needsBadge(count, incomplete)
      expect(badge === null).toBe(count === 0 && !incomplete)
      expect(needsName(count, incomplete) === 'Needs you').toBe(badge === null)
      // The name says the page's words exactly when a read failed, items waiting or not.
      expect(needsName(count, incomplete).includes('couldn’t check everything')).toBe(incomplete)
      if (count > 0)
        expect(badge).toBe(`${Math.min(count, 99)}${incomplete || count > 99 ? '+' : ''}`)
      else if (incomplete) expect(badge).toBe('!')
    }),
    { numRuns: 200 },
  )
})
