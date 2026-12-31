import type { MessagePart } from '@score/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  currentStep,
  firstWords,
  runTrouble,
  startsOpen,
  STEP_CAP,
  stepRuns,
  stepSays,
  stepVerb,
  type StepEnd,
} from './step-model.ts'

type ToolStatus = 'running' | 'ok' | 'error'

function tool(name: string, status: ToolStatus = 'ok'): MessagePart {
  return { kind: 'tool', tool: name, args: '', result: null, status }
}

const text: MessagePart = { kind: 'text', text: 'hello' }
const thinking: MessagePart = { kind: 'thinking', text: '' }

describe('stepVerb', () => {
  test('maps each verb group, ignoring case', () => {
    expect(stepVerb('read')).toBe('Read')
    expect(stepVerb('read_file')).toBe('Read')
    expect(stepVerb('View')).toBe('Read')
    expect(stepVerb('MultiEdit')).toBe('Edit')
    expect(stepVerb('apply_patch')).toBe('Edit')
    expect(stepVerb('write_file')).toBe('Write')
    expect(stepVerb('Bash')).toBe('Command')
    expect(stepVerb('terminal')).toBe('Command')
    expect(stepVerb('grep')).toBe('Search')
    expect(stepVerb('search_files')).toBe('Search')
    expect(stepVerb('WebSearch')).toBe('Web')
    expect(stepVerb('webfetch')).toBe('Web')
    expect(stepVerb('Task')).toBe('Agent')
    expect(stepVerb('agent')).toBe('Agent')
  })

  test('judges a namespaced tool by the part after the last double underscore', () => {
    expect(stepVerb('mcp__files__read')).toBe('Read')
    expect(stepVerb('mcp__shell__bash')).toBe('Command')
  })

  test('names any other tool from its cut name, with separators as spaces', () => {
    expect(stepVerb('list_branches')).toBe('List branches')
    expect(stepVerb('deploy-site')).toBe('Deploy site')
  })

  test('an empty or blank name reads as Step', () => {
    expect(stepVerb('')).toBe('Step')
    expect(stepVerb('___')).toBe('Step')
    expect(stepVerb('foo__')).toBe('Step')
  })
})

const none = new Set<MessagePart>()

describe('stepRuns', () => {
  test('thoughts and steps up to the next text are one run, in their order', () => {
    const parts = [text, thinking, tool('read'), tool('grep'), thinking, text, tool('bash')]
    expect(stepRuns(parts, none, false)).toEqual([
      { members: [1, 2, 3, 4], steps: 2, working: false, open: false, cut: false },
      { members: [6], steps: 1, working: false, open: false, cut: false },
    ])
  })

  test('a hidden part neither appears nor breaks a run', () => {
    const hidden = [tool('edit'), { ...text }]
    const runs = stepRuns([tool('read'), ...hidden, tool('grep')], new Set(hidden), false)
    expect(runs.map((run) => run.members)).toEqual([[0, 3]])
  })

  test('a run works while a step runs or while nothing has followed it, and only in a live reply', () => {
    const working = (parts: MessagePart[], live: boolean) =>
      stepRuns(parts, none, live).map((run) => run.working)
    expect(working([tool('read', 'running'), text], true)).toEqual([true])
    expect(working([tool('read')], true)).toEqual([true])
    expect(working([tool('read'), text], true)).toEqual([false])
    expect(working([tool('read', 'running')], false)).toEqual([false])
  })

  test('up to three steps stand open while the reply is written, also between two steps after words', () => {
    const opens = (parts: MessagePart[], live: boolean) =>
      stepRuns(parts, none, live).map(startsOpen)
    const three = [tool('a'), thinking, tool('b'), tool('c')]
    expect(opens(three, true)).toEqual([true])
    expect(opens([...three, text], true)).toEqual([true])
    expect(opens([...three, tool('d')], true)).toEqual([false])
    expect(opens([...three, text, tool('d')], true)).toEqual([false, true])
    expect(opens(three, false)).toEqual([false])
  })

  test('an empty list gives no runs', () => {
    expect(stepRuns([], none, true)).toEqual([])
  })
})

test('the line says what the agent is at, and nothing when the cap left it out', () => {
  const now = (parts: MessagePart[]) =>
    currentStep(parts, stepRuns(parts, none, true)[0]!, (id) => id)
  const running = { ...tool('bash', 'running'), args: 'pnpm  test\n--run' } as MessagePart
  expect(now([running, tool('read')])).toBe('Command pnpm test --run')
  expect(now([tool('read')])).toBe('Read read')
  expect(now([tool('read'), thinking])).toBe('Thinking…')
  expect(now(Array.from({ length: STEP_CAP }, () => tool('read')))).toBeNull()
})

test('the first words of a thought leave its marks out', () => {
  expect(firstWords('\n**Checking the page**\n\nIt has…')).toBe('Checking the page')
  expect(firstWords('## `size` is wrong')).toBe('size is wrong')
  expect(firstWords('…')).toBe('')
})

test('property: the line counts every step that did not end well, once', () => {
  const ends = fc.constantFrom<StepEnd>('running', 'ok', 'error', 'unknown', 'refused')
  fc.assert(
    fc.property(fc.array(ends), (all) => {
      const said = [...(runTrouble(all) ?? '').matchAll(/\d+/g)].reduce(
        (n, [d]) => n + Number(d),
        0,
      )
      expect(said).toBe(all.filter((end) => end !== 'ok' && end !== 'running').length)
      expect(runTrouble(all)).not.toBe('')
    }),
  )
})

const partArb: fc.Arbitrary<MessagePart> = fc.oneof(
  fc.constant(null).map((): MessagePart => ({ ...text })),
  fc.constant(null).map((): MessagePart => ({ ...thinking })),
  fc
    .tuple(fc.string({ maxLength: 20 }), fc.constantFrom<ToolStatus>('running', 'ok', 'error'))
    .map(([name, status]) => tool(name, status)),
)

type Case = { parts: MessagePart[]; hidden: Set<MessagePart>; live: boolean }

const caseArb: fc.Arbitrary<Case> = fc.array(partArb, { maxLength: 30 }).chain((parts) =>
  fc
    .tuple(
      fc.array(fc.boolean(), { minLength: parts.length, maxLength: parts.length }),
      fc.boolean(),
    )
    .map(([picks, live]) => ({
      parts,
      hidden: new Set(parts.filter((_, i) => picks[i])),
      live,
    })),
)

/** The drawn thoughts and calls, read as runs, computed without stepRuns. */
function expectedRuns({ parts, hidden }: Case): number[][] {
  const runs: number[][] = []
  let run: number[] = []
  parts.forEach((part, index) => {
    if (hidden.has(part)) return
    if (part.kind !== 'text') {
      run.push(index)
      return
    }
    if (run.length > 0) runs.push(run)
    run = []
  })
  if (run.length > 0) runs.push(run)
  return runs
}

const isStep = (c: Case) => (index: number) => c.parts[index]!.kind === 'tool'

describe('stepRuns properties', () => {
  test('every drawn thought and step stands in exactly one run, in order, and its steps are counted', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const runs = stepRuns(c.parts, c.hidden, c.live)
        const expected = expectedRuns(c)
        expect(runs.map((run) => run.members)).toEqual(expected)
        expect(runs.map((run) => run.steps)).toEqual(
          expected.map((run) => run.filter(isStep(c)).length),
        )
      }),
      { numRuns: 150 },
    )
  })

  test('with live false nothing works and nothing stands open', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        for (const run of stepRuns(c.parts, c.hidden, false))
          expect([run.working, run.open, startsOpen(run)]).toEqual([false, false, false])
      }),
      { numRuns: 150 },
    )
  })

  test('a live run works exactly when one of its calls does or nothing was drawn after it', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        fc.pre(c.parts.filter((part) => part.kind === 'tool').length < STEP_CAP)
        const drawn = c.parts.findLastIndex((part) => !c.hidden.has(part))
        for (const run of stepRuns(c.parts, c.hidden, true)) {
          const running = run.members.some((i) => {
            const part = c.parts[i]!
            return part.kind === 'tool' && part.status === 'running'
          })
          expect(run.working).toBe(running || run.members.at(-1) === drawn)
        }
      }),
      { numRuns: 150 },
    )
  })

  test('stepVerb never returns an empty string', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.string({ unit: 'grapheme' }),
          fc.constantFrom('', '_', '__', '-', ' '),
        ),
        (name) => {
          expect(stepVerb(name).length).toBeGreaterThan(0)
        },
      ),
      { numRuns: 150 },
    )
  })
})

// Mostly calls, so both sides of the cap come up.
const cappedArb = fc
  .array(
    fc.tuple(
      fc.oneof(
        { weight: 9, arbitrary: fc.constant(null).map(() => tool('read')) },
        { weight: 1, arbitrary: fc.constantFrom(thinking, text).map((part) => ({ ...part })) },
      ),
      fc.boolean(),
    ),
    { minLength: 20, maxLength: 45, size: 'max' },
  )
  .map((rows) => ({
    parts: rows.map(([part]) => part),
    hidden: new Set(rows.filter(([, hide]) => hide).map(([part]) => part)),
    live: false,
  }))

test('property: from the cap on, counting hidden calls, the cut run is the last drawn one with a step', () => {
  fc.assert(
    fc.property(cappedArb, (c) => {
      const all = c.parts.filter((part) => part.kind === 'tool').length
      const last = expectedRuns(c).findLast((run) => run.some(isStep(c)))
      const cut = stepRuns(c.parts, c.hidden, false).filter((run) => run.cut)
      expect(cut.map((run) => run.members)).toEqual(all < STEP_CAP || !last ? [] : [last])
    }),
    { numRuns: 150 },
  )
})

test('what a coding agent does with its notes reads as one sentence; another program’s memory stays as it was', () => {
  const says = (args: string) =>
    stepSays({ kind: 'tool', callId: 'a', tool: 'memory', args, status: 'ok' } as never, () => '')
  expect(says('Remembers: Uses: tabs')).toEqual({
    ...{ verb: 'Remembers:', target: 'Uses: tabs' },
    uncut: true,
  })
  expect(says('Suggests: Uses tabs')).toEqual({
    verb: 'Suggests:',
    target: 'Uses tabs',
    uncut: true,
  })
  expect(says('Suggests to forget: Uses tabs')).toEqual({
    verb: 'Suggests to forget:',
    target: 'Uses tabs',
    uncut: true,
  })
  expect(says('{"action":"add"}')).toEqual({ verb: 'Memory', target: '{"action":"add"}' })
})
