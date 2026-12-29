import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promptWithInstructions, withMemory } from './instructions.ts'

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
  sent: string
  resumed: boolean
  message: string
  temporary: string[]
}): Delivery {
  const { frame, memory, note = '', steps = '', sent, resumed, message } = options
  if (!options.byFile)
    return {
      prompt: promptWithInstructions({
        ...{ frame, memory: withMemory(memory, steps), sent, resumed, message },
      }),
      ...{ file: null, refresh: false },
    }
  let file: string | null = null
  const text = [withMemory(frame, memory), steps, note].filter(Boolean).join('\n\n')
  if (text !== '') {
    file = join(folderOf(options.home, options.agentId), `instructions-${options.launch}.md`)
    options.temporary.push(file)
    writeFileSync(file, text, { mode: 0o600, flag: 'w' })
    chmodSync(file, 0o600)
  }
  return { prompt: message, file, refresh: resumed && (frame !== '' || sent !== '' || note !== '') }
}
