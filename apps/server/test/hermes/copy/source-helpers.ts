import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentDetail } from '@score/contract'
import { createCopySource, type CopyReads } from '../../../src/hermes/live/copy-source.ts'
import { readRegularFile } from '../../../src/hermes/live/memory.ts'
import { buildFixture } from '../../fixtures/hermes/sqlite-fixture.ts'

/** A made-up Hermes folder with the agent `lead`, and what the port would say of it. */
export function madeUpHermes() {
  const root = fs.mkdtempSync(join(tmpdir(), 'score-copy-'))
  const home = join(root, 'profiles', 'lead')
  fs.mkdirSync(home, { recursive: true })
  const write = (path: string, text: string | Buffer) => {
    const whole = join(home, path)
    fs.mkdirSync(dirname(whole), { recursive: true })
    fs.writeFileSync(whole, text)
    return whole
  }
  const answers: { -readonly [K in keyof CopyReads]?: CopyReads[K] } = {}
  const port: CopyReads = {
    status: () => ({ hermes: { reachable: true, servedProfiles: ['lead'] } }) as never,
    listAgentDetails: async () => [
      {
        id: 'lead',
        model: { id: 'example/large', label: 'x', via: 'openrouter', fallback: null },
        tools: [
          { id: 'web', label: 'Web search', kind: 'builtin', enabled: true },
          { id: 'tts', label: 'Speech', kind: 'builtin', enabled: false },
        ],
      } as unknown as AgentDetail,
    ],
    readAgentFile: async (_id, file) => ({
      content: readRegularFile(join(home, file))?.bytes.toString('utf8') ?? '',
      etag: 'e',
    }),
    readModelSettings: async () => ({
      effort: null,
      fallbacks: [{ provider: 'openrouter', model: 'example/small' }],
      fallbacksEditable: true,
      aliases: [],
      speech: {
        stt: { provider: null, model: null },
        tts: { provider: null, model: null, voice: null },
      },
    }),
    readApprovals: async () => ({ mode: 'smart', allowlist: ['git push'], deny: ['rm *'] }),
    listProviders: async () => [
      { id: 'openrouter', label: 'OpenRouter', status: 'connected', detail: 'API key (1)' },
    ],
    listAgentChannels: async () => ({ items: [] }),
    listOutsideSessions: async () => ({ items: [], unavailable: [] }),
  }
  const connections: DatabaseSync[] = []
  return {
    root,
    home,
    write,
    /** What a test sets here is said instead. */
    answers,
    source: (limits?: { ms: number; bytes: number }) =>
      createCopySource({ hermesHome: root, port: { ...port, ...answers } }, limits),
    board() {
      const db = buildFixture(join(root, 'kanban.db'), 'kanban')
      connections.push(db)
      return db
    },
    remove() {
      for (const db of connections) if (db.isOpen) db.close()
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}
export type MadeUpHermes = ReturnType<typeof madeUpHermes>

export function addTask(
  db: DatabaseSync,
  id: string,
  fields: Record<string, string | number | null>,
) {
  const row = {
    id,
    title: `Task ${id}`,
    assignee: 'lead',
    status: 'todo',
    created_at: Math.floor(Date.now() / 1000) - 60,
    ...fields,
  }
  const names = Object.keys(row)
  db.prepare(
    `INSERT INTO tasks (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
  ).run(...Object.values(row))
}

/** Everything below a folder: content, rights and both times that a change sets. */
export function treeOf(root: string): string[] {
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .concat('.')
    .sort()
    .map((path) => {
      const stat = fs.lstatSync(join(root, path))
      const content = stat.isFile()
        ? createHash('sha256')
            .update(fs.readFileSync(join(root, path)))
            .digest('hex')
        : ''
      return [path, stat.mode, stat.mtimeMs, stat.ctimeMs, stat.size, content].join('|')
    })
}

export function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : []
}

export const skillFile = (name: string, body = 'Do it.') =>
  `---\nname: ${name}\ndescription: Does it.\n---\n${body}\n`
