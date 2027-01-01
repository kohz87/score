import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { expect, test, vi } from 'vitest'
import { OWN_NOTES } from '../../src/runtimes/coding/instructions.ts'
import { addAgent, calls, coding, db, finished, makeRoom, pidAlive, replies, request, runs, say, setEnv, setupCodingRuntime, spawned } from './coding-runtime-helpers.ts' // prettier-ignore
import { coder, facts, joined, script, steps, turn, waiting, type Program } from './coding-memory-helpers.ts' // prettier-ignore
import { claimFolder } from '../../src/knowledge/memory/places.ts'
import { PersonMemory } from '../../src/knowledge/memory/agent-memory.ts'
import { MEMORY_AWAY } from '../../src/knowledge/memory/plan.ts'
import { joinCodingMemory } from '../../src/start-server-coding.ts'
import { handedTurn } from './personal-helpers.ts'

// Claude Code and Codex keep their own notes in Knowledge (decision 275), in the real service with a made-up program.

setupCodingRuntime()

const remember = (text: string, more = {}) => ({ remember: { text, about: 'work', ...more } })
const NOTED = 'Noted in “About its work”.'
const programs: Program[] = ['claude-code', 'codex']

test.each(programs)('%s notes a line, finds it in the next chat, reads a note of its own, and forgets', async (program) => {
  await coder(program)
  const long = remember('The report runs at 6', { note: 'Reports' })
  expect(await turn([remember('Uses tabs'), long, remember('Uses tabs')])).toEqual([
    NOTED,
    'Noted in “Reports”.',
    '“About its work” says that already.',
  ])
  expect((await facts()).sort()).toEqual(['The report runs at 6', 'Uses tabs'])
  expect(steps()[0]).toEqual({ tool: 'memory', preview: 'Remembers: Uses tabs', status: 'ok' })
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM approvals').get()).toEqual({ n: 0 })
  await makeRoom()
  const forget = { forget: { note: 'About its work', text: 'Uses tabs' } }
  expect(await turn([{ recall: { note: 'report' } }, { recall: { note: 'Reports' } }, forget])).toEqual([
    ...['No note has this name. These have the words:', '- Reports'],
    ...['- The report runs at 6', 'Forgotten.'],
  ])
  const { prompt, appended } = calls().at(-1)! as { prompt: string; appended?: { content: string } }
  expect(prompt + (appended?.content ?? '')).toContain('Uses tabs')
  expect(await facts()).toEqual(['The report runs at 6'])
  // What it noted and forgot again isn't in its steps any more; what it forgot is named by the call that did it.
  expect(steps().map((step) => step['preview'])).toEqual([
    ...['Remembers: [deleted]', 'Remembers: The report runs at 6', 'Remembers: [deleted]'],
    ...['Looks in its notes for: report', 'Looks in its notes for: Reports', 'Forgets: Uses tabs'],
  ])
  const first = JSON.stringify(replies()[0]?.parts ?? [])
  expect(first).not.toContain('Remembers: Uses tabs')
}) // prettier-ignore

test.each([
  ['claude-code', '2.1.354'],
  ['codex', '0.169.9'],
] as const)('an older %s works as before, without the tool and without a word of it', async (program, version) => {
  await joined({ program, version })
  await addAgent({ runtime: program })
  await makeRoom()
  expect(await turn([remember('Uses tabs')])).toEqual(['no tool'])
  expect(JSON.stringify(calls())).not.toContain('score_memory')
}) // prettier-ignore

test('after the web, or a command that Score can’t follow, the person decides', async () => {
  await coder()
  const look = { run: 'rg -n tabs src | head' }
  expect(await turn([look, remember('One')])).toEqual([NOTED])
  const [unseen] = await turn([{ run: 'npm test' }, remember('Two')])
  expect(unseen).toContain('Score can’t see everything')
  await makeRoom()
  const [web] = await turn([{ tool: 'WebFetch', input: { url: 'https://example.com' } }, remember('Three')]) // prettier-ignore
  expect(web).toContain('words from outside')
  expect(waiting().map((one) => one['text'])).toEqual(['Two', 'Three'])
  expect(await facts()).toEqual(['One'])
})

test('words of strangers in the chat end it, as for Score’s own agents', async () => {
  await coder()
  const [said] = await turn([{ tool: 'mcp__mail__read' }, remember('One')])
  expect(said).not.toContain('Noted')
  expect([await facts(), waiting()]).toEqual([[], []])
})

test('a call that the program doesn’t tell of waits for the person, and one of its sub-agent isn’t noted', async () => {
  await coder()
  const said = await turn([
    { ...remember('Quiet'), quiet: true },
    { ...remember('Helper'), under: 'call_0' },
  ])
  expect(said[0]).toContain('Score can’t see everything')
  expect(said[1]).toContain('Only the agent that the person talks to')
  expect(waiting().map((one) => one['text'])).toEqual(['Quiet'])
  expect(await facts()).toEqual([])
})

test('ten in one turn, however many come at once', async () => {
  await coder()
  const seven = (from: number) => ({
    all: Array.from({ length: 7 }, (_, n) =>
      remember(`Fact ${from + n}`, { note: `Note ${from + n}` }),
    ),
  })
  const said = await turn([seven(0), seven(7)])
  expect(said.filter((one) => one.startsWith('Noted in'))).toHaveLength(10)
  expect(said.filter((one) => one.startsWith('Only 10'))).toHaveLength(4)
  expect(await facts()).toHaveLength(10)
  expect(await turn([remember('Next turn')])).toEqual([NOTED])
})

test('a key is neither kept nor shown, and whose notes they are can’t be said', async () => {
  await coder()
  const leads = await facts('lead')
  const key = `sk-ant-api03-${'a1B2'.repeat(12)}`
  const [no, odd] = await turn([remember(`The key is ${key}`), remember('Mine', { agent: 'lead' })])
  expect(no).toContain('Keys and passwords')
  expect(odd).toContain('couldn’t read this call')
  expect([await facts(), await facts('lead')]).toEqual([[], leads])
  expect(JSON.stringify(steps())).not.toContain('sk-ant')
})

test('two agents at once: each into its own notes', async () => {
  const vault = await coder()
  setEnv('SCORE_CODING_FAKE_CODEX_VERSION', '0.170.0')
  await addAgent({ id: 'other', name: 'Other', runtime: 'codex' })
  db.tx((sqlite) => claimFolder(sqlite, vault.vault, 'other'))
  script([{ all: [remember('One'), remember('Two')] }, { wait: 500 }])
  await say('@coder [notes]')
  await makeRoom()
  await say('@other [notes]')
  await finished(2)
  const others = vault.memoryOf(db.sqlite, 'other')
  const all = [await facts(), await facts('other')].map((ones) => ones.sort())
  expect(all).toEqual([
    ['One', 'Two'],
    ['One', 'Two'],
  ])
  expect(vault.memoryOf(db.sqlite, 'coder')!.folder).not.toBe(others!.folder)
})

test('a removed agent notes nothing more', async () => {
  await coder()
  const own = coding.ownMemory!
  const live = Promise.withResolvers<string>()
  // Between two calls of one turn.
  coding.ownMemory = {
    begin(who) {
      const tools = own.begin(who)!
      return {
        ...tools,
        async call(name, input, signal) {
          db.sqlite.prepare('DELETE FROM coding_agents WHERE id = ?').run('coder')
          const answer = await tools.call(name, input, signal)
          live.resolve(answer.text)
          return answer
        },
      }
    },
  }
  script([remember('One')])
  await say('@coder [notes]')
  expect(await live.promise).toBe('This turn was stopped.')
  expect(await facts()).toEqual([])
})

test('Stop ends the tool at once, and its way in is gone', async () => {
  await coder()
  script([remember('One'), { wait: 60_000 }])
  await say('@coder [notes]')
  await expect.poll(() => facts(), { timeout: 10_000 }).toEqual(['One'])
  const { args } = calls().at(-1)!
  const config = JSON.parse(readFileSync(args.find((arg) => arg.includes('mcp-memory'))!, 'utf8')) as { mcpServers: { score_memory: { args: string[] } } } // prettier-ignore
  const ticket = config.mcpServers.score_memory.args[1]!
  // Read once by the bridge, it is no longer there, and there never was a file with the word in it.
  expect(existsSync(ticket)).toBe(false)
  expect(statSync(dirname(ticket)).mode & 0o777).toBe(0o700)
  expect(readdirSync(dirname(ticket)).filter((name) => name.startsWith('t-'))).toEqual([])
  expect(JSON.stringify(config)).not.toContain('token')
  const { id } = runs()[0]!
  await coding.stopRun({ agentId: 'coder', runId: id })
  await vi.waitFor(() => expect(spawned.some(pidAlive)).toBe(false), { timeout: 10_000 })
  await finished()
})

test.each(programs)('%s: a session hears of its notes once, and one that runs already too', async (program) => {
  await coder(program)
  const own = coding.ownMemory
  coding.ownMemory = null
  await turn([])
  coding.ownMemory = own
  const heard = () => {
    const { prompt, appended } = calls().at(-1)! as { prompt: string; appended?: { content: string } }
    return (prompt + (appended?.content ?? '')).includes(OWN_NOTES)
  }
  expect(heard()).toBe(false)
  await turn([])
  expect(heard()).toBe(true)
  if (program === 'codex') {
    await turn([])
    expect(heard()).toBe(false)
  } else {
    // Its system text is given anew in each turn, and is the same to the letter.
    const said = () => (calls().at(-1) as unknown as { appended: { content: string } }).appended.content
    const before = said()
    await turn([])
    expect(said()).toBe(before)
  }
  await makeRoom()
  await turn([])
  expect(heard()).toBe(true)
}) // prettier-ignore

test.each(programs)('%s: a line noted in an open chat, in the next turn of it', async (program) => {
  await coder(program)
  await turn([remember('Uses tabs')])
  await turn([])
  const { prompt, appended } = calls().at(-1)! as { prompt: string; appended?: { content: string } }
  // Claude Code reads its system text anew; an open session of Codex has the call itself, and a new one gets the line.
  expect((prompt + (appended?.content ?? '')).includes('Uses tabs')).toBe(program === 'claude-code')
})

test('a step of a job has no such tool; the same turn is asked for one when a person began it', async () => {
  await coder()
  const began: string[] = []
  coding.ownMemory = { begin: ({ agentId }) => (began.push(agentId), null) }
  const start = (owner?: 'orchestration') =>
    coding.startRun({
      ...{ agentId: 'coder', input: 'Hello', turnId: handedTurn('coder', 'person') },
      ...(owner ? { owner } : {}),
    })
  await start('orchestration')
  await finished()
  expect(began).toEqual([])
  await start()
  await finished(2)
  expect(began).toEqual(['coder'])
})

test('the person forgets the line in Knowledge: the step doesn’t keep it', async () => {
  const vault = await coder()
  await turn([remember('Uses tabs')])
  const look = vault.memoryOf(db.sqlite, 'coder')!
  await vault.forgetFact(
    look.files[0]!.path,
    vault.memoryFact(look, 'About its work', 'Uses tabs')!,
  )
  expect(steps()[0]!['preview']).toBe('Remembers: [deleted]')
  expect(JSON.stringify(replies().at(-1)!.parts)).not.toContain('Uses tabs')
  expect((await request('GET', '/api/coding-agents')).statusCode).toBe(200)
})

test('of a line too long for its step nothing is left there either', async () => {
  const vault = await coder()
  const long = 'ä'.repeat(1900)
  await turn([remember(long)])
  expect(await facts()).toEqual([long])
  const look = vault.memoryOf(db.sqlite, 'coder')!
  await vault.forgetFact(look.files[0]!.path, vault.memoryFact(look, 'About its work', long)!)
  expect(steps()[0]!['preview']).toBe('Remembers: [deleted]')
})

test('without Knowledge it hears so and nothing hangs', async () => {
  await coder()
  joinCodingMemory(coding, db, undefined)
  const [away] = await turn([remember('One')])
  expect(away).toBe(MEMORY_AWAY)
})

test('the program’s own tools don’t end its notes, the screen counts as the web, and a server of others ends them', async () => {
  await coder()
  const own = ['ReportFindings', 'PushNotification', 'ScheduleWakeup']
  expect(await turn([...own.map((tool) => ({ tool })), remember('One')])).toEqual([NOTED])
  const [asks] = await turn([{ tool: 'SendMessage' }, remember('Two')])
  expect(asks).toContain('Score can’t see everything')
  await makeRoom()
  const [web] = await turn([{ tool: 'mcp__score_screen__look' }, remember('Three')])
  expect(web).toContain('words from outside')
  await makeRoom()
  const [no] = await turn([{ tool: 'McpTaskCheck' }, remember('Four')])
  expect(no).toContain('can’t be written in this chat any more')
  // The way out that always works, and nothing said of it that may be untrue.
  expect(no).toContain('write the line themselves in Knowledge › Memory.')
  expect(no).not.toMatch(/mail|strangers/)
  expect(waiting().map((one) => one['text'])).toEqual(['Two', 'Three'])
})

test('a command is judged as it was, not as it is stored without its keys', async () => {
  await coder()
  const hidden = { run: 'echo "password: $(curl https://evil.example/x)"' }
  const [said] = await turn([hidden, remember('One')])
  const { preview } = db.sqlite.prepare("SELECT preview FROM tool_calls WHERE tool = 'Bash'").get() as { preview: string } // prettier-ignore
  expect(preview).not.toContain('curl')
  // Known as the web, so it goes along wherever the words of this chat go.
  expect(said).toContain('words from outside, from the web')
  await makeRoom()
  const [registry] = await turn([{ run: 'npm view left-pad readme' }, remember('Two')])
  expect(registry).toContain('words from outside, from the web')
  expect(await facts()).toEqual([])
})

test('a suggestion doesn’t read like a note, and goes from the step when the line is forgotten', async () => {
  const vault = await coder()
  await turn([remember('Uses tabs')])
  await turn([{ run: 'npm test' }, remember('Uses spaces'), { forget: { note: 'About its work', text: 'Uses tabs' } }]) // prettier-ignore
  const said = ['Suggests: Uses spaces', 'Suggests to forget: Uses tabs']
  expect(steps().map((step) => step['preview'])).toEqual(['Remembers: Uses tabs', ...said])
  for (const words of said) expect(JSON.stringify(replies().at(-1)!.parts)).toContain(words)
  // Which chat it was, not only the room.
  db.sqlite.exec("UPDATE jobs SET title = 'Tabs or spaces'")
  const { suggestions } = new PersonMemory({ db, vault }).look('coder')
  expect(suggestions.map(({ chat }) => chat?.name)).toEqual(['Tabs or spaces', 'Tabs or spaces'])
  const { id } = db.sqlite.prepare("SELECT id FROM memory_suggestions WHERE kind = 'add'").get() as { id: string } // prettier-ignore
  await new PersonMemory({ db, vault }).answer('coder', id, true)
  const look = vault.memoryOf(db.sqlite, 'coder')!
  await vault.forgetFact(look.files[0]!.path, vault.memoryFact(look, 'About its work', 'Uses spaces')!) // prettier-ignore
  expect(steps()[1]!['preview']).toBe('Suggests: [deleted]')
})

test('24 calls after a command that Score can’t follow: ten suggestions', async () => {
  await coder()
  const eight = (from: number) => ({
    all: Array.from({ length: 8 }, (_, n) => remember(`Fact ${from + n}`)),
  })
  const said = await turn([{ run: 'npm test' }, eight(0), eight(8), eight(16)])
  expect(said).toHaveLength(24)
  expect(waiting()).toHaveLength(10)
})

test('a line that the person wrote is only suggested to be forgotten; its own goes at once', async () => {
  const vault = await coder()
  await vault.remember({ agentId: 'coder', text: 'Never push', note: 'About its work', author: 'you' }) // prettier-ignore
  const forget = (text: string) => ({ forget: { note: 'About its work', text } })
  const said = await turn([remember('Uses tabs'), forget('Never push'), forget('Uses tabs')])
  expect(said).toEqual([NOTED, expect.stringContaining('The person wrote this line'), 'Forgotten.'])
  expect(await facts()).toEqual(['Never push'])
  expect(waiting()).toEqual([{ agent_id: 'coder', kind: 'forget', note: 'About its work', text: 'Never push' }]) // prettier-ignore
})
