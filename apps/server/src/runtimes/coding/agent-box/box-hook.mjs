// Run by Claude Code before a command and before its tools read a file, while its commands run in Score's box (decision 266). It makes a
// question of what would leave the box, also where the program itself wouldn't ask: a command that says so, and a file outside the
// folder of the turn. It allows nothing. When it fails the program goes on as it would without it: a command then runs in the box.
import { homedir } from 'node:os'
import { asksToLeave, readsOutside } from './leaving.ts'

let text = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) text += chunk

const [token = '', folder = '', ...own] = process.argv.slice(2)
const { tool_name: tool, tool_input: input, cwd } = JSON.parse(text)
if (asksToLeave(tool, input) || readsOutside(tool, input, { folder, cwd, own, home: homedir() }))
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: token,
      },
    }),
  )
