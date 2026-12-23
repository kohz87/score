import { expect, test } from 'vitest'
import { fitHistory } from '../../src/runtimes/score/context.ts'
import { mcpSecrets } from '../../src/domain/mcp-servers/store.ts'
import { writeBaseline } from '../../src/domain/team-rules.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { toCallOptions } from '../../src/runtimes/score/providers/sdk-request.ts'
import { createHelpers } from '../../src/runtimes/score/sub-agents/helpers.ts'
import { pairTools, PICTURE_FOLLOWS, type ToolEntry } from '../../src/runtimes/score/tool-pairs.ts'
import type { ModelRequest, ToolCall } from '../../src/runtimes/score/types.ts'
import { buildScoreTools } from '../../src/start-server-score-tools.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { BROWSER_TOOLS, madeUpDesks, setScreen } from './browser-helpers.ts'
import {
  AT,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  realClock,
  rows,
  turnFor,
} from './engine-helpers.ts'
import { step } from './tools-loop-helpers.ts'

// Pictures of pages: on the way to the model, in the history and in Watch; and the browser as the server joins it.

engineSuite()

const FORM = 'https://form.example/'
const imagesOf = ({ messages }: Pick<ModelRequest, 'messages'>) =>
  messages.flatMap(({ parts }) => parts.flatMap((p) => (p.kind === 'image' ? [p.mediaId] : [])))
const textsOf = ({ messages }: Pick<ModelRequest, 'messages'>) =>
  messages.flatMap(({ parts }) => parts.flatMap((p) => (p.kind === 'tool_result' ? [p.text] : [])))

/** The real loop, gate, runner and tables, with a made-up desk and model. */
function joined({
  pictures,
  screen = true,
  off = true,
}: {
  pictures: boolean
  screen?: boolean
  off?: boolean
}) {
  const made = copyOf()
  setScreen(made, 'builder', screen)
  if (off)
    made.db.tx((sqlite) => writeBaseline(sqlite, { mode: 'off', never: [], goAhead: [] }, AT))
  const errors: unknown[] = []
  const onError = (error: unknown) => void errors.push(error)
  const priceCall = () => ({ kind: 'reported' as const, usd: 0, priceVersion: null })
  const helpers = createHelpers({ ...made, clock: realClock, priceCall, onError })
  const desks = madeUpDesks()
  const kept: Uint8Array[] = []
  const tools = buildScoreTools({
    ...{ ...made, clock: realClock, home: '/nowhere', fake: true, installationId: null },
    ...{ policy: defaultRootPolicy(['/nowhere']), helpers, onError, onNote: () => undefined },
    secrets: mcpSecrets(() => {
      throw new Error('No secret here')
    }),
    media: {
      store: (bytes: Uint8Array) => ({
        ...{ mediaId: `media-${kept.push(bytes)}`, size: bytes.length },
        contentType: 'image/png' as const,
      }),
    },
    desks(questions) {
      desks.join(questions)
      return desks.part
    },
  })
  const asked: ModelRequest[] = []
  const run = async (
    script: (n: number, request: ModelRequest) => FakeStep[],
    status = 'completed',
    began: (stop: () => void) => void = () => undefined,
  ) => {
    const { engine, errors: failed } = engineOn(made, {
      runTurn: (spec, deps) =>
        runTurn(
          { ...spec, targets: spec.targets.map((target) => ({ ...target, pictures })) },
          deps,
        ),
      tools: (hooks) => tools.engineTools(hooks),
      scripts(request) {
        asked.push(request)
        return script(asked.length, request)
      },
    })
    let runId = ''
    began(() => void engine.stopRun({ agentId: 'builder', runId }))
    ;({ runId } = await engine.startRun(turnFor(made.db)))
    const row = await ended(made.db, runId)
    expect([errors, failed]).toEqual([[], []])
    expect(row['status']).toBe(status)
    return runId
  }
  return {
    ...{ made, desks, tools, asked, kept, run },
    offered: () => asked[0]!.tools.map((t) => t.name),
  }
}
const call = (n: number, name: string, args: object = {}): ToolCall => ({
  callId: `v${n}`,
  name,
  args,
})

test('the tools are offered with the switch on, and `browser_look` to a model that takes pictures', async () => {
  for (const [pictures, screen, unready, wanted] of [
    [true, true, null, [...BROWSER_TOOLS]],
    [false, true, null, BROWSER_TOOLS.filter((name) => name !== 'browser_look')],
    [true, false, null, []],
    [true, true, 'No box here.', []],
  ] as const) {
    const world = joined({ pictures, screen })
    world.desks.state.unready = unready
    await world.run(() => step('Done.'))
    expect(world.offered().filter((name) => name.startsWith('browser_'))).toEqual(wanted)
  }
})

test('a picture goes with the next request, stays in the history and is a picture of Watch', async () => {
  const world = joined({ pictures: true })
  const runId = await world.run((n) => {
    if (n === 1) return step('', call(1, 'browser_open', { url: FORM }))
    if (n <= 5) return step('', call(n, 'browser_look'))
    return step('Done.')
  })
  expect(world.kept).toHaveLength(4)
  expect(world.asked.map(imagesOf)).toEqual([
    [],
    [],
    ['media-1'],
    ['media-1', 'media-2'],
    ['media-1', 'media-2', 'media-3'],
    // Never more than three: the oldest is named only.
    ['media-2', 'media-3', 'media-4'],
  ])
  const last = textsOf(world.asked[5]!)
  expect(last[1]).toMatch(/\[picture\]$/)
  expect(last[2]!.endsWith(PICTURE_FOLLOWS)).toBe(true)
  const frames = rows(
    world.made.db,
    'SELECT * FROM watch_frames WHERE run_id = ? ORDER BY seq',
    runId,
  )
  expect(frames.map((frame) => frame['surface'])).toEqual(Array(5).fill('browser'))
  expect(frames.map((frame) => String(frame['payload'])).join()).toContain('/api/media/media-4')
  expect(String(frames[0]!['payload'])).toContain(FORM)
  // The agent lost its screen: its desk stops.
  world.tools.endScreen('builder')
  expect(world.desks.stopped).toEqual(['builder'])
})

test('Stop while a page opens: what the site got isn’t known; for a reading nothing left', async () => {
  for (const [name, args, state] of [
    ['browser_open', { url: FORM }, 'unknown'],
    ['browser_act', { do: 'back' }, 'unknown'],
    ['browser_read', {}, 'error'],
  ] as const) {
    const world = joined({ pictures: false })
    const runId = await world.run(
      () => step('', call(1, name, args)),
      'cancelled',
      (stop) => {
        world.desks.part.open = (_, __, signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true })
            stop()
          })
      },
    )
    const [tool] = rows(world.made.db, 'SELECT * FROM score_tool_runs WHERE run_id = ?', runId)
    expect([name, tool!['state']]).toEqual([name, state])
  }
})

const looks = (count: number, turnId = 't1'): ToolEntry[] => [
  { seq: 0, turnId, role: 'user', text: 'Look' },
  ...Array.from({ length: count }, (_, i): ToolEntry[] => [
    {
      ...{ seq: 2 * i + 1, turnId, role: 'assistant', text: '' },
      calls: [{ callId: `c${i}`, name: 'browser_look', args: {}, started: true }],
    },
    {
      ...{ seq: 2 * i + 2, turnId, role: 'tool', text: '' },
      results: [
        { callId: `c${i}`, ok: true, text: `Page ${i}\n${PICTURE_FOLLOWS}`, picture: `m${i}` },
      ],
    },
  ]).flat(),
]

test('a model without pictures gets their place only, whoever took them', () => {
  const messages = pairTools(looks(2))
  expect(imagesOf({ messages })).toEqual([])
  expect(textsOf({ messages })).toEqual(['Page 0\n[picture]', 'Page 1\n[picture]'])
})

test('a picture counts against the window, and old results still go first', () => {
  const [input, ...steps] = looks(6)
  const fit = (windowTokens: number) =>
    fitHistory({
      ...{ history: [], input: input!.text, steps, windowTokens, drop: 'none' },
      ...{ system: 'S', maxOutputTokens: 100, pictures: true },
    } as Parameters<typeof fitHistory>[0])
  expect(imagesOf(fit(100_000))).toEqual(['m3', 'm4', 'm5'])
  expect(textsOf(fit(100_000)).join()).not.toContain('left out')
  expect(fit(3000).tooBig).toBe(true)
})

test('a request holds the bytes of a picture, or says that it is gone', () => {
  const png = Uint8Array.of(137, 80, 78, 71)
  const request = {
    ...{ model: 'm', system: 'S', messages: pairTools(looks(1), { pictures: true }) },
    ...{ tools: [], maxOutputTokens: 100, effort: null, replay: null },
    signal: new AbortController().signal,
  } as unknown as ModelRequest
  const adapter: Parameters<typeof toCallOptions>[1] = { efforts: [], options: () => ({}) }
  const prompt = (read: Parameters<typeof toCallOptions>[3]) =>
    toCallOptions(request, adapter, 'p', read).prompt.at(-1)
  expect(prompt((id) => (id === 'm0' ? { bytes: png, contentType: 'image/png' } : null))).toEqual({
    role: 'user',
    content: [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: png } }],
  })
  for (const read of [() => null, () => ({ bytes: png, contentType: 'application/pdf' })])
    expect(prompt(read)).toMatchObject({ role: 'user', content: [{ type: 'text' }] })
})
