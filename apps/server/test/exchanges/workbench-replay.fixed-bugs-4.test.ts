import fc from 'fast-check'
import { expect, test } from 'vitest'
import { unifiedDiff } from '../../src/domain/line-diff.ts'
import {
  replayWorkbench,
  type CommentEvent,
  type EditEvent,
} from '../../src/domain/exchanges/workbench-replay.ts'

// 11.6a Sonnet security review (2026-10-24): a line belongs to whoever last wrote it; ties between agents and equal
// timestamps are ordered plainly (not by ICU collation); a note moves with edits above it and is outdated once its
// line changes; replay is linear in the size of what was written.
const at = (n: number) => new Date(Date.UTC(2026, 9, 24, 10, 0, n)).toISOString()
const AGENTS = ['builder', 'reviewer', 'designer']

type Step = { agent: number; at: number; replace: number[]; insert: number[] }
const steps = fc.array(
  fc.record({
    agent: fc.integer({ min: 0, max: 2 }),
    at: fc.integer({ min: 0, max: 5 }),
    replace: fc.array(fc.nat(30), { maxLength: 2 }),
    insert: fc.array(fc.nat(30), { maxLength: 2 }),
  }),
  { minLength: 1, maxLength: 8 },
)

// Plays the steps on an independent model: unique line texts, so each line has exactly one writer.
function play(list: Step[]) {
  let counter = 0
  let model: { text: string; by: string | null }[] = []
  const text = () => model.map((l) => `${l.text}\n`).join('')
  const edits: EditEvent[] = []
  let order = 0
  list.forEach((step, index) => {
    const before = text()
    const agent = AGENTS[step.agent]!
    // The first step writes the whole file; later ones replace some lines and insert others.
    if (model.length === 0)
      model = Array.from({ length: 5 }, () => ({ text: `L${counter++}`, by: agent }))
    else {
      for (const r of step.replace)
        if (model.length) model[r % model.length] = { text: `L${counter++}`, by: agent }
      for (const i of step.insert)
        model.splice(i % (model.length + 1), 0, { text: `L${counter++}`, by: agent })
    }
    edits.push({
      kind: 'edit',
      at: at(step.at + index * 10),
      order: order++,
      agentId: agent,
      path: 'src/a.ts',
      diff: unifiedDiff(before, text()),
      language: 'typescript',
    })
  })
  return { edits, model }
}

test('after any run of edits every known line is attributed to the agent who last wrote it', () => {
  fc.assert(
    fc.property(steps, (list) => {
      const { edits, model } = play(list)
      const [file] = replayWorkbench(edits, []).files
      expect(file!.exact).toBe(true)
      expect(file!.lines.map((l) => `${l.n}:${l.text}:${l.by}`)).toEqual(
        model.map((l, i) => `${i + 1}:${l.text}:${l.by}`),
      )
    }),
  )
})

test('events given in any order replay the same, because they are ordered by time and then plainly by order', () => {
  fc.assert(
    fc.property(steps, fc.integer(), (list, seed) => {
      const { edits } = play(list)
      const shuffled = [...edits].sort(
        (a, b) => ((a.order * 2654435761 + seed) % 97) - ((b.order * 2654435761 + seed) % 97),
      )
      expect(replayWorkbench(shuffled, []).files).toEqual(replayWorkbench(edits, []).files)
    }),
  )
})

test('a note on line n follows insertions above it, and goes outdated when its line is rewritten', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 4 }), (line, added) => {
      const v1 = Array.from({ length: 5 }, (_, i) => `L${i}\n`).join('')
      const note: CommentEvent = {
        kind: 'comment',
        at: at(1),
        order: 10,
        id: 'c1',
        agentId: 'reviewer',
        path: 'src/a.ts',
        line,
        text: 'look',
        exchangeId: 'xch_1',
        action: 'send_back',
      }
      const base: EditEvent = {
        kind: 'edit',
        at: at(0),
        order: 0,
        agentId: 'builder',
        path: 'src/a.ts',
        diff: unifiedDiff('', v1),
        language: null,
      }
      const lines = v1.split('\n').slice(0, 5)
      const grown = [
        ...lines.slice(0, 0),
        ...Array.from({ length: added }, (_, i) => `N${i}`),
        ...lines,
      ]
        .map((l) => `${l}\n`)
        .join('')
      const above: EditEvent = {
        ...base,
        at: at(2),
        order: 1,
        agentId: 'reviewer',
        diff: unifiedDiff(v1, grown),
      }
      const moved = replayWorkbench([base, above], [note]).files[0]!.comments ?? []
      expect(moved[0]!.line).toBe(line + added)
      expect(moved[0]!.outdated).toBe(false)
      const rewritten = lines
        .map((l, i) => (i === line - 1 ? 'CHANGED' : l))
        .map((l) => `${l}\n`)
        .join('')
      const changed: EditEvent = { ...base, at: at(2), order: 1, diff: unifiedDiff(v1, rewritten) }
      const gone = replayWorkbench([base, changed], [note]).files[0]!.comments ?? []
      expect(gone[0]!.line).toBeNull()
      expect(gone[0]!.outdated).toBe(true)
    }),
  )
})
