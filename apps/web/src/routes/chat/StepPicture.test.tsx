import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import type { ToolPart } from './message-item-types.ts'
import { StepDetail } from './StepDetail.tsx'

// RT.R6-9: the picture an agent took of a page, in its step.
afterEach(cleanup)
const show = (image?: string) =>
  render(
    <StepDetail
      part={
        { kind: 'tool', tool: 'browser_look', args: '', result: 'Looked', status: 'ok', image } as ToolPart // prettier-ignore
      }
    />,
  ).container

test('a press shows it large and Close brings focus back; it is never a link', () => {
  const box = show('m1')
  const small = screen.getByRole('button', { name: 'Open the picture of the page' })
  expect(small.querySelector('img')!.getAttribute('src')).toBe('/api/media/m1')
  expect(box.querySelector('a')).toBeNull()
  small.focus()
  fireEvent.click(small)
  const large = screen.getByRole('dialog', { name: 'The page as the agent saw it' })
  expect(large.querySelector('img')!.getAttribute('src')).toBe('/api/media/m1')
  fireEvent.click(within(large).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(small)
})

test('a picture that is no longer kept says so; a step without one shows none', () => {
  const box = show('gone')
  fireEvent.error(box.querySelector('img')!)
  expect(screen.getByText('Score no longer keeps this picture.')).toBeDefined()
  expect(screen.queryByRole('button', { name: /picture/ })).toBeNull()
  cleanup()
  expect(show().querySelector('img')).toBeNull()
})
