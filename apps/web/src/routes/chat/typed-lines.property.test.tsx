import { cleanup } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { normalizeBullets } from './bullets.ts'
import { Markdown } from './Markdown.tsx'
import { normalizeTables } from './tables.ts'

// RT.U1-24b: code is copied and saved from what is drawn, so what Score does for lists and tables may not reach into it.

afterEach(cleanup)

const drawn = (text: string) => {
  const { container, unmount } = renderInRoom(<Markdown text={text} />)
  const blocks = [...container.querySelectorAll('.chat-code')].map((block) => ({
    language: block.querySelector('.chat-code-label')!.textContent,
    code: block.querySelector('pre')!.textContent,
  }))
  unmount()
  return blocks
}

test('a block deep in a list keeps its bullets and its rows', () => {
  const inside = '• one\n◦ two\n\na | b\nc | d\ne | f'
  const indented = (by: string) => inside.replace(/^(?=.)/gm, by)
  for (const text of [
    `- a\n  - b\n\n    \`\`\`md\n${indented('    ')}\n    \`\`\``,
    `• a\n  • b\n    \`\`\`md\n${indented('    ')}\n    \`\`\``,
    `- \`\`\`md\n${indented('  ')}\n  \`\`\``,
    `10. a\n\n    ~~~md\n${indented('    ')}\n    ~~~\n\n• after`,
  ])
    expect(drawn(text)).toEqual([{ language: 'md', code: inside }])
})

const line = fc.oneof(
  fc.constantFrom('```md', '~~~csv', '````html', '```', '~~~', '````', '- ```md', '• ```csv'),
  fc.constantFrom('• dot', '• dot', 'k | v', 'k | v', 'k | v', '| - | - |', 'words', '', '# Head'),
  fc.constantFrom('- item', '1. item', '> quote', '> • dot', '10. item'),
)
const indent = fc.constantFrom('', '', '', '  ', '   ', '    ', '      ')
const text = fc
  .array(fc.tuple(indent, line), { maxLength: 14 })
  .map((lines) => lines.map((one) => one.join('')).join('\n'))

test('U24-b: whatever stands around it, a block with a language is drawn with the lines that were typed', () => {
  let kept = 0
  fc.assert(
    fc.property(text, (words) => {
      for (const { language, code } of drawn(words)) {
        if (!['md', 'csv', 'html'].includes(language)) continue
        // Nothing in the text is written like this: only Score writes it.
        expect(code).not.toMatch(/- dot|\| k|v \||\| --- /)
        if (/• dot|k \| v/.test(code)) kept++
      }
    }),
    { numRuns: 1500 },
  )
  expect(kept).toBeGreaterThan(100)
}, 60_000)

test('a long reply is read in no time a person would notice', () => {
  const long = '• dot\n  ```md\n  • dot\n  ```\nk | v\n'.repeat(5000)
  const begin = performance.now()
  normalizeTables(normalizeBullets(long))
  normalizeBullets(`• ${'- '.repeat(100_000)}x`)
  expect(performance.now() - begin).toBeLessThan(1000)
})
