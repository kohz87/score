import { PROJECT_SETTINGS_BELOW, PROJECT_SETTINGS_BUT_COPIES } from './asks/protected.ts'
import type { DriverRunOptions } from './types.ts'

/** Secret files nobody wants an agent to read, wherever they are. */
// `//` roots a pattern at the file system: a relative one would not reach parent folders or other projects.
// `.env*` covers .env, .env.local, .envrc and other suffixes.
const DENY_FILE_PATTERNS = ['//**/.env*']

const CLAUDE_DENY_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'NotebookEdit'] as const

/**
 * What Claude Code may never read or write, whatever the permission level (review 2026-10-09, 7.2 #1b): the folders
 * Score is told are off limits (its own home, the Hermes home, ~/.ssh; `//` is Claude's absolute-path syntax) and
 * `.env` files.
 */
export function claudeDenyRules(
  denyPaths: readonly string[],
  denyFiles: readonly string[] = [],
): string[] {
  const folders = [...new Set(denyPaths)].map((folder) => `/${folder.replace(/\/+$/, '')}/**`)
  const files = denyFiles.map((file) => `/${file}`)
  // Claude Code applies Read rules to Grep/Glob and Edit rules to Write/NotebookEdit; every tool is listed anyway.
  return CLAUDE_DENY_TOOLS.flatMap((tool) =>
    [...folders, ...files, ...DENY_FILE_PATTERNS].map((pattern) => `${tool}(${pattern})`),
  )
}

const CLAUDE_WRITE_TOOLS = ['Edit', 'Write', 'NotebookEdit'] as const

/**
 * What decides which questions Claude Code asks, and other programs' settings: edits in its folder are accepted without a
 * question, so without these an agent could allow itself everything (RT.CC-11).
 */
export function claudeWriteRules(
  { folders, settings }: NonNullable<DriverRunOptions['denyWrites']>,
  /** Its own agents work in copies of the project (LW-2). */
  copies = false,
): string[] {
  const own = [...folders, ...settings].flatMap((path) => [`/${path}`, `/${path}/**`])
  const below = (copies ? PROJECT_SETTINGS_BUT_COPIES : PROJECT_SETTINGS_BELOW).map(
    (pattern) => `/${pattern}`,
  )
  return CLAUDE_WRITE_TOOLS.flatMap((tool) =>
    [...new Set([...own, ...below])].map((pattern) => `${tool}(${pattern})`),
  )
}
