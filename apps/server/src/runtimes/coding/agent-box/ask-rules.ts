import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { mainOf } from '../long-work/rules-files.ts'

// Of a command with several parts Claude Code only says that one of them asks, not which one or why (tried with 2.1.358). It may be a
// rule under `permissions.ask`, for which a person looks each time, or nothing but the program's own caution, for which nobody has to
// where the command stays in the box (AB-10).

const Settings = z.looseObject({
  permissions: z.looseObject({ ask: z.array(z.string()).default([]) }).optional(),
})
/** What is set for the whole computer. */
const MANAGED = '/etc/claude-code/managed-settings.json'

/** Whether one of these files may ask about a command. One that can't be read may. */
function asksIn(path: string): boolean {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    return !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
  }
  try {
    const { permissions } = Settings.parse(JSON.parse(text))
    return (permissions?.ask ?? []).some((rule) => /^(?:Bash|\*)/.test(rule.trim()))
  } catch {
    return true
  }
}

/** Read for each question: a person may change them while the program works. */
export function mayAskByRule(folders: readonly string[], configDir: string): boolean {
  const places = folders.flatMap((folder) => [folder, mainOf(folder) ?? folder])
  return [
    MANAGED,
    join(configDir, 'settings.json'),
    ...places.flatMap((place) =>
      ['settings.json', 'settings.local.json'].map((name) => join(place, '.claude', name)),
    ),
  ].some(asksIn)
}
