import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { Markdown } from './Markdown.tsx'

// RT.U1-11: what the sample chats showed.
afterEach(cleanup)
const builder = { agentId: 'builder', agentIds: ['builder'] }

test('a picture of the agent’s own folder is drawn by Score; any other address is only named', () => {
  const { container } = render(
    <Markdown
      text={
        '![chart](workspace://out/a%20b.png)\n\n![logo](https://example.com/x.png)\n\n![page](workspace://x.html)\n\n![inline](data:image/png;base64,AA)'
      }
      workspace={builder}
    />,
  )
  const pictures = [...container.querySelectorAll('img')]
  expect(pictures.map((picture) => picture.getAttribute('src'))).toEqual([
    '/api/agents/builder/workspace/file?path=out%2Fa%20b.png',
  ])
  for (const words of ['logo', 'page', 'inline']) expect(screen.getByText(words)).toBeTruthy()
  fireEvent.error(pictures[0]!)
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText('chart')).toBeTruthy()
})

// Bug 291: a refused address left a link to the app itself.
test('a link that may not be followed is only its words', () => {
  const { container } = render(
    <Markdown text="[run me](javascript:alert(1)) and [ok](https://example.com)" />,
  )
  expect([...container.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['ok'])
  expect(screen.getByText('run me')).toBeTruthy()
})

// Bug 292: a footnote's mark opened Score again in a new tab.
test('a footnote’s mark goes to its note in the same message, and back', () => {
  const text = 'One.[^1]\n\n[^1]: The note.'
  const { container } = render(
    <>
      <Markdown text={text} />
      <Markdown text={text} />
    </>,
  )
  const second = container.querySelectorAll('.chat-md')[1]!
  const [mark, back] = [...second.querySelectorAll('a')]
  expect(mark!.getAttribute('target')).toBeNull()
  fireEvent.click(mark!)
  expect(document.activeElement).toBe(back)
  fireEvent.click(back!)
  expect(document.activeElement).toBe(mark)
})

test('each block takes its direction from its own words; code never does', () => {
  const { container } = render(<Markdown text={'مرحبا\n\n- قائمة\n\n```ts\nlet a = 1\n```'} />)
  expect(container.querySelector('p')!.getAttribute('dir')).toBe('auto')
  expect(container.querySelector('ul')!.getAttribute('dir')).toBe('auto')
  expect(container.querySelector('figure')!.getAttribute('dir')).toBe('ltr')
})
