import type { ProgramFolder, ProgramNetwork } from '@score/contract'
import { McpError } from '../net/mcp-client.ts'

/** Why a program does nothing, in Score's own words. The tool didn't run. */
export class ProgramError extends McpError {
  constructor(said: string) {
    super('program', false, said)
  }
}

/** How a program starts: by a runtime of this computer, or by itself. `file`: in the code folder, or a full path. */
export interface StartsWith {
  with: 'node' | 'python' | 'itself'
  file: string | null
}
/** What runs from now on: copied, fetched, or a program that this computer has. */
export interface Code {
  /** Its name beside the connector's own folder; null: it is this computer's. */
  folder: string | null
  /** Of every file in it, or of the program's own file. */
  hash: string
  files: number
  bytes: number
  start: StartsWith
}

/** One connector that is a program, as stored. */
export interface ProgramRow {
  id: string
  /** `<folder of all desks>`, where its own folder is. */
  base: string
  command: string
  args: string[]
  env: { name: string; sealed: string }[]
  network: ProgramNetwork
  folders: ProgramFolder[]
  source: string | null
  code: Code | null
  digest: string
  approved: boolean
}
/** What a person can say about one. */
export type ProgramWords = Omit<ProgramRow, 'id' | 'base' | 'code' | 'digest' | 'approved'>
