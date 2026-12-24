import type { Usage } from './types.ts'

// A web search as a request of its own (RT.R3-13). What a vendor sends and wants for it is known in `providers/` alone.

/** The question, in Score's words. No tools, no chat, nobody's name: whoever asks for a search can hand in nothing else. */
export interface SearchRequest {
  model: string
  system: string
  question: string
  /** How often the provider may search in this request, at least once. */
  searches: number
  maxOutputTokens: number
  signal: AbortSignal
  /** `carry` of the reply that paused: sent back unchanged, to go on. */
  carry: unknown
}

export type SearchProblem = 'too_many_requests' | 'limit' | 'bad_query' | 'unavailable'

export interface FoundPage {
  url: string
  title: string | null
  age: string | null
}

export interface SearchReply {
  /** Each piece of the answer with the pages it names. */
  pieces: readonly { text: string; cites: readonly FoundPage[] }[]
  /** Every page that was found, named or not. */
  found: readonly FoundPage[]
  /** What a search in it failed with, the last one. */
  problem: SearchProblem | null
  /** Searches that were made, failed ones too. */
  tried: number
  /** How many of them count for the fee. */
  searches: number
  usage: Usage | null
  /** It stopped before its end: `cut` for good, `paused` until it is asked to go on. */
  end: 'done' | 'cut' | 'paused' | 'refused'
  /** Only of a pause. It lives as long as the call: it is never stored or shown. */
  carry: unknown
}

/** One kind's side of it, for `providers/create.ts`. */
export interface SearchAdapter {
  url: string
  headers: Record<string, string>
  body(req: Omit<SearchRequest, 'signal'>): unknown
  /** Null: this isn't an answer of that vendor. `before`: the `carry` it was asked with. */
  read(answer: unknown, before: unknown): SearchReply | null
}
