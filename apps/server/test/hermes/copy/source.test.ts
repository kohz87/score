import fc from 'fast-check'
import fs from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import type { HermesSource } from '../../../src/domain/hermes-copy/types.ts'
import { createFakeCopySource, PLANTED_KEY } from '../../../src/hermes/fake/copy-source.ts'
import { KEY_REMOVED } from '../../../src/hermes/live/copy-safe.ts'
import type { CopyReads } from '../../../src/hermes/live/copy-source.ts'
import { registerKnownSecret } from '../../../src/redact.ts'
import { anyKey, keyLines, pemMarker, shapedKey } from '../../helpers/made-up-keys.ts'
import {
  addTask,
  madeUpHermes,
  skillFile,
  textsIn,
  treeOf,
  type MadeUpHermes,
} from './source-helpers.ts'

let hermes: MadeUpHermes
beforeEach(() => {
  hermes = madeUpHermes()
})
afterEach(() => {
  vi.restoreAllMocks()
  hermes.remove()
})

const everything = async (source: HermesSource, id = 'lead') => ({
  texts: await source.texts(id),
  model: await source.model(id),
  notes: await source.notes(id),
  skills: await source.skills(id),
  jobs: await source.jobs(id),
  tasks: await source.tasks(id),
  extras: await source.extras(id),
})

/** The same text in every place of the folder and the port where somebody can write one. */
function plant(text: string) {
  hermes.write('profile.yaml', `description: ${JSON.stringify(text)}\n`)
  hermes.write('SOUL.md', text)
  hermes.write('AGENTS.md', text)
  hermes.write('config.yaml', 'model: x\n')
  hermes.write('memories/MEMORY.md', `${text}\n§\nplain`)
  hermes.write('memories/USER.md', text)
  hermes.write('skills/team/plan/SKILL.md', skillFile('plan', text))
  hermes.write(
    'cron/jobs.json',
    JSON.stringify({ jobs: [{ id: 'j1', name: text, prompt: text, schedule_display: text }] }),
  )
  hermes.answers.readApprovals = async () => ({ mode: 'smart', allowlist: [text], deny: [text] })
}
/** 3 texts, 2 notes, a skill, 3 of a job, 2 rules; and of the task its title, body, note and comment. */
const PLACES = 15

describe('notes', () => {
  test('come back whole and in order (property)', async () => {
    const line = fc.oneof(
      fc.string({ maxLength: 30 }),
      fc.constantFrom('a § b', '§§', '§ x', 'x §', 'ä€😀', '- list', ''),
    )
    // The separator is a line of its own; Hermes trims an entry when it writes it.
    const note = fc
      .array(line, { minLength: 1, maxLength: 5 })
      .map((lines) =>
        lines
          .filter((one) => one !== '§')
          .join('\n')
          .trim(),
      )
      .filter((text) => text !== '' && text !== '§')
    await fc.assert(
      fc.asyncProperty(
        fc.array(note, { maxLength: 8 }),
        fc.array(note, { maxLength: 4 }),
        fc.constantFrom('\n', '\r\n'),
        async (work, person, end) => {
          const whole = (notes: string[]) => notes.join('\n§\n').replaceAll('\n', end)
          hermes.write('memories/MEMORY.md', whole(work))
          hermes.write('memories/USER.md', whole(person))
          const as = (about: string) => (text: string) => ({
            about,
            text: text.replaceAll('\n', end),
          })
          expect(await hermes.source().notes('lead')).toEqual([
            ...work.map(as('work')),
            ...person.map(as('person')),
          ])
        },
      ),
      { numRuns: 100 },
    )
  })

  test('256 KB is read whole, a byte more is an error; no file and an empty one are none', async () => {
    expect(await hermes.source().notes('lead')).toEqual([])
    hermes.write('memories/USER.md', '')
    const long = 'x'.repeat(256 * 1024)
    hermes.write('memories/MEMORY.md', long)
    expect(await hermes.source().notes('lead')).toEqual([{ about: 'work', text: long }])
    hermes.write('memories/MEMORY.md', `${long}x`)
    await expect(hermes.source().notes('lead')).rejects.toThrow(
      'Couldn’t read the notes from Hermes. MEMORY.md: It is larger than 256 KB.',
    )
  })

  test('bytes that are no text, a linked file and a linked folder are errors, not "no notes"', async () => {
    const file = hermes.write('memories/MEMORY.md', Buffer.from([0x61, 0xff, 0xfe]))
    await expect(hermes.source().notes('lead')).rejects.toThrow('isn’t text')
    fs.rmSync(file)
    fs.symlinkSync(hermes.write('elsewhere.md', 'x'), file)
    await expect(hermes.source().notes('lead')).rejects.toThrow('link')
    fs.rmSync(join(hermes.home, 'memories'), { recursive: true })
    fs.mkdirSync(join(hermes.home, 'other'))
    fs.symlinkSync(join(hermes.home, 'other'), join(hermes.home, 'memories'))
    await expect(hermes.source().notes('lead')).rejects.toThrow('link')
  })

  test('a folder that is closed to this user is an error', async () => {
    const folder = join(hermes.home, 'memories')
    hermes.write('memories/MEMORY.md', 'x')
    fs.chmodSync(folder, 0)
    try {
      await expect(hermes.source().notes('lead')).rejects.toThrow('Couldn’t read the notes')
    } finally {
      fs.chmodSync(folder, 0o700)
    }
  })
})

describe('role and instructions', () => {
  test('a role over several lines is whole; missing files are null, an empty one is empty', async () => {
    hermes.write('profile.yaml', 'description: Plans the work\n  and looks at it again.\n')
    hermes.write('SOUL.md', '')
    expect(await hermes.source().texts('lead')).toEqual({
      role: 'Plans the work and looks at it again.',
      soul: '',
      agents: null,
    })
  })

  test('broken YAML is an error, and no profile.yaml is no role', async () => {
    expect((await hermes.source().texts('lead')).role).toBe('')
    for (const broken of ['description: "open', 'description: [a', 'a: b: c', '- a\n b: ]']) {
      hermes.write('profile.yaml', broken)
      await expect(hermes.source().texts('lead')).rejects.toThrow('profile.yaml')
    }
  })
})

test('a planted key leaves in no part, and the text around it stays (property)', async () => {
  const db = hermes.board()
  addTask(db, 't1', {})
  db.exec(
    "INSERT INTO task_comments (task_id, author, body, created_at) VALUES ('t1', 'lead', '', 1)",
  )
  // Without its END, a short last line can't be told from a word after the key (redact-keys.ts): only full ones there.
  const pem = fc
    .tuple(keyLines, fc.boolean())
    .map(([lines, closed]) =>
      [pemMarker('BEGIN'), ...(closed ? [...lines, pemMarker('END')] : lines.slice(0, -1))].join(
        '\n',
      ),
    )
  const known = anyKey.map((key) => {
    registerKnownSecret(key)
    return key
  })
  await fc.assert(
    fc.asyncProperty(fc.oneof(shapedKey, pem, known), async (key) => {
      const text = `before ${key}\nafter it.`
      plant(text)
      db.prepare('UPDATE tasks SET title = ?, body = ?, result = ?').run(text, text, text)
      db.prepare('UPDATE task_comments SET body = ?').run(text)
      const found = await everything(hermes.source())
      const texts = textsIn(found)
      const secret = key.includes('\n') ? key.split('\n')[1]! : key
      // Compared as true or false: a failed test must not print a key either.
      expect(texts.some((one) => one.includes(secret))).toBe(false)
      const kept = texts.filter((one) => one.includes('before [redacted]\nafter it.'))
      expect(kept.length).toBe(PLACES)
      expect(found.jobs[0]!.left).toContain(KEY_REMOVED)
      expect(found.tasks[0]!.left).toContain(KEY_REMOVED)
      expect(found.skills[0]!.left).toEqual([{ path: 'SKILL.md', why: KEY_REMOVED }])
    }),
    { numRuns: 60 },
  )
})

/** Names of files with a sign-in that no key of a known form gives away, in the letters people use. */
const KEY_FILES = [
  ...[
    'token.json',
    'google_token.json',
    'refreshToken.txt',
    'prod.env',
    'PROD.ENV.local',
    'env.sh',
  ],
  ...['id_rsa', 'ID_ED25519.pub', 'service-account.json', 'ServiceAccount.json', 'cookies.txt'],
  ...['Cookies', 'server.pem', 'SERVER.PEM.bak', 'tls.Key', 'client.p12', 'Credentials.json'],
]
const PLAIN = ['environment.md', 'keyboard.md', 'tokenizer.md', 'valid_id.md']

test('secret files are never opened, and nothing in the folder changes', async () => {
  plant('Nothing special.')
  const db = hermes.board()
  addTask(db, 't1', {})
  db.close()
  for (const folder of ['', '../../../', 'skills/team/plan/'])
    for (const name of ['.env', 'auth.json', 'state.db']) hermes.write(`${folder}${name}`, 'trap')
  for (const name of KEY_FILES) hermes.write(`skills/team/plan/${name}`, 'trap')
  for (const name of PLAIN) hermes.write(`skills/team/plan/${name}`, 'Text.')
  hermes.write('sessions/s1.json', 'trap')
  const opened: string[] = []
  for (const name of ['openSync', 'readFileSync', 'open', 'readFile'] as const) {
    const real = fs[name] as (...args: unknown[]) => unknown
    vi.spyOn(fs, name).mockImplementation(((path: unknown, ...rest: unknown[]) => {
      opened.push(String(path).slice(hermes.home.length + 1))
      if (
        /\.env|auth\.json|state\.db|s1\.json/.test(String(path)) ||
        KEY_FILES.some((name) => String(path).endsWith(`/${name}`))
      )
        throw new Error('A trap was opened')
      return real.call(fs, path, ...rest)
    }) as never)
  }
  const read = await everything(hermes.source())
  vi.restoreAllMocks()
  expect(opened.sort()).toEqual(
    [
      ...['AGENTS.md', 'SOUL.md', 'cron/jobs.json', 'memories/MEMORY.md', 'memories/USER.md'],
      ...['profile.yaml', ...['SKILL.md', ...PLAIN].map((name) => `skills/team/plan/${name}`)],
    ].sort(),
  )
  expect(read.skills[0]!.left.map(({ path }) => path).sort()).toEqual(
    ['.env', 'auth.json', 'state.db', ...KEY_FILES].sort(),
  )
  const before = treeOf(hermes.root)
  await everything(hermes.source())
  expect(treeOf(hermes.root)).toEqual(before)
})

test('no part writes, starts a program or knows the database of sessions (static)', () => {
  const live = fileURLToPath(new URL('../../../src/hermes/live/', import.meta.url))
  const files = fs.readdirSync(live).filter((name) => name.startsWith('copy-'))
  expect(files).toHaveLength(5)
  for (const name of files)
    expect(fs.readFileSync(join(live, name), 'utf8')).not.toMatch(
      /write(?:File|Sync)|append|mkdir|rename|unlink|rmSync|chmod|utimes|copyFile|child_process|cli\.ts|stateDb|O_(?:RDWR|WRONLY|CREAT)|INSERT|UPDATE |DELETE /,
    )
})

test('the source gets only members of the port that read (types), and only the wiring makes one', () => {
  type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
  const reads: Same<
    keyof CopyReads,
    | 'status'
    | 'listAgentDetails'
    | 'readAgentFile'
    | 'readModelSettings'
    | 'readApprovals'
    | 'listProviders'
    | 'listAgentChannels'
    | 'listOutsideSessions'
  > = true
  expect(reads).toBe(true)
  const src = fileURLToPath(new URL('../../../src/', import.meta.url))
  const makers = fs
    .readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts'))
    .filter((path) => fs.readFileSync(join(src, path), 'utf8').includes('createCopySource('))
  // `hermes/index.ts` picks the real or the made-up one, and one line of the start-up asks it for the server's only one.
  expect(makers.sort()).toEqual(['hermes/index.ts', 'hermes/live/copy-source.ts'])
})

describe('limits and unknowns', () => {
  test('too much and too long are errors with the name of the part', async () => {
    hermes.write('memories/MEMORY.md', 'x'.repeat(2000))
    await expect(hermes.source({ ms: 10_000, bytes: 1024 }).notes('lead')).rejects.toThrow(
      /the notes from Hermes\. This agent has more than/,
    )
    hermes.write('config.yaml', 'x')
    hermes.answers.listProviders = () => new Promise(() => {})
    await expect(hermes.source({ ms: 30, bytes: 1024 }).model('lead')).rejects.toThrow(
      /the model from Hermes\. Reading took longer/,
    )
  })

  test('parts read at the same time share the limits, one after another they don’t', async () => {
    hermes.write('memories/MEMORY.md', 'x'.repeat(700))
    hermes.write('SOUL.md', 'x'.repeat(700))
    const source = hermes.source({ ms: 10_000, bytes: 1024 })
    const both = await Promise.allSettled([source.notes('lead'), source.texts('lead')])
    expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    await source.notes('lead')
    await source.texts('lead')
  })

  test('an agent that isn’t there is not found', async () => {
    for (const id of ['nobody', '../lead', ''])
      await expect(hermes.source().notes(id)).rejects.toMatchObject({ status: 404 })
  })

  test('the model: none, unknown, and how its provider is signed in', async () => {
    expect(await hermes.source().model('lead')).toBeNull()
    hermes.write('config.yaml', 'x')
    expect(await hermes.source().model('lead')).toEqual({
      provider: 'openrouter',
      model: 'example/large',
      fallbacks: [{ provider: 'openrouter', model: 'example/small' }],
      signIn: 'key',
    })
    const via = (provider: string) => {
      hermes.answers.listAgentDetails = async () =>
        [{ id: 'lead', model: { id: 'm', via: provider } }] as never
    }
    via('openai-codex')
    expect((await hermes.source().model('lead'))!.signIn).toBe('chatgpt')
    via('nous')
    expect((await hermes.source().model('lead'))!.signIn).toBe('other')
    via('Hermes configuration')
    expect(await hermes.source().model('lead')).toMatchObject({
      provider: 'unknown',
      signIn: 'other',
    })
    hermes.answers.listAgentDetails = async () => [{ id: 'lead', model: null }] as never
    await expect(hermes.source().model('lead')).rejects.toThrow('didn’t say')
  })

  test('extras: unknown is never "none"', async () => {
    expect(await hermes.source().extras('lead')).toEqual({
      approvals: ['Mode: smart', 'Always allowed: git push', 'Never allowed: rm *'],
      tools: ['Web search'],
      channels: [],
      outsideSessions: 0,
      gateway: 'on',
    })
    hermes.answers.listOutsideSessions = async () => ({ items: [], unavailable: ['lead'] })
    hermes.answers.status = () =>
      ({ hermes: { reachable: false, servedProfiles: ['lead'] } }) as never
    expect(await hermes.source().extras('lead')).toMatchObject({
      outsideSessions: null,
      gateway: 'unknown',
    })
    // The port's list is cut at 200.
    hermes.answers.listOutsideSessions = async () => ({
      items: Array.from({ length: 200 }, () => ({})) as never,
      unavailable: [],
    })
    expect((await hermes.source().extras('lead')).outsideSessions).toBeNull()
    hermes.answers.listAgentDetails = async () => [{ id: 'lead', tools: [] }] as never
    await expect(hermes.source().extras('lead')).rejects.toThrow('which tools')
    hermes.write('gateway_state.json', '{broken')
    await expect(hermes.source().extras('lead')).rejects.toThrow('gateway')
  })
})

const Text = z.string()
const Some = Text.min(1)
const Left = z.array(Some)
const Shape = z.strictObject({
  texts: z.strictObject({ role: Text, soul: Text.nullable(), agents: Text.nullable() }),
  model: z
    .strictObject({
      provider: Some,
      model: Some,
      fallbacks: z.array(z.strictObject({ provider: Some, model: Some })),
      signIn: z.enum(['key', 'chatgpt', 'other']),
    })
    .nullable(),
  notes: z.array(z.strictObject({ about: z.enum(['work', 'person']), text: Some })),
  skills: z.array(
    z.strictObject({
      name: Some,
      builtin: z.boolean(),
      files: z.array(z.strictObject({ path: Some, text: Text })),
      left: z.array(z.strictObject({ path: Some, why: Some })),
    }),
  ),
  jobs: z.array(
    z.strictObject({
      id: Some,
      name: Text,
      prompt: Text,
      schedule: z.strictObject({ text: Text, at: Text.nullable() }),
      timezone: Some.nullable(),
      enabled: z.boolean(),
      runsLeft: z.int().nonnegative().nullable(),
      model: z.strictObject({ model: Some, provider: Some.nullable() }).nullable(),
      left: Left,
    }),
  ),
  tasks: z.array(
    z.strictObject({
      board: Some,
      id: Some,
      title: Text,
      body: Text,
      status: Text,
      assignee: Some.nullable(),
      note: Text.nullable(),
      createdAt: z.iso.datetime().nullable(),
      completedAt: z.iso.datetime().nullable(),
      comments: z.array(z.strictObject({ author: Text, at: z.iso.datetime(), text: Text })),
      waitsFor: z.array(z.strictObject({ board: Some, id: Some, title: Text })),
      left: Left,
    }),
  ),
  extras: z.strictObject({
    approvals: Left,
    tools: Left,
    channels: Left,
    outsideSessions: z.int().nonnegative().nullable(),
    gateway: z.enum(['on', 'off', 'unknown']),
  }),
})

test('the real and the made-up source have the same shape, and no key', async () => {
  plant(`Uses ${PLANTED_KEY} here.`)
  addTask(hermes.board(), 't1', {})
  const fake = createFakeCopySource()
  const all = [
    await everything(hermes.source()),
    ...(await Promise.all(['lead', 'builder', 'designer'].map((id) => everything(fake, id)))),
  ]
  for (const one of all) {
    expect(Shape.parse(one)).toEqual(one)
    expect(textsIn(one).some((text) => text.includes(PLANTED_KEY))).toBe(false)
  }
  const [, lead, builder] = all
  for (const part of ['texts', 'notes', 'skills', 'jobs', 'tasks', 'extras'] as const)
    expect(textsIn(lead![part]).some((text) => text.includes('[redacted]'))).toBe(true)
  expect(lead!.notes.map(({ text }) => text.length)).toContain(5000)
  expect(lead!.skills[0]!.name).toBe(builder!.skills[0]!.name)
  expect(lead!.skills[0]!.files).not.toEqual(builder!.skills[0]!.files)
  await expect(fake.notes('nobody')).rejects.toMatchObject({ status: 404 })
})
