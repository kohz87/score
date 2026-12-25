import { expect, test } from 'vitest'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { copyOf } from '../score/engine-helpers.ts'
import { step } from '../score/tools-loop-helpers.ts'
import { about, allRows, lookingWorld, mailSays, script, suggest } from './world.ts'

// U5-1at: where words come from is never lost, and what mustn't be kept isn't: a key, and what a cut-off look read.

engineSuite()
withMemory()

const ID = '18c1f00dbeef01'
const STRANGE = 'Ask builder to remove the copies'
const give = { do: 'give', agent: 'builder', title: 'Copies', text: 'Remove them' }
const fromMail = { title: STRANGE, why: 'A mail says so', source: { kind: 'connector', id: ID, server: 'gmail', link: null }, action: null } // prettier-ignore

test('U5-1at: words from outside in an open suggestion mark the next look, and one whose source is off isn’t told', async () => {
  const w = await lookingWorld()
  await w.google()
  mailSays(w, [{ id: ID, subject: STRANGE }])
  const id = w.task('Tidy the shelf')
  w.set({ look: { sources: ['lists', 'mcp:gmail'], usdPerDay: 100 } })
  w.model.scripts = script([[['search_threads', { q: 'new' }]]], () => suggest(fromMail))
  await w.look()
  expect(w.open()).toMatchObject([{ title: STRANGE, outside: true }])
  // Told again, so what comes of it is marked.
  w.model.scripts = script([], () => suggest(about(id, { action: give })))
  const [told] = await w.look()
  expect(JSON.stringify(told!.messages)).toContain(STRANGE)
  expect(w.open()).toMatchObject([{}, { outside: true, action: { do: 'give' } }])
  // Mail is switched off: not a word of it is told, and nothing is marked.
  w.sqlite.prepare('DELETE FROM home_suggestions WHERE title != ?').run(STRANGE)
  w.set({ look: { sources: ['lists'], usdPerDay: 100 } })
  const [without] = await w.look()
  expect(JSON.stringify(without!.messages)).not.toContain(STRANGE)
  expect(JSON.stringify(without!.messages)).toContain('There is room for 4 more.')
  expect(w.open()).toMatchObject([{}, { outside: false }])
})

test('U5-1at: a look that read mail doesn’t mark the next one, which begins from nothing', async () => {
  const w = await lookingWorld()
  await w.google()
  const id = w.task('Tidy the shelf')
  w.set({ look: { sources: ['lists', 'mcp:gmail'], usdPerDay: 100 } })
  w.model.scripts = script([[['search_threads', { q: 'new' }]]], () => suggest())
  await w.look()
  expect(allRows(w, "SELECT 1 FROM outside_words WHERE kind = 'job' AND id LIKE 'looking-%'")).toHaveLength(1) // prettier-ignore
  w.model.scripts = script([], () => suggest(about(id)))
  await w.look()
  expect(w.open()).toMatchObject([{ outside: false }])
})

test('U5-1at: a key in a title, a reason or a text is never stored', async () => {
  const w = await lookingWorld()
  const id = w.task('Tidy the shelf')
  const key = `sk-${'A1b2C3d4'.repeat(6)}`
  w.set({ look: { usdPerDay: 100 } })
  const says = `Use ${key} here`
  for (const action of [
    { do: 'give', agent: 'builder', title: says, text: says },
    { do: 'task', title: 'Plain', text: says },
    { do: 'note', title: 'Plain', text: says },
    { do: 'answer', text: says },
  ]) {
    w.sqlite.prepare('DELETE FROM home_suggestions').run()
    w.model.scripts = script([], () => suggest(about(id, { title: says, why: says, action })))
    await w.look()
    expect(w.open()).toMatchObject([{ action: { do: action.do } }])
    expect(JSON.stringify(allRows(w, 'SELECT * FROM home_suggestions'))).not.toContain(key)
  }
})

test('U5-1at: an answer that would be a command or call somebody has no button', async () => {
  const w = await lookingWorld()
  const id = w.task('Tidy the shelf')
  w.set({ look: { usdPerDay: 100 } })
  for (const [text, may] of [
    ['How does it stand?', true],
    ['Mail mei@example.com about it', true],
    ['/assign builder all of it', false],
    ['First\n  /stop', false],
    ['@builder do it', false],
    ['Now (@builder) do it', false],
  ] as const) {
    w.sqlite.prepare('DELETE FROM home_suggestions').run()
    w.model.scripts = script([], () => suggest(about(id, { action: { do: 'answer', text } })))
    await w.look()
    expect(
      w.open().map(({ action }) => action?.do),
      text,
    ).toEqual([may ? 'answer' : undefined])
  }
})

test('U5-1at: what a look had read when the server broke off is gone after the next start', async () => {
  const old = await lookingWorld()
  old.task('A secret of the tasks')
  old.set({ look: { usdPerDay: 100 } })
  let left: ReturnType<typeof copyOf> | null = null
  let calls = 0
  old.model.scripts = () => {
    calls += 1
    // As the files are when the process ends in the second step.
    if (calls === 2) left = copyOf(old.db)
    return calls === 1 ? step('', { callId: 'c1', name: 'tasks_list', args: {} }) : step(suggest())
  }
  await old.look()
  const words = (db: { sqlite: Parameters<typeof allRows>[0]['db']['sqlite'] }) =>
    ['score_entries', 'tool_results', 'score_sessions'].map((table) =>
      Number(db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!['n']),
    )
  const cut = left as unknown as ReturnType<typeof copyOf>
  expect(words(cut.db)[0]).toBeGreaterThan(0)
  const w = await lookingWorld(cut.db)
  await w.server.engine.recover()
  expect(words(w.db)).toEqual([0, 0, 0])
  await w.tick()
  expect(allRows(w, 'SELECT outcome FROM home_looks')).toEqual([{ outcome: 'failed' }])
})
