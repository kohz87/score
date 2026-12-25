import type {
  ChatgptSearchState,
  KeyReader,
  ModelProvider,
  WebSearchServices,
} from '@score/contract'
import { screen } from '@testing-library/react'
import { vi } from 'vitest'

// A made-up Score server for the tests of endpoints, keys and prices.

export const provider = (over: Partial<ModelProvider> = {}): ModelProvider => ({
  id: 'demo',
  kind: 'openai-compatible',
  label: 'Demo models',
  baseUrl: 'https://models.example.com/v1',
  local: false,
  pricing: 'person',
  key: null,
  keyProblem: null,
  inUseBy: [],
  ...over,
})
export const reader = (agentId: string, over: Partial<KeyReader> = {}): KeyReader => ({
  agentId,
  name: agentId,
  engine: 'codex',
  ...over,
})
export const services = (
  tavily: Partial<WebSearchServices['tavily']> = {},
  searxng: Partial<WebSearchServices['searxng']> = {},
  state: ChatgptSearchState = 'signed_out',
): WebSearchServices => ({
  tavily: { label: 'Tavily', cost: 'About 0.8 cents.', last4: null, keyLost: false, ...tavily },
  searxng: {
    ...{ label: 'SearXNG on your own server', cost: 'It is free.', address: null, local: false },
    ...searxng,
  },
  chatgpt: { label: 'Codex (your ChatGPT plan)', cost: 'Uses your ChatGPT plan.', state },
})
export const refusal = (code: string, status = 409, details?: unknown, message = `(${code})`) =>
  Response.json({ error: { code, message, details } }, { status })

export type Sent = { method: string; path: string; body: unknown; key: string | null }
/** Answers by `METHOD path`; every request is kept in `sent`. */
export function serve(answers: Record<string, (body: unknown) => Response | Promise<Response>>) {
  const sent: Sent[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input), 'http://x').pathname.replace('/api/', '')
    const method = init.method ?? 'GET'
    const body: unknown = init.body ? JSON.parse(String(init.body)) : undefined
    sent.push({ method, path, body, key: new Headers(init.headers).get('Idempotency-Key') })
    const answer = answers[`${method} ${path}`]
    return answer ? await answer(body) : refusal('not_found', 404)
  })
  return { sent, by: (method: string) => sent.filter((item) => item.method === method) }
}

export const field = (name: string | RegExp) => screen.getByLabelText<HTMLInputElement>(name)
export const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>('button', { name })
