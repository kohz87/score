import type { MessagePart } from '@score/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { cutRunHead, STEP_CAP, stepPlaces, stepVerb } from './step-model.ts'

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

describe('stepPlaces', () => {
  test('one run of three calls has one head and one tail', () => {
    const parts = [text, tool('read'), tool('grep'), tool('bash')]
    const places = stepPlaces(parts, new Set(), false)
    expect([...places.keys()]).toEqual([1, 2, 3])
    expect(places.get(1)).toEqual({ first: true, last: false, count: 3, running: false })
    expect(places.get(2)).toEqual({ first: false, last: false, count: 3, running: false })
    expect(places.get(3)).toEqual({ first: false, last: true, count: 3, running: false })
  })

  test('a text part between calls starts a new run', () => {
    const parts = [tool('read'), text, tool('read')]
    const places = stepPlaces(parts, new Set(), false)
    expect(places.get(0)).toEqual({ first: true, last: true, count: 1, running: false })
    expect(places.get(2)).toEqual({ first: true, last: true, count: 1, running: false })
  })

  test('a hidden part neither appears nor breaks a run', () => {
    const hiddenCall = tool('edit')
    const parts = [tool('read'), hiddenCall, thinking, tool('grep')]
    const places = stepPlaces(parts, new Set<MessagePart>([hiddenCall, thinking]), false)
    expect([...places.keys()]).toEqual([0, 3])
    expect(places.get(0)?.count).toBe(2)
    expect(places.get(3)).toEqual({ first: false, last: true, count: 2, running: false })
  })

  test('a run is running only while the message streams', () => {
    const parts = [tool('read', 'running'), tool('grep', 'ok')]
    expect(stepPlaces(parts, new Set(), true).get(0)?.running).toBe(true)
    expect(stepPlaces(parts, new Set(), false).get(0)?.running).toBe(false)
  })

  test('an empty list gives no places', () => {
    expect(stepPlaces([], new Set(), true).size).toBe(0)
  })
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

/** The drawn tool calls, read as runs, computed without stepPlaces. */
function expectedRuns({ parts, hidden }: Case): number[][] {
  const runs: number[][] = []
  let run: number[] = []
  parts.forEach((part, index) => {
    if (hidden.has(part)) return
    if (part.kind === 'tool') {
      run.push(index)
      return
    }
    if (run.length > 0) runs.push(run)
    run = []
  })
  if (run.length > 0) runs.push(run)
  return runs
}

describe('stepPlaces properties', () => {
  test('keys are exactly the drawn tool calls, and each run has one head and one tail with its length', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const places = stepPlaces(c.parts, c.hidden, c.live)
        const runs = expectedRuns(c)
        const drawn = runs.flat().sort((a, b) => a - b)
        expect([...places.keys()].sort((a, b) => a - b)).toEqual(drawn)
        for (const run of runs) {
          const heads = run.filter((i) => places.get(i)?.first)
          const tails = run.filter((i) => places.get(i)?.last)
          expect(heads).toEqual([run[0]])
          expect(tails).toEqual([run[run.length - 1]])
          for (const i of run) expect(places.get(i)?.count).toBe(run.length)
        }
      }),
      { numRuns: 150 },
    )
  })

  test('with live false nothing is running', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const places = stepPlaces(c.parts, c.hidden, false)
        for (const place of places.values()) expect(place.running).toBe(false)
      }),
      { numRuns: 150 },
    )
  })

  test('a live run is running exactly when one of its calls is', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const places = stepPlaces(c.parts, c.hidden, true)
        for (const run of expectedRuns(c)) {
          const running = run.some((i) => {
            const part = c.parts[i]!
            return part.kind === 'tool' && part.status === 'running'
          })
          for (const i of run) expect(places.get(i)?.running).toBe(running)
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
        { weight: 1, arbitrary: fc.constant(null).map((): MessagePart => ({ ...thinking })) },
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

test('property: from the cap on, counting hidden calls, the cut run is the last drawn one', () => {
  fc.assert(
    fc.property(cappedArb, (c) => {
      const all = c.parts.filter((part) => part.kind === 'tool').length
      const last = expectedRuns(c).at(-1)?.[0] ?? null
      expect(cutRunHead(c.parts, stepPlaces(c.parts, c.hidden, false))).toBe(
        all < STEP_CAP ? null : last,
      )
    }),
    { numRuns: 150 },
  )
})
