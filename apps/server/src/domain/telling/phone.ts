import type { DatabaseSync } from 'node:sqlite'
import type { TellingTurn } from './turn.ts'

/** `waits`: it goes as soon as it can. `ended`: it was taken back before it went. `unknown`: nobody can say whether it arrived. */
export type TellState = 'waits' | 'sent' | 'ended' | 'unknown'
export interface Tell extends TellingTurn {
  /** Of its message in Score. */
  messageId: string
  /** Without keys. */
  text: string
  /** Inside the agent's own folder. */
  files: readonly string[]
  /** Words of mail or the web have reached the chat. */
  outside: boolean
}

/**
 * The person's phone, for `person.tell` alone (decision 231). `app-telegram.ts` gives it: nothing here knows the bot, and no
 * field anywhere can name a recipient.
 */
export interface TellPhone {
  /** Throws why this agent can't write there now. */
  assertMay(this: void, sqlite: DatabaseSync, agentId: string): void
  /**
   * In the caller's write. `before`: this turn said the same already, and nothing new was written. `full`: too many went out;
   * the person gets one line about that, so the write has to stand.
   */
  put(
    this: void,
    sqlite: DatabaseSync,
    tell: Tell,
    now: string,
  ): { put: 'new' | 'before'; id: string } | { put: 'full'; per: 'hour' | 'day' }
  /** How it went, after a moment in which it usually goes. */
  settled(this: void, id: string): Promise<TellState>
  /** The folders in which the agent's own files are. */
  foldersOf(this: void, agentId: string): Promise<string[]>
}
