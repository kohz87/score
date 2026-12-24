import type { McpServer, McpTool, RunMcpToolsRequest } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { readingNote, readingTools } from './connector-model.ts'
import { useConnectors } from './connector-queries.ts'
import { ConnectorTools } from './ConnectorTools.tsx'

// Many reading tools let run in one step (RT.U3-16): by name, ticked by the person, with the password once.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const digest = (letter: string) => letter.repeat(64)
const tool = (
  name: string,
  saysReadOnly: boolean | null,
  over: Partial<McpTool> = {},
): McpTool => ({
  ...{ name, description: '', digest: digest('a'), level: 'ask', changed: false, gone: false },
  saysReadOnly,
  ...over,
})
const server = (tools: McpTool[]): McpServer => ({
  ...{ id: 'portal', label: 'Portal', url: 'https://mcp.example.com/mcp', local: false },
  ...{ auth: 'none', headerName: null, hasSecret: false, agentIds: [], tools },
})
const TOOLS = [
  tool('list_users', true),
  tool('get_user', true),
  tool('find', null),
  tool('delete_user', false),
]
function open(answer: (body: RunMcpToolsRequest) => Response) {
  const calls = serve({
    'GET mcp-servers': () => Response.json({ items: [server(TOOLS)] }),
    'PUT mcp-servers/portal/tools': (body) => answer(body as RunMcpToolsRequest),
  })
  function Page() {
    const { data } = useConnectors()
    return data?.[0] ? <ConnectorTools server={data[0]} /> : null
  }
  renderInRoom(<Page />)
  return calls
}
const ran = (names: string[]) =>
  server(TOOLS.map((one) => (names.includes(one.name) ? { ...one, level: 'run' } : one)))

test('nothing is ticked by itself; the chosen ones run after one password', async () => {
  const { by } = open(({ tools }) => Response.json(ran(tools.map(({ name }) => name))))
  fireEvent.click(await screen.findByRole('button', { name: 'Let several reading tools run' }))
  const form = within(screen.getByRole('form', { name: 'Let reading tools run without asking' }))
  const boxes = form.getAllByRole<HTMLInputElement>('checkbox')
  expect(boxes.map((box) => box.checked)).toEqual([false, false, false])
  expect(form.getAllByText(/^(list_users|get_user|find)$/)).toHaveLength(3)
  expect(form.queryByText('delete_user')).toBeNull()
  expect(form.getAllByText('The server says it only reads. Score can’t check that.')).toHaveLength(
    2,
  )
  expect(form.getByText('The server doesn’t say whether it only reads.')).toBeDefined()
  fireEvent.change(field('Security password'), { target: { value: 'secret' } })
  expect(button('Let them run').disabled).toBe(true)
  fireEvent.click(form.getByRole('button', { name: 'Tick the 2 the server says only read' }))
  expect(boxes.map((box) => box.checked)).toEqual([true, true, false])
  fireEvent.click(boxes[1]!)
  fireEvent.click(button('Let this one run'))
  await waitFor(() => expect(screen.queryByLabelText('Security password')).toBeNull())
  expect(by('PUT').map(({ body }) => body)).toEqual([
    { tools: [{ name: 'list_users', digest: digest('a') }], password: 'secret' },
  ])
  expect(field('What list_users may do').value).toBe('run')
  expect(field('What get_user may do').value).toBe('ask')
})

test('when one changed meanwhile nothing is set, the new list is shown and its tick is gone', async () => {
  const newer = server([{ ...TOOLS[0]!, digest: digest('b') }, ...TOOLS.slice(1)])
  open(() => refusal('conflict', 409, newer))
  fireEvent.click(await screen.findByRole('button', { name: 'Let several reading tools run' }))
  fireEvent.click(button('Tick the 2 the server says only read'))
  fireEvent.change(field('Security password'), { target: { value: 'secret' } })
  fireEvent.click(button('Let these 2 run'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/nothing was set/)
  const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
  expect(boxes.map((box) => box.checked)).toEqual([false, true, false])
  expect(field('Security password').value).toBe('')
})

test('one that the server says changes things, runs already or is gone is never offered', () => {
  const any = fc.record({
    name: fc.string({ minLength: 1, maxLength: 5 }),
    level: fc.constantFrom('run' as const, 'ask' as const, 'off' as const),
    ...{ gone: fc.boolean(), changed: fc.boolean() },
    saysReadOnly: fc.constantFrom(true, false, null),
  })
  fc.assert(
    fc.property(fc.array(any, { maxLength: 12 }), (made) => {
      const tools = made.map((one) => tool(one.name, one.saysReadOnly, one))
      const offered = readingTools(tools)
      expect(new Set(offered)).toEqual(
        new Set(tools.filter((t) => !t.gone && t.level !== 'run' && t.saysReadOnly !== false)),
      )
      for (const one of offered) {
        expect(readingNote(one)).not.toMatch(/\bsafe|trusted|harmless/i)
        expect(/only reads/.test(readingNote(one))).toBe(true)
        if (one.changed) expect(readingNote(one)).toMatch(/^Changed since/)
      }
    }),
  )
})
