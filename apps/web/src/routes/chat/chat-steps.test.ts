import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { STEP_CAP } from './step-model.ts'

// RT.U1-2: what the step styles and the step head take from elsewhere and nothing else checks.
const read = (path: string) => readFileSync(join(__dirname, path), 'utf8')

test('every token the classic pages do not define falls back to one they do', () => {
  const css = (read('chat-steps.css') + read('chat-step-detail.css')).replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const tokens = read('../../styles/tokens.css')
  // Set by MessageItem or by this file itself.
  const local = new Set(['--step-color', '--chat-parts-gap'])
  const known = (name: string) => local.has(name) || tokens.includes(`${name}:`)
  // `[data-ui='bold']` rules may use the bold shell's own tokens.
  const shared = css
    .split('}')
    .filter((rule) => !rule.includes("[data-ui='bold']"))
    .join('}')
  const broken = [...shared.matchAll(/var\((--[\w-]+)(?:,\s*var\((--[\w-]+)\))?\)/g)].filter(
    ([, name, fallback]) => !known(name!) && !(fallback && known(fallback)),
  )
  expect(broken.map((match) => match[0])).toEqual([])
})

test("the head's cap is the server's", () => {
  const server = read('../../../../server/src/domain/message-runs-cards.ts')
  expect(server).toContain(`const MAX_TOOL_CARDS = ${STEP_CAP}\n`)
})
