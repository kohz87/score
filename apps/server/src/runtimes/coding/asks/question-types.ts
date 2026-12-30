import type { Kept } from './protected.ts'

export interface Asking {
  /** Where the program runs, as a real path. */
  folder: string
  kept: Kept
  /** The team's and the agent's own Never rules. */
  never: readonly string[]
  /** What stands in a file, as a digest; null: there is none, or it is too big to be read for this. */
  contentOf(this: void, path: string): string | null
  /** Where a yes to a tool that only reads may be for the whole folder of the file (decision 266): which one that is. */
  folderOf?(this: void, path: string): string
}

export interface Question {
  ok: true
  title: string
  /** The whole of it as a person reads it, keys taken out. */
  text: string
  /** Whether a key was taken out of `text`. */
  hides: boolean
  /** How the agent described it. These aren't Score's words, and the card says so. */
  words: string | null
  reason: string
  warnings: readonly string[]
  /** What "always for this job" covers, in words; null: it isn't offered. */
  grant: string | null
  grantKey: string
  /** Of the tool, all it was given, the folder and the one file it leads to or runs: what a yes is for. */
  digest: string
  /**
   * What it asks of the box (decision 266). To `downloads` any yes counts for the whole job, also in long work. `stays`: a check
   * of the project asks, and the command runs in the box.
   */
  box?: 'leaves' | 'downloads' | 'stays'
  /** It stays in the box of its turn, and nobody has to be asked. */
  inBox?: true
}
export type Judged = Question | { ok: false; message: string }

/** What the tool was given, by the names of its fields. */
export type Given = Record<string, unknown>

/** The keys of one question. `real`: where its file leads, so another file behind the same name is another question. */
export interface Whole {
  tool: string
  folder: string
  key(input: unknown, real?: string | null): string
  digest(real: string | null): string
  site(host: string): string
  /** Reading in one folder, with whichever tool. */
  reads(folder: string): string
}

/** What a card may hold. It scrolls, and it can be opened whole. */
export const SHOWN_MAX_BYTES = 32 * 1024

export const no = (message: string): Judged => ({ ok: false, message })
export const ODD = 'Score couldn’t read this question, so nobody was asked and it wasn’t allowed.'
export const KEPT =
  'Score keeps this from every agent: its own folder and that of Hermes, SSH keys, sign-ins, .env files, and what Claude Code and Codex go by: settings, hooks, servers, skills and sub-agents. Nobody was asked.'
