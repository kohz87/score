import type { AgentSummary, Message } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, refusal, serve } from '../../bold/providers/providers-test-utils.tsx'
import { agents, makeMessage, renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { RoomFilesContext, type RoomFiles } from './message-files.ts'
import { MessageItem } from './MessageItem.tsx'
import { playFrame } from './played-frame.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PAGE = '<title>Pricing</title><h1>Pricing</h1>'
const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``
const files = {
  names: {
    subscribe: () => () => undefined,
    pathOf: (_: string, name: string) => name,
    folderOf: () => undefined,
    show: () => () => undefined,
  },
  linkFor: (_, { agentId, path }) => `/b?work=file&file=${agentId}/${path}`,
  typedLink: (messageId, block) => `/b?work=typed&file=${messageId}/${block}`,
  partLink: () => null,
  prepare: () => Promise.resolve(),
  placeNow: () => null,
} satisfies RoomFiles
const people: AgentSummary[] = agents.map((agent) => ({ ...agent, engine: 'score' }))

const reply = (text: string, over: Partial<Message> = {}) =>
  makeMessage({
    ...{ id: 'm1', author: { kind: 'agent', agentId: 'builder', name: 'builder' } },
    ...{ parts: [{ kind: 'text', text }], ...over },
  })
const item = (message: Message) => (
  <RoomFilesContext value={files}>
    <MessageItem message={message} agents={people} />
  </RoomFilesContext>
)
const answer = (code: string) => () =>
  Response.json({
    ...{ messageId: 'm1', block: 1, agentId: 'builder', kind: 'page', title: 'Pricing', code },
  })
const BLOCK = 'GET messages/m1/blocks/1'

test('nothing runs before Preview is pressed; then the page is the server’s, in a frame of its own (RT.U1-21c)', async () => {
  const { sent } = serve({ [BLOCK]: answer(PAGE) })
  const { container } = renderInRoom(item(reply(`Here:\n\n${fence('html', PAGE)}`)))
  expect(container.querySelector('iframe')).toBeNull()
  expect(sent).toEqual([])
  fireEvent.click(button('Preview'))
  const frame = await screen.findByTitle('Page by builder · Pricing')
  expect(frame.getAttribute('src')).toBe('/api/messages/m1/blocks/1?view=page&scripts=1')
  // Never with an origin of Score's, and never a page made here.
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.hasAttribute('srcdoc')).toBe(false)
  expect(container.querySelector('.chat-code pre')).toBeNull()
  expect(screen.getByRole('link', { name: 'Open larger' }).getAttribute('href')).toBe(
    '/b?work=typed&file=m1/1',
  )
  fireEvent.click(button('Code'))
  expect(container.querySelector('iframe')).toBeNull()
  expect(container.querySelector('.chat-code pre')!.textContent).toBe(PAGE)
})

test('a message that is another one now, or gone, shows no page', async () => {
  serve({ [BLOCK]: answer('<p>Another</p>') })
  const one = renderInRoom(item(reply(fence('html', PAGE))))
  fireEvent.click(button('Preview'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/has changed/)
  expect(one.container.querySelector('iframe')).toBeNull()
  one.unmount()
  serve({ [BLOCK]: () => refusal('not_found', 404) })
  const two = renderInRoom(item(reply(fence('html', PAGE))))
  fireEvent.click(button('Preview'))
  await waitFor(() => expect(two.container.querySelector('.chat-typed-view [role]')).not.toBeNull())
  expect(two.container.querySelector('iframe')).toBeNull()
})

test('while the reply is written the buttons wait', () => {
  serve({})
  const { container } = renderInRoom(item(reply(fence('html', PAGE), { streaming: true })))
  expect(button('Preview').disabled).toBe(true)
  expect(button('Save to Files').disabled).toBe(true)
  fireEvent.click(button('Preview'))
  expect(container.querySelector('.chat-typed-view')).toBeNull()
})

test('a part of a drawing is a picture when asked; other code has no Preview', async () => {
  const svg = '<!-- a part --><g><script>x</script></g>'
  const { sent } = serve({})
  const { container } = renderInRoom(
    item(reply(`${fence('svg', svg)}\n\n${fence('css', 'a{}')}\n\n${fence('bash', 'ls')}`)),
  )
  fireEvent.click(button('Preview'))
  const inside = screen.getByRole('img', { name: 'Drawing by builder' }).querySelector('iframe')!
  expect((await playFrame(inside, { now: true })).hello).toBe(svg)
  expect(container.querySelectorAll('iframe')).toHaveLength(1)
  expect(sent).toEqual([])
  // The stylesheet can be saved, the shell line neither shown nor saved.
  expect(screen.getAllByRole('button', { name: 'Save to Files' })).toHaveLength(2)
  expect(screen.queryAllByRole('button', { name: 'Preview' })).toHaveLength(0)
})

test('one’s own page can be looked at; there is no agent to save it for', () => {
  serve({})
  renderInRoom(item(reply(fence('html', PAGE), { author: { kind: 'you' } })))
  expect(button('Preview').disabled).toBe(false)
  expect(screen.queryByRole('button', { name: 'Save to Files' })).toBeNull()
})

const WORKSPACE = 'GET agents/builder/workspace'
const FILE = 'PUT agents/builder/workspace/file'
const folder = {
  agentId: 'builder',
  root: '/data/builder',
  source: 'cwd',
  available: true,
  reason: null,
}

test('a block is saved as a new file under the name the person gives it, never over another (RT.U1-21e)', async () => {
  const taken = [() => refusal('exists'), () => refusal('not_a_file', 400)]
  const asked: string[] = []
  const { by } = serve({
    [WORKSPACE]: () => Response.json(folder),
    [FILE]: () => taken.shift()?.() ?? Response.json({ etag: 'e', size: 1 }),
  })
  const plain = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') asked.push(String(input))
    return plain(input, init)
  })
  renderInRoom(item(reply(fence('html', PAGE))))
  fireEvent.click(button('Save to Files'))
  await screen.findByLabelText('Name')
  expect(field('Name').value).toBe('pricing.html')
  fireEvent.change(field('Name'), { target: { value: ' site/index.html ' } })
  fireEvent.click(button('Save'))
  const saved = await screen.findByRole('link', { name: 'site/index-3.html' })
  expect(saved.getAttribute('href')).toBe('/b?work=file&file=builder/site/index-3.html')
  expect(by('PUT').map(({ body }) => body)).toEqual(
    Array.from({ length: 3 }, () => ({ content: PAGE, etag: null })),
  )
  expect(asked.map((url) => new URL(url, 'http://x').searchParams.get('path'))).toEqual([
    ...['site/index.html', 'site/index-2.html', 'site/index-3.html'],
  ])
  expect(new URL(asked[0]!, 'http://x').searchParams.get('root')).toBe('/data/builder')
})

test('a refusal is said, and the name stays to be changed', async () => {
  const { by } = serve({
    [WORKSPACE]: () => Response.json(folder),
    [FILE]: () => refusal('denied', 403),
  })
  renderInRoom(item(reply(fence('json', '{}'))))
  fireEvent.click(button('Save to Files'))
  await screen.findByLabelText('Name')
  fireEvent.change(field('Name'), { target: { value: '.hidden' } })
  fireEvent.keyDown(field('Name'), { key: 'Enter' })
  expect((await screen.findByRole('alert')).textContent).toMatch(/\w/)
  expect(by('PUT')).toHaveLength(1)
  expect(field('Name').value).toBe('.hidden')
})

test('without a folder it is made first, and then the block can be saved', async () => {
  let made = false
  const profile = {
    ...{ id: 'builder', name: 'builder', role: '', effort: null, fallbacks: [] },
    persona: { text: '', revision: 0 },
    instructions: { text: '', revision: 0 },
    model: { providerId: 'demo', model: 'small' },
    ...{ sandbox: 'docker', network: false, workspace: null, screen: false },
    webSearch: true,
  }
  const { by } = serve({
    [WORKSPACE]: () =>
      Response.json(
        made ? folder : { ...folder, root: null, source: null, available: false, reason: 'None.' },
      ),
    'GET agents/builder/profile': () => Response.json(profile),
    'POST agents/builder/profile/workspace': () => {
      made = true
      return Response.json({ ...profile, workspace: '/data/builder' })
    },
  })
  renderInRoom(item(reply(fence('html', PAGE))))
  fireEvent.click(button('Save to Files'))
  const offer = await screen.findByRole('region', { name: 'Make a folder' })
  expect(offer.textContent).toMatch(/builder has no folder, so it can’t save files/)
  fireEvent.click(within(offer).getByRole('button', { name: 'Make a folder' }))
  await screen.findByLabelText('Name')
  expect(by('POST').map(({ body }) => body)).toEqual([{}])
})
