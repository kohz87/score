// Run by Claude Code before each command and each change of a file in a long turn (LW-2): what a project's programs go by (`.claude`,
// `.mcp.json`, `.codex`) stays as it is, but for the copies in `.claude/worktrees/<name>`. Claude Code writes files in its folder, also
// with `cp` or `mv`, without asking anybody, so what Score answers to a question isn't enough. A hook that fails refuses too.
import { homedir } from 'node:os'
import { realOf } from '../asks/files.ts'
import { onlyReads } from '../asks/only-reads.ts'
import { keptInCommand, keptPath } from '../asks/protected.ts'

let text = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) text += chunk

/** @type {import('../asks/protected.ts').Kept} */
const kept = {
  ...{ folders: [], files: [], settings: [], home: homedir(), real: realOf },
  ...{ copies: true, only: 'settings' },
}

/** @param {unknown} value */
const word = (value) => {
  if (typeof value !== 'string' || value === '') throw new Error('not the input this knows')
  return value
}

const { tool_name: tool, tool_input: input, cwd } = JSON.parse(text)
const folder = realOf(word(cwd))
const command = tool === 'Bash' ? word(input.command) : null
const touches =
  command === null
    ? keptPath(word(input.file_path ?? input.notebook_path), folder, kept)
    : !onlyReads(command) && keptInCommand(command, folder, kept) !== null
if (touches)
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          'Score keeps a project’s own settings from every agent: .claude, .mcp.json and .codex, but for the copies in .claude/worktrees/<name>. Don’t look for another way. Say in your answer what you would change.',
      },
    }),
  )
