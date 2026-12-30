import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { protectedClasses } from '../themes/protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from '../themes/sanitise.ts'

// RT.R6-9: no look hides, covers or rewords which page is on a screen, who drives, the switch of an agent's screen, or the
// dialog that takes the security password.

const SCREENS: Record<string, string> = {
  'bold-screen-address': 'bold/screens/ScreenAddress.tsx',
  'bold-sb-driver': 'bold/shared-browser/DriverSwitch.tsx',
  'bold-sb-dialog': 'bold/shared-browser/SharedBrowserDialog.tsx',
  'bold-screen-switch': 'bold/agent-page/WebSearchSwitch.tsx',
  'bold-lw-card': 'bold/long-work/LongWorkCard.tsx',
  'bold-box-card': 'bold/agent-page/CommandsCard.tsx',
  'bold-lw-always': 'routes/chat/AlwaysForAgent.tsx',
  'bold-cs': 'bold/coding-screen/CodingScreenCard.tsx',
  // RT.U2-13: what an agent suggests to remember, and what a move or forgetting does, before it happens.
  'kn-mem-asks': 'routes/knowledge/memory/MemorySuggestions.tsx',
  'kn-mem-decide': 'routes/knowledge/memory/MemoryDialogs.tsx',
  'kn-mem-says': 'routes/knowledge/KnowledgeDialogs.tsx',
}
const at = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')

test('each is a protected surface and is marked so', () => {
  for (const [name, file] of Object.entries(SCREENS)) {
    expect(protectedClasses, name).toContain(name)
    expect(at(file), name).toMatch(
      new RegExp(
        `className="(?:[\\w-]+ )?${name}"[^>]*data-protected="(?:block|flex|inline-flex)"`,
      ),
    )
  }
})

test('a hostile look can’t name one, and what it says of anything inside stops outside', () => {
  for (const name of [...Object.keys(SCREENS), 'seg', 'bold-sb-risk', 'field', 'btn'])
    for (const [before, after] of [
      ['', ''],
      ['dialog ', ' *'],
      ['', '::after'],
      ['', '::before'],
    ])
      for (const rule of ['opacity: 0', 'display: none', 'color: transparent', 'content: "x"']) {
        const { css } = sanitiseCss(`${before}.${name}${after} { ${rule}; }`, { confine: true })
        if (name in SCREENS) expect(css, name).not.toContain(name)
        else if (css.includes('{')) expect(css, name).toContain(OUTSIDE_PROTECTED)
      }
})

test('under a custom look they wear Score’s own pair, and the address is read whole', () => {
  const css = at('styles/protected-screens.css').replace(/\s+/g, ' ')
  const pair = /:is\( ([^)]*) \)\[data-protected\] \{ background-color: #ececf1 !important; color: #12131a !important;/.exec(css) // prettier-ignore
  for (const name of Object.keys(SCREENS)) expect(pair?.[1], name).toContain(`.${name}`)
  expect(css).toMatch(
    /\.bold-screen-address\[data-protected\] \{[^}]*overflow: visible !important;[^}]*overflow-wrap: anywhere !important/,
  )
  expect(at('main.tsx')).toContain("'./styles/protected-screens.css'")
})
