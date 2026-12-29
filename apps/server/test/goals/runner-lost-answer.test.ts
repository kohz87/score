import { afterEach, expect, test } from 'vitest'
import { ask, said, seen, world, type End, type World } from './work-helpers.ts'

// Fixed bug LW-t-5: a night stood still because of one record.

let w: World
afterEach(() => w.close())

const why = 'Codex sent a record Score could not validate (hologram)'
const LOST: End = {
  status: 'failed',
  error: `Codex ended without a result Score can use (exit 0, only its answer was lost): ${why}`,
  reply: '',
  changes: true,
}

test('a step whose answer couldn’t be used is given once more by itself; the second time in a row the goal says so and pauses', async () => {
  w = await world()
  const first = w.now()!.input
  await w.end(LOST)
  expect(seen(w).view).toMatchObject({ state: 'running', round: 1, paused: null })
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()!.input).toContain('Score couldn’t use its answer')
  // What it was asked stands there again.
  expect(w.now()!.input).toContain(first.split('\n')[2])
  await w.end(LOST)
  expect(seen(w).view.paused).toMatchObject({
    reason: 'step',
    note: `atlas worked to the end twice, but Score couldn’t use the answer: ${why}`,
  })
  expect(w.now()).toBeNull()
  await w.goOn()
  expect(w.now()?.agent).toBe('atlas')
})

test('after a step that worked the next one has its second try too', async () => {
  w = await world()
  await w.end(LOST)
  await w.end({ reply: ask('birch') })
  await w.end(LOST)
  expect(seen(w).view.state).toBe('running')
  expect(w.now()?.agent).toBe('birch')
})

test('never by itself while something of it may still run, or when the program itself failed', async () => {
  for (const end of [
    { ...LOST, unproven: true },
    { ...LOST, error: 'Codex ended without a result Score can use (exit 0): disk full' },
    { ...LOST, error: LOST.error!.replace('(exit 0, only its answer was lost)', '(exit 0)') },
  ]) {
    w = await world()
    await w.end(end)
    expect(seen(w).view.paused?.reason).toBe('step')
    expect(w.now()).toBeNull()
    await w.close()
  }
  w = await world()
})

test('“nothing is left” in the answer to a part ends no goal: who gave it goes on, and may have more to do', async () => {
  w = await world({ stopEarly: true, doneWhen: [] })
  await w.end({ reply: ask('birch', 'Repair all five.') })
  await w.end({ changes: true, reply: ask('atlas', 'Two are repaired. Look at those, then I do the rest.') }) // prettier-ignore
  await w.end({ reply: said('Those two are good.', { nothing_left: true }) })
  expect(seen(w).view.state).toBe('running')
  expect(w.now()?.agent).toBe('birch')
})

test('it stands still only while its run waits for the person, not while a request is merely open', async () => {
  w = await world()
  const waits = () => {
    const { now } = seen(w).work
    return now?.kind === 'agent' && now.waits
  }
  const set = (status: string) => w.sqlite.prepare('UPDATE runs SET status = ?').run(status)
  expect(waits()).toBe(false)
  set('waiting_for_approval')
  expect(waits()).toBe(true)
  set('running')
  expect(waits()).toBe(false)
})
