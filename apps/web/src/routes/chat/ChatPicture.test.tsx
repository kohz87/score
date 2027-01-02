import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { Markdown } from './Markdown.tsx'
import { withoutHalfPicture } from './markdown-pictures.ts'

// Decision 273: a picture in an agent's reply.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const place = { agentId: 'coder', folder: 'of:m1' }
const workspace = { ...place, agentIds: ['coder', 'reviewer'] }
const draw = (text: string, streaming = false) =>
  render(<Markdown {...{ text, streaming, workspace }} pictures={place} />)
const asked = (container: HTMLElement) =>
  [...container.querySelectorAll('img')].map((one) => one.getAttribute('src'))
const at = (name: string) =>
  `/api/agents/coder/workspace/picture?path=${encodeURIComponent(name)}&folder=of%3Am1`

test.each([
  ['feedback/a.png', 'feedback/a.png'],
  ['./out/a.png', './out/a.png'],
  ['/home/somebody/project/out/a.png', '/home/somebody/project/out/a.png'],
  ['workspace://out/a.png', 'out/a.png'],
  ['my%20shot.png', 'my shot.png'],
  ['<my shot.png>', 'my shot.png'],
  ['my shot.png', 'my shot.png'],
  ['Screenshot (1) of 2.png "The page"', 'Screenshot (1) of 2.png'],
  ['bilder/größe 100%.webp', 'bilder/größe 100%.webp'],
  ['shot#1.png', 'shot#1.png'],
  ['a.png?new=1', 'a.png'],
])('Score is asked for %s as the file it names', (written, name) => {
  expect(asked(draw(`Look: ![the page](${written}) done`).container)).toEqual([at(name)])
  expect(screen.getByRole('img', { name: 'the page' })).toBeTruthy()
})

test.each([
  'https://example.com/a.png',
  '//example.com/a.png',
  'data:image/png;base64,AA',
  'file:///home/somebody/project/a.png',
  'javascript:alert(1)//a.png',
])('%s is asked for nowhere, and the words say why', (written) => {
  const { container } = draw(`![the page](${written})`)
  expect(container.querySelector('img, a')).toBeNull()
  expect(container.innerHTML).not.toContain('example.com')
  expect(container.textContent).toBe('the page (Score shows only pictures from the agent’s folder, nothing from other addresses)') // prettier-ignore
})

test('what isn’t a reply asks for no picture by its path alone, and code stays as it is written', () => {
  const { container } = render(<Markdown text="![the page](out/a.png)" />)
  expect(container.innerHTML).toContain('the page')
  expect(container.querySelector('img')).toBeNull()
  cleanup()
  const code = '`![a](my shot.png)` \\![b](my shot.png)\n\n```\n![c](my shot.png)\n```'
  expect(asked(draw(code).container)).toEqual([])
})

test('one that can’t be shown: its words and the server’s sentence, asked again when the reply is whole', async () => {
  const error = { error: { code: 'not_found', message: 'This picture isn’t there.' } }
  const fetched = vi.fn(() => Promise.resolve(Response.json(error, { status: 404 })))
  vi.stubGlobal('fetch', fetched)
  const text = '![the page](out/a.png)'
  const { container, rerender } = draw(text, true)
  fireEvent.error(container.querySelector('img')!)
  // Never the browser's broken picture, and its place is kept meanwhile.
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('.chat-md-frame')).not.toBeNull()
  await waitFor(() => expect(container.textContent).toBe('the page (This picture isn’t there)'))
  // Its place stays, so that nothing under it moves (decision 284).
  expect(container.querySelector('.chat-md-frame')!.textContent).toBe(container.textContent)
  rerender(<Markdown text={text} workspace={workspace} pictures={place} />)
  expect(asked(container)).toEqual([at('out/a.png')])
  expect(fetched).toHaveBeenCalledOnce()
})

test('a press opens it large; in a link it is the link’s', () => {
  const { container } = draw('![the page](a.png)\n\n[![small](b.png)](https://example.com)')
  fireEvent.click(screen.getByRole('button', { name: 'Open the picture: the page' }))
  const large = screen.getByRole('dialog', { name: 'the page' })
  expect(large.querySelector('img')!.getAttribute('src')).toBe(at('a.png'))
  // Outside the paragraph, which can't hold it.
  expect(container.contains(large)).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(container.querySelector('a button')).toBeNull()
  expect(container.querySelector('a img')).not.toBeNull()
})

test('without the links of a chat, as on the card of a goal, workspace:// is looked for in the folder of the reply', () => {
  const { container } = render(<Markdown text="![a](workspace://out/a.png)" pictures={place} />)
  expect(asked(container)).toEqual([at('out/a.png')])
})

test('a picture with words behind it stands among them; any other has a line of its own', () => {
  const inline = (text: string) => {
    const { container } = draw(text)
    const all = [...container.querySelectorAll('.chat-md-frame')]
    cleanup()
    return all.map((one) => one.classList.contains('chat-md-frame--inline'))
  }
  expect(inline('The mark ![a](a.png) says yes.')).toEqual([true])
  expect(inline('![a](a.png) **Done**')).toEqual([true])
  expect(inline('**![a](a.png)** done, [![b](b.png)](https://example.com) too')).toEqual([true, true]) // prettier-ignore
  expect(inline('Look: ![a](a.png).')).toEqual([false])
  expect(inline('![a](a.png) ![b](b.png)')).toEqual([false, false])
  expect(inline('![a](a.png)\nThe start page')).toEqual([false])
  expect(inline('![a](a.png)  \nThe start page')).toEqual([false])
  expect(inline('| Page | Note |\n|---|---|\n| ![a](a.png) | Fine |')).toEqual([false])
})

test('the picture stays the same element while the reply goes on', () => {
  const props = () => ({ workspace: { ...workspace, agentIds: ['coder'] }, pictures: { ...place } })
  const { container, rerender } = render(<Markdown text="![a](a.png)" streaming {...props()} />)
  const first = container.querySelector('img')
  rerender(<Markdown text="![a](a.png)" streaming {...props()} />)
  rerender(<Markdown text={'![a](a.png)\n\nMore.'} {...props()} />)
  expect(container.textContent).toContain('More.')
  expect(container.querySelector('img')).toBe(first)
})

const LINES = [
  'Here it is!',
  '![the page (new)](out/a.png)',
  '![two](my shot (1).png "Title")',
  '![three](<b c.png>) and [![four](d.png)](https://example.com)',
  'Done.',
]
/** One beginning of a reply that is being written, against the whole of it. */
function atEach(text: string, ends: Iterable<number>) {
  const whole = new Set(asked(draw(text).container))
  cleanup()
  for (const end of ends) {
    const shown = text.slice(0, end)
    const { container } = draw(shown, true)
    expect(container.textContent, shown).not.toMatch(/!\[|\]\(|\.png/)
    for (const src of asked(container)) expect(whole, shown).toContain(src)
    cleanup()
  }
  return whole.size
}
test('at no sign of a reply that is being written does a half picture show', () => {
  const text = LINES.join('\n\n')
  expect(
    atEach(
      text,
      Array.from(text, (_, n) => n + 1),
    ),
  ).toBe(4)
  const some = fc.shuffledSubarray(LINES, { minLength: 1 })
  fc.assert(
    fc.property(
      some,
      fc.constantFrom(' ', '\n', '\n\n'),
      fc.array(fc.nat(200), { maxLength: 5 }),
      (lines, between, ends) => {
        atEach(lines.join(between), ends)
      },
    ),
  )
})

test('code that is being written keeps what looks like a picture', () => {
  for (const text of ['Write `![a](b', '```md\n![a](b', 'Done ![a](b.png) now', 'Nothing here!'])
    expect(withoutHalfPicture(text)).toBe(text)
  expect(withoutHalfPicture('One\n![a](b')).toBe('One\n')
})
