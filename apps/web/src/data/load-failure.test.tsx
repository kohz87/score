import { cleanup, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { LoadProblem } from '../components/LoadProblem.tsx'
import { ApiError, apiFetch } from './api.ts'
import { loadFailure, refusedAnswer } from './load-failure.ts'

// U14-a: an answer of the server gets its own sentence, and only a missing thing is called moved or deleted.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const words = fc.stringMatching(/^[A-Z][a-z ]{3,30}[a-z]\.$/u)
const CLASSES = {
  unpaired: /^Pair this browser with Score to see this file\.$/u,
  refused: /^Score may not show this file\./u,
  gone: /^This file isn’t there\. It may have been moved or deleted\.$/u,
  large: /^This file is too large to show here\.$/u,
  fault: /^Something went wrong while Score loaded this file\./u,
  silent: /^Score didn’t answer, so this file couldn’t be loaded\./u,
} as const
type Kind = keyof typeof CLASSES

/** What `apiFetch` throws for an answer, with Score's own body or with none. */
async function thrown(status: number, code: string | null, message: string): Promise<unknown> {
  const body = code === null ? null : JSON.stringify({ error: { code, message } })
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, { status })))
  return apiFetch('x').catch((error: unknown) => error)
}

const answer = fc.oneof(
  fc.record({
    kind: fc.constant<Kind>('unpaired'),
    status: fc.constant(401),
    code: fc.constantFrom('not_paired', null),
  }),
  fc.record({
    kind: fc.constant<Kind>('refused'),
    status: fc.constant(403),
    code: fc.constantFrom('blocked', 'symlink', 'forbidden', null),
  }),
  fc.record({
    kind: fc.constant<Kind>('gone'),
    status: fc.constant(404),
    code: fc.constantFrom('not_found', null),
  }),
  fc.record({
    kind: fc.constant<Kind>('large'),
    status: fc.constant(413),
    code: fc.constantFrom('too_large', 'payload_too_large', null),
  }),
  fc.record({
    kind: fc.constant<Kind>('fault'),
    status: fc.integer({ min: 500, max: 599 }),
    code: fc.constantFrom('internal', 'hermes_unavailable', null),
  }),
)

test('property: each answer gets its own true sentence, and only a missing pairing the way to pair', async () => {
  await fc.assert(
    fc.asyncProperty(answer, words, async ({ kind, status, code }, message) => {
      const error = await thrown(status, code, message)
      const { text, pair } = loadFailure(error, 'this file')
      expect(
        Object.entries(CLASSES)
          .filter(([, like]) => like.test(text))
          .map(([name]) => name),
      ).toEqual([kind])
      expect(pair === true).toBe(kind === 'unpaired')
      // An answer to HEAD has nothing but its status.
      expect(CLASSES[kind].test(loadFailure(refusedAnswer({ status }), 'this file').text)).toBe(
        true,
      )
      // The server's reason is kept where it says more than the status.
      if (kind === 'refused' && code !== null) expect(text).toContain(message)
      if (code === 'hermes_unavailable') expect(text).toContain(message)
      render(<LoadProblem error={error} what="this file" />)
      expect(screen.getByRole('alert').textContent).toContain(text)
      expect(
        screen.queryByRole('link', { name: 'Open the pairing page' })?.getAttribute('href'),
      ).toBe(kind === 'unpaired' ? '/pair' : undefined)
      cleanup()
    }),
    { numRuns: 150 },
  )
})

test('no connection, from fetch or from an upload, says that Score didn’t answer', () => {
  for (const error of [new TypeError('Failed to fetch'), new ApiError(0, 'network_error', 'x')])
    expect(loadFailure(error, 'this file').text).toMatch(CLASSES.silent)
  expect(loadFailure(new Error('odd'), 'this file').text).toBe(
    'Couldn’t load this file. Try again.',
  )
})

test('a refusal with a reason of its own keeps it, and a 404 can mean something else', () => {
  expect(
    loadFailure(new ApiError(409, 'workspace_unavailable', 'It has no folder.'), 'the workspace')
      .text,
  ).toBe('It has no folder.')
  expect(
    loadFailure(new ApiError(404, 'not_found', 'x'), 'the workspace', 'This agent is gone.').text,
  ).toBe('This agent is gone.')
})
