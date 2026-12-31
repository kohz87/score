import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  blockHash,
  fromScore,
  promptWithInstructions,
  withMemory,
  wordsOfTurn,
} from './instructions.ts'

// The files Score writes for a run of a coding program, in the agent's own folder under Score's home.

function folderOf(home: string, agentId: string): string {
  const dir = join(home, 'coding', agentId)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** Null: the program wants no settings file. */
export function writeSettings(
  home: string,
  agentId: string,
  settings: { name: string; content: string } | null | undefined,
): string | null {
  if (!settings) return null
  const path = join(folderOf(home, agentId), settings.name)
  writeFileSync(path, settings.content, { mode: 0o600 })
  chmodSync(path, 0o600)
  return path
}

export interface Delivery {
  prompt: string
  file: string | null
  refresh: boolean
  /** What the session has once the program took this, as hashes. `steps` null: what it had. */
  told: { sent: string; steps: string | null }
}

/**
 * The owner's role and instructions (PLAN 8.8): a 0600 file for a CLI with a flag for it, else in front of the message. A new
 * session (also the retry after a dead resume) is sent the block again; a resumed one only when it changed since the session
 * last received it.
 */
export function deliver(options: {
  home: string
  agentId: string
  /** Names the file: one launch each. */
  launch: string
  byFile: boolean
  frame: string
  memory: string
  /** What Score itself adds for long work. */
  note?: string | undefined
  /** `OWN_STEPS`, or '' where an agent only looks. */
  steps?: string
  /** `NO_SCREEN_HERE`, '' for an agent without a screen of its own, null in a turn that has it. */
  screen?: string | null
  /** `OWN_NOTES`, or '' in a turn without that tool. */
  notes?: string
  sent: string
  /** The hash of what this session has of Score's own words: `steps`, `screen` and `notes`. */
  stepsSent?: string
  resumed: boolean
  message: string
  temporary: string[]
}): Delivery {
  const { frame, memory, note = '', steps = '', screen = '', sent, stepsSent = '' } = options
  const { resumed, message, notes = '' } = options
  const words = wordsOfTurn({ steps, screen, notes, sent: resumed ? stepsSent : '' })
  /** Its session began before Score said this, or with other words. */
  const lacksWords = resumed && words.news !== ''
  if (!options.byFile)
    return {
      prompt: promptWithInstructions({
        ...{ frame, memory: withMemory(memory, words.all), sent, resumed },
        message: lacksWords ? fromScore(words.news, message) : message,
      }),
      ...{ file: null, refresh: false },
      told: { sent: blockHash(frame), steps: words.kept },
    }
  let file: string | null = null
  const text = [withMemory(frame, memory), words.all, note].filter(Boolean).join('\n\n')
  if (text !== '') {
    file = join(folderOf(options.home, options.agentId), `instructions-${options.launch}.md`)
    options.temporary.push(file)
    writeFileSync(file, text, { mode: 0o600, flag: 'w' })
    chmodSync(file, 0o600)
  }
  return {
    ...{ prompt: message, file },
    refresh: resumed && (frame !== '' || sent !== '' || note !== '' || lacksWords),
    // The program goes on with the prompt it recorded when the session began, so a refresh is needed for each turn.
    told: { sent: blockHash(frame), steps: resumed ? null : words.kept },
  }
}
