import { typedBlocks, type Message } from '@score/contract'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { Markdown } from './Markdown.tsx'
import { RoomFilesContext, type RoomFiles } from './message-files.ts'
import { endingOf, fileNameFor, TypedPlaceContext } from './typed-code.ts'

afterEach(cleanup)

const files = {
  typedLink: (messageId, block) => `/b?${messageId}/${block}`,
} as Partial<RoomFiles> as RoomFiles

function draw(text: string) {
  const parts: Message['parts'] = [{ kind: 'text', text }]
  const blocks = typedBlocks(parts)
  const place = {
    messageId: 'm',
    jobId: 'j',
    agentId: null,
    agentName: 'builder',
    isReply: false,
    blocks,
  }
  const view = renderInRoom(
    <RoomFilesContext value={files}>
      <TypedPlaceContext value={place}>
        <Markdown text={text} />
      </TypedPlaceContext>
    </RoomFilesContext>,
  )
  return { ...view, blocks }
}

const line = fc.oneof(
  fc.constantFrom('```html', '```svg', '~~~html', '````html', '```', '~~~', '````', '```js'),
  fc.constantFrom(
    '<p>one</p>',
    '<p>two</p>',
    '<details>',
    '</details>',
    '<!--',
    '-->',
    'words',
    '',
  ),
  fc.constantFrom('- ```html', '> ```svg', '1. item', '- item', '> quote', '| a |', '| - |'),
)
const text = fc
  .array(fc.tuple(fc.constantFrom('', '', '', '  ', '    ', '> ', '\t'), line), { maxLength: 12 })
  .map((lines) => lines.map((one) => one.join('')).join('\n'))

/**
 * U21-b: whatever a message holds, raw HTML too, "Preview" stands only on code that the server has, letter for letter,
 * under the number that would be asked for.
 */
test('a Preview is only offered for the very code the server has under that number (U21-b)', () => {
  let offered = 0
  fc.assert(
    fc.property(text, (words) => {
      const { container, blocks, unmount } = draw(words)
      for (const block of container.querySelectorAll<HTMLElement>('.chat-code')) {
        const code = block.querySelector('pre')!.textContent
        const language = block.querySelector('.chat-code-label')!.textContent
        const preview = within(block).queryByRole('button', { name: 'Preview' })
        if (!preview) continue
        offered++
        fireEvent.click(preview)
        const link = within(block).getByRole('link', { name: 'Open larger' })
        const n = Number(/\/(\d+)$/.exec(link.getAttribute('href')!)![1])
        const theirs = blocks.find((one) => one.n === n)!
        expect(theirs.language).toBe(language)
        expect(theirs.code.trimEnd()).toBe(code.trimEnd())
      }
      unmount()
    }),
    { numRuns: 400, seed: 21 },
  )
  expect(offered).toBeGreaterThan(50)
}, 60_000)

test('a block the two would count differently has no Preview, and the one after it has the right number', () => {
  // The browser's Markdown reads the first fence as part of a piece of raw HTML; the count on the server doesn't.
  draw('<details>\n```html\n<p>one</p>\n```\n</details>\n\n```html\n<p>two</p>\n```')
  const previews = screen.getAllByRole('button', { name: 'Preview' })
  expect(previews).toHaveLength(1)
  fireEvent.click(previews[0]!)
  expect(screen.getByRole('link', { name: 'Open larger' }).getAttribute('href')).toBe('/b?m/2')
})

test('a name to save under is always one plain file name of that kind', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('html', 'svg', 'css', 'js', 'json', 'csv', 'md'),
      fc.string({ unit: 'binary', maxLength: 200 }),
      (ending, words) => {
        const name = fileNameFor(ending, `<title>${words}</title>`)
        expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.[a-z]+$/)
        expect(name.endsWith(`.${ending}`)).toBe(true)
        expect(name.length).toBeLessThanOrEqual(70)
      },
    ),
  )
  expect(fileNameFor('html', '<title>Café &amp; Prices, 2026!</title>')).toBe(
    'cafe-prices-2026.html',
  )
  expect(fileNameFor('html', '<p>')).toBe('page.html')
  expect(fileNameFor('css', '<title>x</title>')).toBe('styles.css')
})

test('only the seven kinds of files can be saved', () => {
  for (const [language, ending] of [
    ...[['HTML', 'html'] as const, ['htm', 'html'] as const, ['svg', 'svg'] as const],
    ...[['css', 'css'] as const, ['javascript', 'js'] as const, ['json', 'json'] as const],
    ...[['csv', 'csv'] as const, ['markdown', 'md'] as const],
  ])
    expect(endingOf(language)).toBe(ending)
  for (const language of [null, '', 'bash', 'constructor', '__proto__', 'html5'])
    expect(endingOf(language)).toBeNull()
})
