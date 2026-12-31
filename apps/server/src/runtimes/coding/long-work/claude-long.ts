import { fileURLToPath } from 'node:url'
import { claudeDenyRules } from '../claude-rules.ts'
import type { LongDeclaration } from '../types.ts'
import { createLongClaudeParser } from './long-parser.ts'
import { hookBefore, MOST_AT_ONCE } from './slots.ts'
import { LONG_WORK_VERSIONS } from './versions.ts'

/** A command may take a day. Without these Claude Code ends one in the background after 30 minutes. */
const COMMAND_MS = String(24 * 3_600_000)

/** What Claude Code changes in its folder without a question: files, and with `cp`, `mv` and the like also in a command. */
const settingsHook = (boxed: boolean) =>
  hookBefore(
    `${boxed ? '' : 'Bash|'}Edit|MultiEdit|Write|NotebookEdit`,
    fileURLToPath(new URL('./settings-hook.mjs', import.meta.url)),
  )
const BESIDE = `Start what takes long in the background, ${MOST_AT_ONCE} commands at once at most, and stop a
command that you don’t need any more, such as a server: this work goes on for as long as one runs.`
const IN_FRONT = 'Run every command in front and wait for it: none may run in the background.'

/** Long work with Claude Code (LW-2). What isn't seen with the real program yet stands in docs/runbooks/LW-1-real-check.md. */
export const claudeLong: LongDeclaration = {
  versions: LONG_WORK_VERSIONS,
  env: {
    CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
    BASH_DEFAULT_TIMEOUT_MS: COMMAND_MS,
    BASH_MAX_TIMEOUT_MS: COMMAND_MS,
  },
  settings: (denyPaths, denyFiles, hook, boxed = false) =>
    JSON.stringify(
      {
        permissions: { deny: claudeDenyRules(denyPaths, denyFiles) },
        // A sub-agent's own copy begins where the work stands, not at the main branch of the remote (tried, runbook point 11).
        worktree: { baseRef: 'head' },
        // Else an AGENTS.md is left out in silence when a folder above has a CLAUDE.md (tried, runbook point 2).
        pluginConfigs: {
          'cc-plugin-agents-md@builtin': {
            options: { instructionFiles: 'claude-md-and-agents-md' },
          },
        },
        hooks: { PreToolUse: [hook, settingsHook(boxed)] },
      },
      null,
      2,
    ),
  note: (
    background,
  ) => `This is long work: there is no time limit. The person can write to you while you work; read it and take it into account.
${background ? BESIDE : IN_FRONT} When you have asked for
something and nobody answers, go on with other work; you are told of the answer.
Agents that you start yourself don’t get this text or the owner’s instructions above: write into each one’s task what it needs
of them. One with a copy of its own begins at your last commit, so commit first, and tell it to commit; then merge its branch.`,
  createParser: ({ cwd, memory }, listener) => createLongClaudeParser(cwd, listener, memory),
}
