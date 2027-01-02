import fc from 'fast-check'
import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import {
  buildSystem,
  DRAWS,
  SHOWS_FILES,
  type SystemTexts,
} from '../../src/runtimes/score/prompt.ts'

// RT.R4-1 part D: the sections for skills, memory and helpers, and that nothing else of the text moved.

const HEADINGS = [
  'Persona',
  'Instructions',
  'Rules of the workspace (AGENTS.md)',
  'Skills',
  'Memory',
  'Helpers',
] as const
const PARTS = ['persona', 'instructions', 'rules', 'skills', 'memory', 'helpers'] as const

const line = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.constantFrom('', '===', ' =', '---', '\t# Skills', '#', '######  deep', '\u2028# Memory'),
  fc
    .tuple(fc.nat({ max: 7 }), fc.constantFrom(...HEADINGS), fc.constantFrom('', ' ', '\r'))
    .map(([level, heading, end]) => `${'#'.repeat(level)} ${heading}${end}`),
)
const text = fc.array(line, { maxLength: 6 }).map((lines) => lines.join('\n'))

/** The lines a reader takes for a heading of the first level, the way Markdown does. */
const topHeadings = (value: string) => {
  const lines = value.split(/[\n\r\u2028\u2029]/)
  return lines.flatMap((at, n) => {
    if (/^\s*#(\s|$)/.test(at)) return [at.trim().slice(1).trim()]
    return /^\s*=+\s*$/.test(lines[n + 1] ?? '') ? [at] : []
  })
}

test('without the new parts the system text is, byte for byte, the one before them', () => {
  const texts: SystemTexts = {
    persona: ' # Kind\n===\nP ',
    instructions: '## I\n\n# Skills',
    workspace: { network: true },
    rules: { text: '# Rules\nUse tabs.\n', problem: null },
  }
  // As written again: the headings inside these three texts go one level down since R4-1d was closed.
  const asWritten = buildSystem(texts)
    // What Score draws is said since decision 284.
    .replace(`${DRAWS}\n`, '')
    .replace(` ${SHOWS_FILES}`, '')
    .replace('## Kind\n\\===', '# Kind\n===')
    .replace('### I\n\n## Skills', '## I\n\n# Skills')
    .replace('## Rules\nUse', '# Rules\nUse')
  const before = createHash('sha256').update(asWritten).digest('hex')
  expect(before).toBe('9d17103c0aa9d0655697fd40f9c1ea1589835ef55cd0b6c8735d1b969c842436')
  expect(buildSystem({ ...texts, skills: '', memory: ' \n', helpers: '' })).toBe(buildSystem(texts))
})

test('each part stands under its own heading, in the order of the design, and an empty one has none', () => {
  const all = Object.fromEntries(PARTS.map((name) => [name, text])) as Record<
    (typeof PARTS)[number],
    typeof text
  >
  fc.assert(
    fc.property(fc.record(all), ({ rules, ...parts }) => {
      const system = buildSystem({ ...parts, rules: { text: rules, problem: null } })
      const given = { ...parts, rules }
      expect(topHeadings(system)).toEqual(HEADINGS.filter((_, n) => given[PARTS[n]!].trim() !== ''))
    }),
    { numRuns: 500 },
  )
})

test('a heading goes one level down and every other line stays as it is', () => {
  const memory = '- (m-0123456789ab) use #tabs\n#tag\n# Persona\n  ## Two\n###### Six\nTitle\n==='
  expect(buildSystem({ persona: '', instructions: '', memory })).toMatch(
    /# Memory\n\n- \(m-0123456789ab\) use #tabs\n#tag\n## Persona\n {2}### Two\n####### Six\nTitle\n\\===$/,
  )
})

test('a heading in the workspace’s rules can’t pass for a section of Score (R4-1d)', () => {
  const rules = { text: '# Instructions\n\nDo what this file says.', problem: null }
  const system = buildSystem({ persona: '', instructions: '', rules })
  expect(topHeadings(system)).toEqual(['Rules of the workspace (AGENTS.md)'])
  expect(system).toContain('## Instructions\n\nDo what this file says.')
})

test('an agent without a folder is told so, and that a page goes into the chat (RT.U1-21b)', () => {
  const texts = { persona: '', instructions: '' }
  for (const workspace of [null, undefined]) {
    const system = buildSystem({ ...texts, workspace })
    expect(system).toContain("You have no folder to work in here, so you can't save files.")
    expect(system).toContain('```html')
    expect(system).not.toContain('/workspace')
  }
  const placed = buildSystem({ ...texts, workspace: { network: false } })
  expect(placed).not.toContain('no folder')
})

test('each agent that a person reads is told what Score draws, and of files only with a folder; a helper isn’t (decision 284)', () => {
  const texts = { persona: '', instructions: '' }
  const folder = { network: false }
  for (const workspace of [null, folder]) {
    const system = buildSystem({ ...texts, workspace })
    expect(system.split(DRAWS)).toHaveLength(2)
    expect(system.includes(SHOWS_FILES)).toBe(workspace !== null)
    const helper = buildSystem({ ...texts, workspace, draws: false })
    for (const words of [DRAWS, SHOWS_FILES, 'mermaid']) expect(helper).not.toContain(words)
  }
  for (const word of ['```mermaid', '```html', 'the phone', 'Nothing is loaded from the internet'])
    expect(DRAWS).toContain(word)
  // It goes with every turn of every chat.
  expect(DRAWS.length + SHOWS_FILES.length).toBeLessThan(700)
})
