// Run by Claude Code before each command of a long turn (LW-2): at most so many run in the background at once. Plain JavaScript,
// Node built-ins only. A place is a file that only one can make; Score takes it away when the command has ended (slots.ts).
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, most] = process.argv.slice(2)
let text = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) text += chunk

/** @param {string} id */
function takesPlace(id) {
  for (let n = 0; n < Number(most); n += 1)
    try {
      writeFileSync(join(dir, `place-${n}`), id, { flag: 'wx', mode: 0o600 })
      return true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  return false
}

const { tool_input: input, tool_use_id: id } = JSON.parse(text)
if (input?.run_in_background === true && !takesPlace(String(id)))
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          most === '0'
            ? 'The person doesn’t want commands in the background. Run it in front and wait for it.'
            : `${most} commands run in the background already, and no more may. Wait for one to end, or stop one, then start this again.`,
      },
    }),
  )
