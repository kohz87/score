import fs from 'node:fs'
import path from 'node:path'
import type { CodeRunChanges, CodeRunDiff } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createRunChanges } from '../../src/code/run-changes.ts'
import { linesOfDiff } from '../../src/code/run-compare.ts'
import { createRunTexts } from '../../src/code/run-texts.ts'
import { editorFramesFromTool } from '../../src/domain/watch-diff.ts'
import { unifiedDiff } from '../../src/domain/line-diff.ts'
import { filesIn, madeUpKey } from '../score/files-helpers.ts'
import { changesPlace } from './changes-helpers.ts'
import { copiesIn, quickSandbox, toolsOf } from './run-texts-helpers.ts'

// U4-12e, U4-13m: "See changes" and the numbers of the card, over the real routes, tools and files.

/** Strictly, and without a look at how Score makes or reads a diff: every line it names has to stand where it says. */
function applied(diff: string, before: string): string {
  if (diff === '') return before
  const from = before.match(/[^\n]*\n|[^\n]+/g) ?? []
  const to: string[] = []
  let at = 0
  const lines = diff.split('\n')
  expect(lines.pop()).toBe('')
  expect([lines.shift()?.slice(0, 4), lines.shift()?.slice(0, 4)]).toEqual(['--- ', '+++ '])
  while (lines.length > 0) {
    const [, old, oldCount, now, nowCount] = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines.shift()!)!.map(Number) // prettier-ignore
    const start = oldCount === 0 ? old! : old! - 1
    while (at < start) to.push(from[at++]!)
    expect(to).toHaveLength(nowCount === 0 ? now! : now! - 1)
    const until = [at + oldCount!, to.length + nowCount!]
    while (at < until[0]! || to.length < until[1]!) {
      const line = lines.shift()!
      const noEnd = lines[0]?.startsWith('\\') ? lines.shift() : undefined
      const words = line.slice(1) + (noEnd ? '' : '\n')
      if (line[0] !== '+') expect(from[at++]).toBe(words)
      if (line[0] !== '-') to.push(words)
    }
    expect([at, to.length]).toEqual(until)
  }
  return [...to, ...from.slice(at)].join('')
}

const word = fc.constantFrom('a', 'b', '', '}', '-- a', '++ b', '@@ -1 +1 @@', '\\ x', 'é\r', '\uFEFFa') // prettier-ignore
const text = fc
  .tuple(fc.array(word, { maxLength: 12 }), fc.boolean())
  .map(([lines, ends]) => lines.join('\n') + (ends && lines.length > 0 ? '\n' : ''))
const signs = (diff: string, sign: string) =>
  (linesOfDiff(diff) ?? []).filter((line) => line[0] === sign).length

function comparing() {
  const p = changesPlace()
  const file = (name = 'a.md') => path.join(p.at.own, name)
  const see = (id: string, name = 'a.md') =>
    p.h.ok<CodeRunDiff>('GET', `${p.url(id)}/file?path=${encodeURIComponent(name)}`)
  /** A run that writes this file whole, these times. */
  const wrote = async (texts: string[], name = 'a.md', told = true) => {
    const turn = await p.turn()
    const tools = toolsOf(p, turn.runId)
    for (const one of texts) {
      await tools.read(name)
      expect(await tools.write(name, one)).toMatchObject({ state: 'ok' })
      // As the runtime records it: nobody there knows what stood in the file.
      const [frame] = editorFramesFromTool('write_file', { path: name, content: one }, {})
      if (told && frame) await p.frame(turn.runId, name, frame.diff)
    }
    await p.h.finish(turn, 'Done.')
    return turn.messageId
  }
  return { ...p, file, see, wrote }
}

test('U4-13m: any text before and after a run gives a comparison that turns the one into the other, and the card counts its lines', async () => {
  const p = comparing()
  const met = { changedSince: 0, undone: 0, redone: 0, made: 0, same: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.option(text),
      fc.array(text, { minLength: 1, maxLength: 3 }),
      fc.oneof(
        fc.constant(['undone', 'stands']),
        fc.array(fc.constantFrom('undone', 'stands', 'other', 'gone'), { maxLength: 3 }),
      ),
      fc.boolean(),
      fc.nat(9),
      async (before, written, then, told, back) => {
        // Some runs end as they began.
        const texts = back === 0 && before !== null ? [...written, before] : written
        p.write('a.md', before)
        const id = await p.wrote(texts, 'a.md', told)
        const left = texts.at(-1)!
        const right = async () => {
          const { diff, why } = await p.see(id)
          expect(why).toBeNull()
          expect(applied(diff, before ?? '')).toBe(left)
          const [file] = (await p.of(id)).files
          expect([file!.added, file!.removed]).toEqual([signs(diff, '+'), signs(diff, '-')])
          // What changed is told, never the text by itself.
          if (left === (before ?? '')) expect([diff, file!.lines]).toEqual(['', []])
        }
        await right()
        for (const one of then) {
          if (one === 'other') p.write('a.md', 'somebody else\n')
          else if (one === 'gone') p.write('a.md', null)
          else {
            const { statusCode } = await p.go(id, one)
            if (statusCode === 200) met[one === 'undone' ? 'undone' : 'redone'] += 1
          }
          if (one === 'other' || one === 'gone') met.changedSince += 1
          await right()
        }
        if (before === null) met.made += 1
        if (before === left) met.same += 1
      },
    ),
    { numRuns: 200 },
  )
  expect(p.at.errors).toEqual([])
  for (const count of Object.values(met)) expect(count).toBeGreaterThan(2)
}, 120_000)

test('U4-13j: lines that begin with “-- ” or “++ ” are counted and shown', async () => {
  const p = comparing()
  p.write('a.sql', '-- one\nselect 1\n')
  const turn = await p.turn()
  await p.step(turn.runId, 'a.sql', '++ two\nselect 1\n')
  await p.h.finish(turn, 'Done.')
  expect((await p.of(turn.messageId)).files).toMatchObject([
    { added: 1, removed: 1, lines: ['--- one', '+++ two', ' select 1'] },
  ])
})

test('U4-13n: a step that ends in an empty line doesn’t take the head of the next one for a line of the file', async () => {
  const p = comparing()
  const turn = await p.turn()
  const step = (from: string) =>
    `--- a.md\n+++ a.md\n@@ -0,0 +1 @@\n+x\n@@ -5,2 +6,2 @@\n-${from}\n+two\n \n`
  await p.step(turn.runId, 'a.md', 'x\n', 'a.md', step('one'))
  await p.step(turn.runId, 'a.md', 'y\n', 'a.md', step('two'))
  await p.h.finish(turn, 'Done.')
  expect((await p.of(turn.messageId)).files).toMatchObject([{ added: 4, removed: 2 }])
  expect(linesOfDiff((await p.see(turn.messageId)).diff)).toEqual(
    ['one', 'two'].flatMap((from) => ['+x', `-${from}`, '+two', ' ']),
  )
})

test('it is the same after a restart, and after somebody else changed the file or took it away', async () => {
  const p = comparing()
  p.write('a.md', 'one\ntwo\nthree\n')
  const id = await p.wrote(['one\nTWO\nthree\n'])
  const wanted = '--- current\n+++ proposed\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n'
  const { db, ingest, folders, agents, home, clock, errors } = p.at
  const common = { clock: () => clock.now, onError: (error: unknown) => void errors.push(error) }
  const again = createRunChanges({
    ...{ ...common, db, ingest, folders, agents, changed: { tell: () => undefined } },
    texts: createRunTexts({ ...common, db, home: path.join(home, '.score') }),
    executable: async () => new Set(),
  })
  for (const now of ['one\nTWO\nthree\n', 'mine\n', null]) {
    p.write('a.md', now)
    expect(await again.diffOf(id, 'a.md')).toEqual({ path: 'a.md', diff: wanted, why: null })
    expect((await again.of(id))?.files).toMatchObject([{ added: 1, removed: 1 }])
  }
  await again.close()
})

test('U4-12e: every guard of reading the file refuses the comparison, and nothing of the kept text is told', async () => {
  const p = comparing()
  const { own, home, db, team } = p.at
  const SECRET = 'only-in-the-kept-text'
  const guards: Record<string, () => (() => void) | void> = {
    'the file is a link now'() {
      fs.writeFileSync(p.file('other.md'), 'after\n')
      fs.rmSync(p.file('in/a.md'))
      fs.symlinkSync(p.file('other.md'), p.file('in/a.md'))
    },
    'a link that leads nowhere'() {
      fs.rmSync(p.file('in/a.md'))
      fs.symlinkSync(p.file('nowhere'), p.file('in/a.md'))
    },
    'its folder is a link now'() {
      fs.renameSync(p.file('in'), p.file('moved'))
      fs.symlinkSync(p.file('moved'), p.file('in'))
      return () => fs.rmSync(p.file('moved'), { recursive: true })
    },
    'it is no text now': () => fs.writeFileSync(p.file('in/a.md'), Buffer.from([1, 0, 0xff])),
    'it is too large now': () => fs.writeFileSync(p.file('in/a.md'), 'x'.repeat(1024 * 1024 + 1)),
    'it is a folder now'() {
      fs.rmSync(p.file('in/a.md'))
      fs.mkdirSync(p.file('in/a.md'))
    },
    'the agent has another folder now'() {
      team.get('builder')!.cwd = p.at.site
      return () => void (team.get('builder')!.cwd = own)
    },
    'the folder can’t be opened'() {
      fs.renameSync(own, `${own}-away`)
      return () => fs.renameSync(`${own}-away`, own)
    },
    'the folder is a link now'() {
      fs.renameSync(own, `${own}-away`)
      fs.symlinkSync(`${own}-away`, own)
      return () => {
        fs.rmSync(own)
        fs.renameSync(`${own}-away`, own)
      }
    },
    'its copy isn’t what it was': () => {
      const base = path.join(home, '.score/code/before')
      for (const key of fs.readdirSync(base)) fs.rmSync(path.join(base, key), { recursive: true })
    },
  }
  for (const [name, close] of Object.entries(guards)) {
    fs.rmSync(p.file('in'), { recursive: true, force: true })
    p.write('in/a.md', `${SECRET}\nsame\n`)
    const id = await p.wrote(['after\nsame\n'], 'in/a.md')
    expect((await p.see(id, 'in/a.md')).diff, name).toContain(`-${SECRET}`)
    const open = close()
    const answers = [
      await p.h.send('GET', p.url(id)),
      await p.h.send('GET', `${p.url(id)}/file?path=${encodeURIComponent('in/a.md')}`),
    ]
    for (const { statusCode, body } of answers)
      expect([statusCode, body.includes(SECRET)], name).toEqual([200, false])
    expect(answers[1]!.json<CodeRunDiff>().why, name).toMatch(/^Score .+\.$/)
    open?.()
  }

  // By its name: none is kept of such a file, so here a row is given one.
  fs.rmSync(p.file('in'), { recursive: true, force: true })
  p.write('a.md', `${SECRET}\n`)
  const id = await p.wrote(['after\n'], 'a.md', false)
  for (const name of ['.env.local', '.git/config', 'x/id_rsa', '../a.md']) {
    db.sqlite.prepare('UPDATE run_texts SET path = ? WHERE before_etag IS NOT NULL').run(name)
    const { body } = await p.h.send('GET', p.url(id))
    const other = await p.h.send('GET', `${p.url(id)}/file?path=${encodeURIComponent(name)}`)
    expect([body.includes(SECRET), other.body.includes(SECRET)], name).toEqual([false, false])
  }
  // Nobody who isn't paired gets anything.
  expect((await p.at.app.inject({ url: `${p.url(id)}/file?path=a.md` })).statusCode).toBeGreaterThan(400) // prettier-ignore
})

test('U4-12e: a file that may hold a key stays as it was told, and the comparison says why', async () => {
  const p = comparing()
  const key = madeUpKey('Seen')
  p.write('a.md', `only-here ${key}\n`)
  const id = await p.wrote(['fine\n'])
  expect(await p.see(id)).toEqual({
    ...{ path: 'a.md', diff: '--- a.md\n+++ a.md\n@@ -0,0 +1,1 @@\n+fine' },
    why: '“a.md” may hold a key, so Score kept no copy of it.',
  })
  expect((await p.of(id)).files).toMatchObject([{ added: 1, removed: 0, lines: ['+fine'] }])
})

test('what the run left makes room for what stood before it, and never the other way round', async () => {
  const p = comparing()
  const turn = await p.turn()
  const { db, home, clock, own } = p.at
  const at = { db, home: path.join(home, '.score'), clock: () => clock.now }
  // A copy of these four letters takes six bytes.
  const notes = createRunTexts({ ...at, onError: () => undefined, limits: { run: 13, all: 1000 } })
  const tools = filesIn(own, quickSandbox(own, () => 'told'), turn.runId, notes) // prettier-ignore
  const kept = () =>
    db.sqlite
      .prepare('SELECT before, after_copy IS NOT NULL AS after FROM run_texts ORDER BY path')
      .all()
      .map((row) => `${String(row['before'])} ${String(row['after'])}`)
  const wanted = [['kept 1'], ['kept 0', 'kept 0'], ['kept 0', 'kept 0', 'full 0']]
  for (const [n, name] of ['a.md', 'b.md', 'c.md'].entries()) {
    p.write(name, 'one\n')
    await tools.read(name)
    await tools.write(name, 'two\n')
    expect(kept()).toEqual(wanted[n])
  }
  expect(copiesIn(home).map(String)).toEqual(['one\n', 'one\n'])
  await p.h.finish(turn, 'Done.')
  // While the file is what the run left, nothing else is needed.
  expect(await p.see(turn.messageId)).toMatchObject({ why: null })
  p.write('a.md', 'mine\n')
  expect((await p.see(turn.messageId)).why).toContain('until it needed the room')
})

test('of a coding program: compared while its steps say exactly what was there, else its steps with the reason', async () => {
  const p = comparing()
  const see = async (work: (runId: string) => Promise<void>, after?: () => void) => {
    const turn = await p.turn()
    await work(turn.runId)
    await p.h.finish(turn, 'Done.')
    after?.()
    const [file] = (await p.of(turn.messageId)).files as CodeRunChanges['files']
    const { diff, why } = await p.see(turn.messageId)
    return { diff, why, count: [file!.added, file!.removed] }
  }
  const edit = async (runId: string, from: string, to: string) => {
    const args = { path: 'a.md', old_string: from, new_string: to }
    p.write('a.md', p.read('a.md')!.replace(from, to))
    await p.frame(runId, 'a.md', editorFramesFromTool('patch', args, {})[0]!.diff)
  }
  // Undone and brought back it is the same comparison.
  p.write('a.md', 'x\nfive\n')
  const turn = await p.turn()
  await edit(turn.runId, 'five', 'six')
  await p.step(turn.runId, 'new.md', 'made\n')
  await p.h.finish(turn, 'Done.')
  for (const to of ['stands', 'undone', 'stands', 'undone'] as const) {
    expect((await p.go(turn.messageId, to)).json()).toMatchObject({ state: to })
    const seen = [await p.see(turn.messageId), await p.see(turn.messageId, 'new.md')]
    expect(seen).toMatchObject([
      { diff: unifiedDiff('x\nfive\n', 'x\nsix\n'), why: null },
      { diff: unifiedDiff('', 'made\n'), why: null },
    ])
  }

  p.write('a.md', '1\n2\n3\n4\nfive\n')
  // Twice at one line, by pieces whose place nobody recorded: one line of the file is different.
  const twice = await see(async (runId) => {
    await edit(runId, 'five', 'six')
    await edit(runId, 'six', 'seven')
  })
  expect(twice).toEqual({
    ...{ why: null, count: [1, 1] },
    diff: unifiedDiff('1\n2\n3\n4\nfive\n', '1\n2\n3\n4\nseven\n'),
  })
  const since = await see(
    (runId) => edit(runId, 'seven', 'eight'),
    () => p.write('a.md', 'mine\n'),
  )
  expect(since).toMatchObject({ count: [1, 1], why: expect.stringContaining('the steps as the agent told them') }) // prettier-ignore
  expect(since.diff).not.toContain('mine')
  // Codex says only that it did.
  const silent = await see(async (runId) => {
    p.write('a.md', 'x\n')
    await p.frame(runId, 'a.md', 'Edited a.md')
  })
  expect(silent).toEqual({
    ...{ diff: 'Edited a.md', count: [null, null] },
    why: 'The agent changed this file and didn’t say which lines. What was in it before isn’t known.',
  })
  // The lines around an edit are shown only when no key is in them.
  p.write('a.md', `k = ${madeUpKey('Near')}\none\n`)
  const near = await see((runId) => edit(runId, 'one', 'two'))
  expect([near.diff.includes('ghp_'), near.why === null]).toEqual([false, false])
})
