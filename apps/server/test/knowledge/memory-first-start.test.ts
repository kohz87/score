import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { gitOut, makeVault, type Harness } from './helpers.ts'
import { lookAt, oldAgents, reopen, tell, WORK } from './memory-helpers.ts'

// RT.U2-13k: what the first start of this Score does to a folder that is there. Only what Score wrote for an agent it knows becomes
// that agent's memory; nothing is moved, deleted, staged or committed.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})

const summary = (agent: string, text = 'We talked.') =>
  `---\nagent: ${agent}\nsource: compaction\n---\n${text}\n`
const LIST = '# Memory of builder\n\nScore writes this list. Change a note’s `weight` (1–5).\n'

/** Every file with its content and its time, Git's own aside. */
const filesOf = (root: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.parentPath.includes('/.git'))
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [
        path.relative(root, file),
        `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, 'utf8')}`,
      ]),
  )

/** An older Score's folder: committed, with one change that nobody committed yet. */
async function world(
  files: Record<string, string>,
  agents: Record<string, boolean>,
  tracked = true,
) {
  // Git's commits have the time of this computer.
  let clock = Date.now()
  let before: Record<string, string> = {}
  h = await makeVault({
    now: () => (clock += 61_000),
    prepare(dir, vault, db) {
      for (const [rel, text] of Object.entries({ 'README.md': 'x\n', ...files })) {
        fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true })
        fs.writeFileSync(path.join(vault, rel), text)
      }
      gitOut(vault, 'init', '-q', '-b', 'main')
      gitOut(vault, 'add', ...(tracked ? ['-A'] : ['README.md']))
      gitOut(vault, 'commit', '-q', '-m', 'Mine')
      fs.appendFileSync(path.join(vault, 'README.md'), 'not yet\n')
      oldAgents(db, agents)
      before = filesOf(vault)
    },
  })
  expect(filesOf(h.vaultDir)).toEqual(before)
  expect(gitOut(h.vaultDir, 'log', '--format=%s').trim()).toBe('Mine')
  return h
}

test('a folder with only Score’s summaries is the agent’s: it stays where it is, stays in Git, and has its history', async () => {
  const at = 'Memory/builder/2026/11/2026-11-03 Plans.md'
  const { vault, vaultDir } = await world(
    { [at]: summary('builder'), 'Memory/builder/2026/11/index.md': LIST },
    { builder: false },
  )
  const look = lookAt(h!)!
  expect(look).toMatchObject({ folder: 'Memory/builder' })
  // The old list says nothing to an agent.
  expect(look.files.map((file) => file.path)).toEqual([at])
  expect(look.list).toContain('- 2026/11/2026-11-03 Plans')
  expect((await vault.history(at)).map(({ message }) => message)).toEqual(['Wrote the note'])

  // It goes on in Git as before; what is new there doesn't get in, also not by the person's own `git add`.
  const note = await vault.readNote(at)
  await vault.writeNote(at, { body: 'We talked twice.\n', etag: note.etag })
  await tell(h!, 'Ships on Fridays')
  gitOut(vaultDir, 'add', '-A')
  gitOut(vaultDir, 'commit', '-q', '-m', 'By hand', '--allow-empty')
  expect(gitOut(vaultDir, 'ls-files', 'Memory').trim().split('\n').sort()).toEqual([
    at,
    'Memory/builder/2026/11/index.md',
  ])
  expect(gitOut(vaultDir, 'log', '--format=%s', '--', at).trim().split('\n')).toEqual([
    `Update ${at}`,
    'Mine',
  ])
  const items = await vault.history(at)
  expect(items.map(({ message }) => message)).toEqual([
    expect.stringMatching(/^Corrected “We talked twice/),
    'Wrote the note',
  ])
  expect(await vault.version(at, items[1]!.commit)).toMatchObject({ body: 'We talked.\n' })
  // Its history was taken over once, not again at every look.
  await reopen(h!)
  expect(await h!.vault.history(at)).toEqual(items)
})

test('a line that was forgotten doesn’t come back with the history that Git has', async () => {
  const at = 'Memory/builder/2026/11/2026-11-03 Plans.md'
  const text = '- quokkas sleep at noon\n- Ships on Fridays'
  const { vault } = await world({ [at]: summary('builder', text) }, { builder: false })
  const { lines } = await vault.memoryKept(at)
  expect(lines.map((line) => line.text)).toEqual(['quokkas sleep at noon', 'Ships on Fridays'])
  expect(await vault.forgetFact(at, lines[0]!.id)).toBe(true)
  for (const { commit } of await vault.history(at))
    expect((await vault.version(at, commit)).body).not.toContain('quokkas')
})

test('a person’s own folder in Memory stays theirs, also when an agent has its name', async () => {
  const own = {
    'Memory/Childhood/Summer.md': 'We swam.\n',
    'Memory/Childhood/Map.pdf': '%PDF-1.4 x',
    // The name of an agent, and one summary of it among what the person put there.
    'Memory/builder/2026/11/2026-11-03 Plans.md': summary('builder'),
    'Memory/builder/My own.md': 'Mine\n',
    // Somebody else's summary, or one without a word of Score's.
    'Memory/reviewer/a.md': summary('builder'),
    'Memory/designer/a.md': 'source: compaction\n',
  }
  const { vault, vaultDir, db } = await world(own, {
    ...{ builder: false, reviewer: false, designer: false, lead: false },
  })
  const folders = db.sqlite.prepare('SELECT name FROM memory_folders ORDER BY name').all()
  expect(folders).toEqual([
    ...[{ name: 'builder 2' }, { name: 'designer 2' }, { name: 'lead' }, { name: 'reviewer 2' }],
  ])
  expect(lookAt(h!)).toMatchObject({ folder: 'Memory/builder 2', files: [] })
  await tell(h!, 'Ships on Fridays')
  expect(fs.existsSync(path.join(vaultDir, `Memory/builder 2/${WORK}.md`))).toBe(true)

  // An ordinary folder: found, changed, committed and moved like any other, and no agent reads it as its memory.
  for (const at of ['Memory/Childhood/Summer.md', 'Memory/builder/My own.md']) {
    expect(vault.inMemory(at)).toBe(false)
    const { etag, body } = await vault.readNote(at)
    await vault.writeNote(at, { body: `${body}More.\n`, etag })
    expect(gitOut(vaultDir, 'log', '-1', '--format=%s', '--', at).trim()).toBe(`Update ${at}`)
  }
  await vault.writeNote('Memory/Childhood/New.md', { body: 'x\n', etag: null })
  expect(gitOut(vaultDir, 'ls-files', 'Memory/Childhood')).toContain('New.md')
  await vault.moveNote('Memory/Childhood/Summer.md', 'Summer.md', true)
  expect(gitOut(vaultDir, 'ls-files', 'Memory')).not.toContain('builder 2')
})

test('the folder of an agent that is gone is closed, and only what is known now is taken over, once', async () => {
  const at = 'Memory/builder/2026/11/a.md'
  const { db } = await world({ [at]: summary('builder') }, { builder: true })
  expect(lookAt(h!)).toMatchObject({ folder: null, files: [] })
  expect(h!.vault.inMemory(at)).toBe(true)
  // A folder of summaries that appears later is nobody's memory.
  fs.mkdirSync(path.join(h!.vaultDir, 'Memory/tester'), { recursive: true })
  fs.writeFileSync(path.join(h!.vaultDir, 'Memory/tester/a.md'), summary('tester'))
  await reopen(h!)
  expect(h!.vault.inMemory('Memory/tester/a.md')).toBe(false)
  expect(db.sqlite.prepare('SELECT * FROM memory_old_agents').all()).toEqual([])
})

test('a disk that isn’t connected: nothing is written, forgotten or taken as deleted until the person says so', async () => {
  await world({ 'Plans.md': 'x\n' }, { builder: false })
  await tell(h!, 'Ships on Fridays')
  const { vault, vaultDir, db } = h!
  const away = `${vaultDir} away`
  const put = db.sqlite.prepare(
    "INSERT INTO score_memory (id, agent_id, text, written_by, run_id, created_at) VALUES ('m-000000000001', 'builder', 'Waits', 'person', NULL, '2026-11-01T00:00:00.000Z')",
  )
  const count = () =>
    ['knowledge_notes', 'memory_versions', 'score_memory'].map(
      (table) => db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!['n'],
    )
  put.run()
  const before = count()
  // Gone, and as the empty folder that a mount leaves behind.
  for (const empty of [false, true]) {
    fs.renameSync(vaultDir, away)
    if (empty) fs.mkdirSync(vaultDir)
    await vault.scanNow().catch(() => undefined)
    await vault.moveRows()
    expect(lookAt(h!)).toBeNull()
    await expect(tell(h!, 'New')).rejects.toMatchObject({ code: 'memory_away' })
    await expect(tell(h!, 'New', WORK, 'reviewer')).rejects.toMatchObject({ code: 'memory_away' })
    await expect(vault.writeNote('New.md', { body: 'x\n', etag: null })).rejects.toThrow()
    await expect(reopen(h!)).rejects.toThrow(/put any file into it/)
    expect(count()).toEqual(before)
    expect(fs.existsSync(vaultDir) ? fs.readdirSync(vaultDir) : []).toEqual([])
    if (empty) fs.rmdirSync(vaultDir)
    fs.renameSync(away, vaultDir)
  }
  await reopen(h!)
  expect(lookAt(h!)!.files.map(({ body }) => body)).toEqual(['- Ships on Fridays\n- Waits\n'])
  // The person means the empty folder.
  fs.renameSync(vaultDir, away)
  fs.mkdirSync(vaultDir)
  fs.writeFileSync(path.join(vaultDir, 'Yes.md'), 'x\n')
  await reopen(h!)
  expect(lookAt(h!)).toMatchObject({ files: [] })
  expect((await h!.vault.history(`Memory/builder/${WORK}.md`)).length).toBeGreaterThan(1)
})

test('a demo gets a new folder with the sample notes at each start, with the same database', async () => {
  h = await makeVault({ seed: true })
  const names = fs.readdirSync(h.vaultDir).sort()
  await h.vault.close()
  const next = path.join(h.dir, 'next')
  fs.mkdirSync(next)
  h.vault = new KnowledgeVault({ vault: next, db: h.db, seed: true, watch: false, emit: () => {} })
  await h.vault.start()
  expect(names).toContain('README.md')
  expect(fs.readdirSync(next).sort()).toEqual(names)
  await tell(h, 'Ships on Fridays')
  expect(lookAt(h)!.files.map(({ body }) => body)).toEqual(['- Ships on Fridays\n'])
})
