import type { ChatgptSearchState } from '@score/contract'
import type { ServicePage } from '../../runtimes/score/search-services/types.ts'
import type { TokenCount } from '../coding-count.ts'

// What Score's search tool and the setting know of the program that can search (RT.R3-30). The program itself is started in
// `runtimes/coding/search/`; neither side knows the other.

/** Why there is no answer: it isn't ready, or what went wrong. */
export type ProgramSearchProblem =
  | Exclude<ChatgptSearchState, 'ready'>
  /** The plan has nothing left for now. */
  | 'quota'
  /** It did something other than searching, so Score ended it. */
  | 'not_only_search'
  | 'timeout'
  | 'failed'

export type ProgramAnswer = {
  /** What the plan was used for; null when the program ended without saying so. */
  tokens: TokenCount | null
} & (
  | { problem: ProgramSearchProblem }
  /** `summary` is the program's own text, as it came: whoever shows it checks the addresses in it. */
  | { problem: null; pages: ServicePage[]; summary: string }
)

export interface ProgramSearch {
  /** Looked at most once a minute, unless `fresh`. */
  state(fresh?: boolean): Promise<ChatgptSearchState>
  /** Rejects with the signal's reason when it is stopped, once the program is gone. */
  search(words: string, signal: AbortSignal): Promise<ProgramAnswer>
}
