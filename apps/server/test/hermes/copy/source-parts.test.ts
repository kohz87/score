import fc from 'fast-check'
import fs from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { ZONE_UNKNOWN } from '../../../src/hermes/live/copy-jobs.ts'
import { bundledHash } from '../../../src/hermes/live/copy-skills.ts'
import { addTask, madeUpHermes, skillFile, treeOf, type MadeUpHermes } from './source-helpers.ts'

let hermes: MadeUpHermes
beforeEach(() => {
  hermes = madeUpHermes()
})
afterEach(() => hermes.remove())

describe('skills', () => {
  const skills = () => hermes.source().skills('lead')

  test('every file of a skill is among its files or named with a reason (property)', async () => {
    const name = fc.constantFrom(
      ...['a.md', 'b.sh', 'c.bin', '.hidden', 'auth.json', 'my-secret.txt', 'big.md', 'x.pem'],
      ...['token.json', 'prod.env', 'Cookies.txt'],
    )
    const folder = fc.constantFrom('', 'scripts/', 'references/deep/', 'secrets/', '.git/')
    const contentOf = (path: string) => {
      if (path.endsWith('.bin')) return Buffer.from([0, 255])
      return path.endsWith('big.md') ? 'x'.repeat(262_145) : `text of ${path}`
    }
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(
          fc.tuple(folder, name).map((parts) => parts.join('')),
          { maxLength: 12 },
        ),
        async (paths) => {
          fs.rmSync(join(hermes.home, 'skills'), { recursive: true, force: true })
          hermes.write('skills/team/plan/SKILL.md', skillFile('plan'))
          for (const path of paths) hermes.write(`skills/team/plan/${path}`, contentOf(path))
          const [skill, ...others] = await skills()
          expect(others).toEqual([])
          const files = new Map(skill!.files.map((file) => [file.path, file.text]))
          for (const path of paths) {
            const reason = skill!.left.find(
              (one) => one.path === path || path.startsWith(`${one.path}/`),
            )
            expect([path, files.has(path) !== Boolean(reason?.why)]).toEqual([path, true])
            if (files.has(path)) expect(files.get(path)).toBe(`text of ${path}`)
          }
          expect(files.size + skill!.left.length).toBeLessThanOrEqual(paths.length + 1)
        },
      ),
      { numRuns: 60 },
    )
  })

  test('2,000 files: the first 64 with SKILL.md, and the number of the others', async () => {
    hermes.write('skills/big/SKILL.md', skillFile('big'))
    for (let i = 0; i < 2000; i++) hermes.write(`skills/big/A${i}.md`, 'x')
    const [skill] = await skills()
    expect(skill!.files).toHaveLength(64)
    expect(skill!.files[0]!.path).toBe('SKILL.md')
    expect(skill!.left).toEqual([{ path: '.', why: '1937 more files: a skill has at most 64.' }])
  })

  test('links, and folders Score can’t look into, are named', async () => {
    hermes.write('elsewhere/SKILL.md', skillFile('linked'))
    for (const name of ['real', 'closed', 'credentials', 'github-auth'])
      hermes.write(`skills/${name}/SKILL.md`, skillFile(name))
    fs.symlinkSync(join(hermes.home, 'elsewhere'), join(hermes.home, 'skills/linked'))
    fs.symlinkSync(join(hermes.home, 'elsewhere/SKILL.md'), join(hermes.home, 'skills/real/b.md'))
    const closed = join(hermes.home, 'skills/closed')
    fs.chmodSync(closed, 0)
    try {
      const found = await skills()
      expect(found.map(({ name, files }) => [name, files.length])).toEqual([
        ['closed', 0],
        ['credentials', 0],
        ['github-auth', 1],
        ['linked', 0],
        ['real', 1],
      ])
      expect(found[4]!.left).toEqual([{ path: 'b.md', why: expect.stringContaining('link') }])
      for (const one of [found[0]!, found[1]!, found[3]!])
        expect(one.left).toEqual([{ path: '.', why: expect.any(String) }])
    } finally {
      fs.chmodSync(closed, 0o700)
    }
    fs.renameSync(join(hermes.home, 'skills'), join(hermes.home, 'moved'))
    fs.symlinkSync(join(hermes.home, 'moved'), join(hermes.home, 'skills'))
    await expect(skills()).rejects.toThrow('Couldn’t read the skills')
  })

  test('one that came with Hermes is known by its hash only', async () => {
    const file = { path: 'SKILL.md', bytes: Buffer.from(skillFile('plan')) }
    const extra = { path: 'scripts/a.sh', bytes: Buffer.from('ls') }
    hermes.write('skills/plan/SKILL.md', file.bytes)
    hermes.write('skills/plan/scripts/a.sh', extra.bytes)
    const builtin = async () => (await skills())[0]!.builtin
    expect(await builtin()).toBe(false)
    hermes.write('skills/.bundled_manifest', 'plan\n')
    expect(await builtin()).toBe(false)
    hermes.write('skills/.bundled_manifest', `other:1\nplan:${bundledHash([extra, file])}\n`)
    expect(await builtin()).toBe(true)
    hermes.write('skills/plan/scripts/a.sh', 'ls -l')
    expect(await builtin()).toBe(false)
  })
})

describe('repeating jobs', () => {
  const jobs = (...rows: unknown[]) => {
    hermes.write('cron/jobs.json', JSON.stringify({ jobs: rows }))
    return hermes.source().jobs('lead')
  }
  const base = {
    id: 'a1',
    name: 'Overview',
    prompt: 'x'.repeat(5000),
    schedule: { kind: 'cron', expr: '0 9 * * *', display: '0 9 * * *' },
    schedule_display: '0 9 * * *',
    timezone: 'Europe/Berlin',
    repeat: { times: null, completed: 3 },
    enabled: true,
    state: 'scheduled',
    created_at: '2026-10-01T08:00:00+00:00',
    last_status: 'ok',
    deliver: 'local',
    skills: [],
    script: null,
  }

  test('a plain one has everything and leaves nothing', async () => {
    expect(await jobs(base)).toEqual([
      {
        id: 'a1',
        name: 'Overview',
        prompt: base.prompt,
        schedule: { text: '0 9 * * *', at: null },
        timezone: 'Europe/Berlin',
        enabled: true,
        runsLeft: null,
        model: null,
        left: [],
      },
    ])
  })

  test('every field that is set and isn’t used is named, new ones of Hermes too (property)', async () => {
    const empty = [null, '', false, [], {}] as const
    const extra = fc.dictionary(
      fc.constantFrom('script', 'no_agent', 'context_from', 'enabled_toolsets', 'workdir', 'newer'),
      fc.record({
        set: fc.boolean(),
        empty: fc.constantFrom<unknown>(...empty),
        full: fc.constantFrom<unknown>('x', true, ['a'], { a: 1 }, 7),
      }),
    )
    await fc.assert(
      fc.asyncProperty(extra, async (fields) => {
        const values = Object.entries(fields).map(([name, one]) => [
          name,
          one.set ? one.full : one.empty,
        ])
        const [job] = await jobs({ ...base, ...Object.fromEntries(values) })
        const set = Object.keys(fields).filter((name) => fields[name]!.set)
        expect(job!.left.toSorted()).toEqual(set.toSorted())
      }),
      { numRuns: 60 },
    )
  })

  test('delivery, model, repeat, one time, and a zone that isn’t known', async () => {
    const [sent, pinned, once, naive, every, off] = await jobs(
      { ...base, deliver: 'telegram', provider: 'openrouter' },
      { ...base, model: 'm', provider: 'openrouter', repeat: { times: 5, completed: 2 } },
      { ...base, timezone: null, schedule: { kind: 'once', run_at: '2027-01-04T09:00:00+01:00' } },
      { ...base, timezone: null, schedule: { kind: 'once', run_at: '2027-01-04T09:00:00' } },
      { ...base, timezone: null, schedule: { kind: 'interval', minutes: 60 } },
      { ...base, timezone: null, enabled: false, schedule_display: null },
    )
    expect(sent!.left.toSorted()).toEqual(['deliver', 'provider'])
    expect(pinned).toMatchObject({
      model: { model: 'm', provider: 'openrouter' },
      runsLeft: 3,
      left: [],
    })
    expect(once).toMatchObject({ schedule: { at: '2027-01-04T08:00:00.000Z' }, left: [] })
    expect(naive).toMatchObject({ schedule: { at: '2027-01-04T09:00:00' }, left: [ZONE_UNKNOWN] })
    expect(every!.left).toEqual([])
    expect(off).toMatchObject({
      enabled: false,
      schedule: { text: '0 9 * * *' },
      left: [ZONE_UNKNOWN],
    })
  })

  test('no file is no jobs; a broken file or a broken entry is an error', async () => {
    expect(await hermes.source().jobs('lead')).toEqual([])
    await expect(jobs(base, { name: 'No id' })).rejects.toThrow('Job 2 in its list')
    hermes.write('cron/jobs.json', '{"jobs": [')
    await expect(hermes.source().jobs('lead')).rejects.toThrow('Couldn’t read the repeating jobs')
  })
})

describe('tasks', () => {
  const now = () => Math.floor(Date.now() / 1000)
  const tasks = () => hermes.source().tasks('lead')

  test('open ones and those done lately, of this agent and of nobody', async () => {
    const db = hermes.board()
    addTask(db, 'open', { status: 'something new' })
    addTask(db, 'nobody', { assignee: null, status: 'triage' })
    addTask(db, 'other', { assignee: 'builder' })
    addTask(db, 'late', { status: 'done', completed_at: now() - 5 * 86400, result: 'It works.' })
    addTask(db, 'old', { status: 'done', completed_at: now() - 31 * 86400 })
    addTask(db, 'when', { status: 'done' })
    addTask(db, 'away', { status: 'archived' })
    const found = await tasks()
    expect(found.map(({ id }) => id)).toEqual(['open', 'nobody', 'late', 'when'])
    expect(found[0]).toMatchObject({ status: 'something new', completedAt: null, left: [] })
    expect(found[1]!.assignee).toBeNull()
    expect(found[2]).toMatchObject({ note: 'It works.', completedAt: expect.any(String) })
    expect(found[3]!.completedAt).toBeNull()
  })

  test('why it is blocked, what a review said, comments, links and what stays behind', async () => {
    const db = hermes.board()
    addTask(db, 'first', { assignee: 'builder', title: 'The first' })
    addTask(db, 'b', { status: 'blocked', priority: 3, skills: '["x"]', result: 'So far.' })
    addTask(db, 'r', { workspace_path: '/srv/app', body: 'x'.repeat(40_000) })
    const event = db.prepare(
      'INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, ?, ?, 1)',
    )
    event.run('b', 'blocked', '{"reason":"Old"}')
    event.run('b', 'blocked', '{"reason":"Which budget?"}')
    // More than the 50 events that the Tasks page looks at.
    for (let i = 0; i < 60; i++) event.run('b', 'heartbeat', null)
    event.run('r', 'changes_requested', '{"reason":"Too long."}')
    db.exec(`
      INSERT INTO task_links VALUES ('first', 'b'), ('gone', 'b');
      INSERT INTO task_comments (task_id, author, body, created_at) VALUES ('b', 'score', 'Hi', 1);
      INSERT INTO task_attachments (task_id, filename, stored_path, created_at)
        VALUES ('b', 'a', 'a', 1);
    `)
    const [b, r] = await tasks()
    expect(b).toMatchObject({
      note: 'Which budget?',
      comments: [{ author: 'you', at: '1970-01-01T00:00:01.000Z', text: 'Hi' }],
      waitsFor: [
        { board: 'default', id: 'first', title: 'The first' },
        { board: 'default', id: 'gone', title: 'gone' },
      ],
      left: ['priority', 'skills', 'result', 'attachments'],
    })
    expect(r).toMatchObject({ note: 'Too long.', left: ['workspace_path'] })
    expect(r!.body).toHaveLength(40_000)
  })

  test('a board at rest gets no new files; one in use is read with its newest rows', async () => {
    const db = hermes.board()
    addTask(db, 'a', {})
    // In use: the row is in the log only.
    expect(fs.statSync(join(hermes.root, 'kanban.db-wal')).size).toBeGreaterThan(0)
    const names = fs.readdirSync(hermes.root)
    expect(await tasks()).toHaveLength(1)
    expect(fs.readdirSync(hermes.root)).toEqual(names)
    db.close()
    const before = treeOf(hermes.root)
    expect(before.some((line) => line.startsWith('kanban.db-'))).toBe(false)
    expect(await tasks()).toHaveLength(1)
    expect(treeOf(hermes.root)).toEqual(before)
  })

  test('no board is no tasks; a broken, linked or half-closed one is an error', async () => {
    expect(await tasks()).toEqual([])
    const path = join(hermes.root, 'kanban.db')
    fs.writeFileSync(path, 'not a database at all')
    await expect(tasks()).rejects.toThrow('Couldn’t read the tasks')
    fs.writeFileSync(`${path}-wal`, 'x')
    await expect(tasks()).rejects.toThrow('wasn’t closed properly')
    fs.rmSync(path)
    fs.symlinkSync(hermes.write('b.db', ''), path)
    await expect(tasks()).rejects.toThrow('link')
  })
})
