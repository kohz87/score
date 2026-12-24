import type { SearchServiceRow } from '../../../domain/web-search/services.ts'
import type { FoundPage } from '../search-types.ts'
import type { ModelErrorCode } from '../types.ts'

// A search service of the person's own (RT.R3-14): it is given words and answers with pages. No model is asked in between.

export interface ServicePage extends FoundPage {
  /** What the service shows of the page. */
  snippet: string | null
}

export interface ServiceFound {
  pages: readonly ServicePage[]
  /** What it says the search took of the person's credits; null: it doesn't say, or knows no credits. */
  credits: number | null
}

/** One service's side of it, for `create.ts`. */
export interface ServiceAdapter {
  /** The words are all that is sent of a search. */
  request(query: string): { url: string; init: Pick<RequestInit, 'method' | 'headers' | 'body'> }
  /** Null: this isn't an answer of that service. */
  read(answer: unknown): ServiceFound | null
  /** Its statuses that mean something else there than elsewhere. */
  codes: Readonly<Record<number, ModelErrorCode>>
}

export interface SearchService {
  /** One request. It throws only `ModelError`; after an abort of `signal`, that signal's own reason. */
  search(query: string, signal: AbortSignal): Promise<ServiceFound>
}
/** Throws `TurnError('no_key')`. */
export type SearchServiceFor = (row: SearchServiceRow) => SearchService
