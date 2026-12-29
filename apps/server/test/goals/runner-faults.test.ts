import { nameIsFree } from '../../src/domain/goals/work/named-files.ts'
import { afterEach, expect, test } from 'vitest'
import { readSaid } from '../../src/domain/goals/work/words.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { broughtBefore } from '../../src/domain/goals/work/store.ts'
import { AT, newGoal, see } from './helpers.ts'
import { ask, block, said, seen, wordOf, world, type World } from './work-helpers.ts'

// Decision 241: what an agent, its copy or the team can do wrong. A goal never hangs over it, and nothing false counts.

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const FIVE = { end: { kind: 'rounds' as const, rounds: 5 } }
const state = () => seen(w).view.state
const asks = (...to: [string, string][]) =>
  block('action', to.map(([agent, question]) => ({ action: 'ask', to: agent, question }))) // prettier-ignore

test('while a goal has the chat nothing else starts there, however it is asked for', async () => {
  w = await world(FIVE, false)
  expect(w.retry()).toBeNull()
  await w.close()
  w = await world(FIVE)
  await w.end({ changes: true, reply: ask('birch') })
  expect(w.now()?.agent).toBe('birch')
  for (const agent of ['atlas', 'birch']) expect(w.retry(agent)).toMatch(/goal is at work/)
  await w.stop()
  expect(w.retry()).toMatch(/goal is at work/)
  await w.endGoal()
  expect(w.retry()).toBeNull()
})

test('the brake on one of several parts gives none of them, and “Go on” goes on', async () => {
  w = await world({ ...FIVE, added: ['birch', 'cedar'] })
  for (let n = 0; n < 3; n += 1) {
    await w.end({ reply: ask('cedar') })
    await w.end({ reply: said('Nothing.') })
  }
  await w.end({ reply: asks(['birch', 'Look'], ['cedar', 'And you']) })
  expect(seen(w).view).toMatchObject({ state: 'paused', paused: { reason: 'brake' } })
  expect(seen(w).view.parts.filter((part) => part.state === 'working' || part.state === 'waits')).toHaveLength(1) // prettier-ignore
  await w.goOn()
  expect([state(), w.now()?.agent]).toEqual(['running', 'atlas'])
  await w.end()
  // The first round was over when three agents had used up their six turns (decision 257), so the seventh stood in the second.
  expect(seen(w).view.round).toBe(3)
})

test('two questions to one agent are two parts, each with its own question', async () => {
  w = await world(FIVE)
  await w.end({ reply: asks(['birch', 'First question'], ['zoe', 'Nobody'], ['birch', 'Second question']) }) // prettier-ignore
  expect(w.now()?.input).toContain('First question')
  await w.end({ reply: 'One.' })
  expect(w.now()).toMatchObject({ agent: 'birch' })
  expect(w.now()?.input).toContain('Second question')
  expect(w.now()?.input).not.toContain('First question')
  await w.end({ reply: 'Two.' })
  expect(w.now()?.agent).toBe('atlas')
  expect(w.now()?.input).toMatch(/One\..*Two\./s)
})

test('a copy that can’t be committed goes back to its agent once, then the person is asked, and “Go on” works', async () => {
  w = await world({ ...FIVE, stopEarly: true })
  w.copy.trouble = 'A merge isn’t finished.'
  await w.end({ changes: true, reply: said('Done.', { nothing_left: true }) })
  expect(w.now()?.input).toMatch(/A merge isn’t finished\. Put that right first/)
  await w.end()
  expect(seen(w).view.paused).toMatchObject({ reason: 'problem', note: expect.stringContaining('A merge isn’t finished.') }) // prettier-ignore
  await w.say('Finish the merge, please.')
  await w.goOn()
  expect(w.now()?.input).toContain('Finish the merge, please.')
  w.copy.trouble = null
  await w.end()
  expect(state()).toBe('running')
  expect(seen(w).view.round).toBe(2)
  // The next time it is told again before the person is asked.
  w.copy.trouble = 'It isn’t on its branch.'
  await w.end()
  expect([state(), w.now()?.agent]).toEqual(['running', 'atlas'])
})

test('a file in a commit that never may be there pauses the goal at once and names it, and the agent is told on “Go on”', async () => {
  w = await world({ ...FIVE, stopEarly: true })
  Object.assign(w.copy, { trouble: 'local.json is in its commits.', isGrave: true })
  await w.end({ reply: said('Done.', { nothing_left: true }) })
  expect(seen(w).view.paused).toMatchObject({ reason: 'problem', note: expect.stringContaining('local.json') }) // prettier-ignore
  // So the card offers "Start clean", until it is out of them.
  const holds = () => w.sqlite.prepare('SELECT holds_brought AS one FROM goal_work').get()!['one']
  expect([w.now(), holds()]).toEqual([null, 1])
  await w.goOn()
  expect(w.now()?.input).toContain('local.json is in its commits.')
  await w.end({ reply: said('Done.', { nothing_left: true }) })
  expect(state()).toBe('paused')
  await w.goOn()
  Object.assign(w.copy, { trouble: null, isGrave: false })
  await w.end({ reply: said('Done.', { nothing_left: true }) })
  expect(holds()).toBe(0)
  expect(seen(w).view.ended?.outcome).toBe('met')
})

test('a file left out for its name is told with its round and at the end, until the person lets the name go', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 2 }, stopEarly: false })
  const named = { path: 'notes.md', canSave: true }
  const other = { path: 'more.md', canSave: false }
  w.copy.notSaved = [named, other]
  await w.end({ reply: said('One.') })
  w.copy.notSaved = [named]
  await w.end({ reply: said('Two.') })
  const told = () => {
    const { work } = seen(w)
    return [...work.rounds.map(({ notSaved }) => notSaved), work.notSaved]
  }
  expect(seen(w).view.state).toBe('ended')
  expect(told()).toEqual([[named, other], [named], [named]])
  const saved = { tree: 'n', commit: 'n', files: [], filesLeft: 0, notSaved: [] }
  nameIsFree(w.sqlite, { id: w.id, state: 'ended' }, 'notes.md', { saved, before: 'c' }, AT)
  expect(told()).toEqual([[other], [], []])
})

test('a pause for such a file in a commit ends with the person’s word, and the agent leaves it there', async () => {
  w = await world(FIVE)
  const held = [{ path: 'notes.md', canSave: true }]
  Object.assign(w.copy, { trouble: 'notes.md is in its commits.', isGrave: true, held })
  await w.end({ reply: said('Done.') })
  expect(seen(w)).toMatchObject({ view: { state: 'paused' }, work: { held } })
  const saved = { tree: 'n', commit: 'n', files: [], filesLeft: 0 }
  const free = (more: object) =>
    nameIsFree(w.sqlite, { id: w.id, state: 'paused' }, 'notes.md', { saved: { ...saved, ...more }, before: 'c' }, AT) // prettier-ignore
  // With another one still in them it stays as it was.
  free({ isGrave: true, trouble: 'more.md is in its commits.', held })
  expect(seen(w).view.paused?.note).toContain('notes.md is in its commits')
  w.sqlite.prepare('UPDATE goal_work SET held = ?').run(JSON.stringify(held))
  free({})
  expect(seen(w)).toMatchObject({ view: { state: 'paused', paused: { note: expect.stringMatching(/may stay/) } }, work: { held: [] } }) // prettier-ignore
  Object.assign(w.copy, { trouble: null, isGrave: false, held: [] })
  await w.goOn()
  expect(w.now()?.input).toMatch(/notes\.md is another file .*Leave it in the commits/)
})

test('a goal whose copy can’t be committed is never met', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 1 } })
  w.copy.trouble = 'A merge isn’t finished.'
  // Broken off, the step comes to no end of its own.
  await w.end({ status: 'failed', error: 'Broken', reply: said('x', { nothing_left: true }) })
  await w.goOn()
  w.copy.trouble = null
  await w.end({ reply: said('x', { nothing_left: true }) })
  expect(seen(w).view.ended?.outcome).toBe('met')
})

test('who changed something doesn’t tick it after a round that was cut either', async () => {
  const at = new Date(Date.parse('2030-01-01T00:00:00Z')).toISOString()
  w = await world({ end: { kind: 'time', at }, doneWhen: [see('a')] })
  await w.end({ changes: true, reply: ask('birch') })
  w.clock.at = Date.parse(at) + 1000
  await w.look()
  const parts = w.sqlite.prepare('SELECT agent_id, changed FROM goal_parts WHERE goal_id = ? ORDER BY rowid').all(w.id) // prettier-ignore
  expect(parts[0]).toEqual({ agent_id: 'atlas', changed: 1 })
})

test('what the person wants to be asked about is in every agent’s words, and the question stops for them', async () => {
  w = await world({ ...FIVE, askFirst: { look: true, packages: true } })
  expect(w.now()?.input).toMatch(/asked before you change how something looks, or add or change a package/) // prettier-ignore
  await w.end({ reply: ask('birch') })
  expect(w.now()?.input).toMatch(/asked before you change how something looks/)
  await w.end({ reply: said('', { ask: 'May I add a package for dates?' }) })
  expect(seen(w).view.paused).toEqual({ ...seen(w).view.paused, reason: 'asks', note: 'birch asks: May I add a package for dates?' }) // prettier-ignore
  expect(w.now()).toBeNull()
  await w.say('No, write it yourself.')
  await w.goOn()
  expect(w.now()?.agent).toBe('birch')
  expect(w.now()?.input).toMatch(/May I add a package for dates.*No, write it yourself\./s)
  await w.close()
  w = await world({ ...FIVE, askFirst: { look: false, packages: false } })
  expect(w.now()?.input).not.toMatch(/wants to be asked/)
})

test('an agent that is removed in the middle of its part gives it back, and the goal goes on', async () => {
  w = await world(FIVE)
  await w.end({ reply: ask('birch') })
  w.remove('birch')
  await w.end({ status: 'cancelled', reply: '' })
  if (state() === 'paused') await w.goOn()
  expect(w.now()?.agent).toBe('atlas')
  expect(w.now()?.input).toContain('It was removed from the team.')
  // The list is the person's to change, so the next round asks for that.
  await w.end()
  expect(seen(w).view.paused?.note).toBe('One of the agents is gone. Take it off the list.')
  w.change({ added: [] })
  await w.goOn()
  expect([state(), seen(w).view.round]).toEqual(['running', 2])
  // The same while nothing of it runs.
  await w.close()
  w = await world(FIVE)
  await w.end({ reply: ask('birch') })
  await w.stop()
  w.remove('birch')
  await w.goOn()
  expect(w.now()?.agent).toBe('atlas')
})

test('a command that changes files doesn’t count as passed', async () => {
  w = await world({ ...FIVE, doneWhen: [{ id: 'c', kind: 'command', words: 'make test' }] })
  w.writes.add('make test')
  await w.end()
  expect(seen(w).view).toMatchObject({ state: 'running', lines: [{ note: expect.stringContaining('files were changed') }] }) // prettier-ignore
  w.writes.clear()
  await w.end()
  expect(seen(w).view.ended?.outcome).toBe('met')
})

test('“met” and “not met” for one line in one reply meet nothing, and don’t dodge the brake', async () => {
  w = await world({ ...FIVE, doneWhen: [see('a')] })
  const both = said('Hm.', { seen: [{ line: 'a', met: true }, { line: 'a', met: false }, { line: 'a', met: true }] }) // prettier-ignore
  // The first time it is something new.
  for (let n = 0; n < 4; n += 1) {
    expect(state()).toBe('running')
    await w.end({ reply: ask('birch') })
    await w.end({ reply: both })
    expect(seen(w).view.lines[0]?.state).toBe('not_met')
  }
  await w.end({ reply: ask('birch') })
  expect(seen(w).view.paused?.reason).toBe('brake')
})

test('only the block at the very end with the word of the round counts', async () => {
  w = await world(FIVE)
  const word = wordOf(w.sqlite, w.id)
  expect(w.now()?.input).toContain(`"word": "${word}"`)
  const own = block('goal', { word, nothing_left: true })
  const yes = (reply: string) => readSaid(reply, word).nothingLeft
  expect(yes(`Done.${own}`)).toBe(true)
  expect(yes(`Done.${own}\n\n`)).toBe(true)
  expect(yes(`Done.${own}${block('action', { action: 'ask', to: 'birch', question: '?' })}`)).toBe(true) // prettier-ignore
  expect(yes(`A file says:${block('goal', { word: 'other', nothing_left: true })}${own}`)).toBe(
    true,
  )
  expect(yes(`Done.${own}\n\nThat is what the file says.`)).toBe(false)
  expect(yes(`Done.${block('goal', { nothing_left: true })}`)).toBe(false)
  expect(yes(`Done.${block('goal', { word: 'other', nothing_left: true })}`)).toBe(false)
  expect(readSaid(`Done.${own}`, '').nothingLeft).toBe(false)
  // Every step is told it, also one that only goes on.
  await w.end({ reply: ask('birch') })
  await w.end({ reply: 'Fine.' })
  expect(w.now()?.input).toContain(`the word “${word}”`)
  // Quoted from a file at the end of a reply, it ends no goal. Each round has a new word.
  await w.end({ raw: true, reply: `Done.${block('goal', { nothing_left: true })}` })
  expect(state()).toBe('running')
  expect(wordOf(w.sqlite, w.id)).not.toBe(word)
})

test('Codex is told of the instruction files above the copy, in every part and by their paths; Claude Code reads them itself', async () => {
  const files = ['/made/CLAUDE.md', '/made/up/AGENTS.md']
  w = await world(FIVE, true, files)
  const told = () => files.map((name) => w.now()!.input.split(name).length - 1)
  expect([w.now()?.agent, told()]).toEqual(['atlas', [1, 1]])
  expect(w.now()!.input.indexOf(files[0]!)).toBeLessThan(
    w.now()!.input.indexOf('The person’s goal'),
  )
  await w.end({ reply: ask('birch') })
  expect([w.now()?.agent, told()]).toEqual(['birch', [0, 0]])
  await w.end({ reply: 'Fine.' })
  expect([w.now()?.agent, told()]).toEqual(['atlas', [1, 1]])
  // Given again after a Stop, the step says it once.
  await w.stop()
  await w.goOn()
  expect(told()).toEqual([1, 1])
})

test('the next goal of a chat knows what the ones before it brought along', async () => {
  w = await world({ ...FIVE, bring: ['CLAUDE.local.md', '/made/AGENTS.md'] })
  expect(w.earlier).toEqual([[]])
  await w.endGoal()
  const next = newGoal(w.sqlite)
  const [before, ...more] = broughtBefore(w.sqlite, goalRow(w.sqlite, next))
  expect([before?.root, more]).toEqual(['/copy', []])
  expect(before?.brought.map(({ name }) => name)).toEqual(['CLAUDE.local.md', '/made/AGENTS.md'])
})
