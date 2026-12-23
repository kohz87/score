import fs from 'node:fs'
import path from 'node:path'
import type { CodeRunChanges } from '@score/contract'
import { afterEach } from 'vitest'
import { createRunChanges, type RunChanges } from '../../src/code/run-changes.ts'
import { recordFrame } from '../../src/domain/watch-frames.ts'
import { diffOf } from '../../src/hermes/fake/samples/code/repo.ts'
import { registerCodeChangesRoutes } from '../../src/http/code-changes.ts'
import { commentPlace } from './comment-helpers.ts'
import { AGENT } from './helpers.ts'

// Turns of `builder` whose steps change files, over the real routes, files and stored steps.

const open: RunChanges[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

export function changesPlace() {
  const h = commentPlace()
  const { at } = h
  const tell = { tell: (key: string) => at.changed.tell(key) }
  /** Those Git knows as programs, and what was asked about. */
  const programs = { are: [] as string[], asked: [] as string[] }
  const changes = createRunChanges({
    ...{ db: at.db, ingest: at.ingest, folders: at.folders, agents: at.agents, changed: tell },
    async executable(_, paths) {
      programs.asked.push(...paths)
      return new Set(programs.are)
    },
    onError: (error) => void at.errors.push(error),
  })
  open.push(changes)
  registerCodeChangesRoutes(at.app, { db: at.db, changes, clock: () => at.clock.now })
  let n = 0
  const settle = async () => {
    await at.ingest.drain()
    await at.ingest.flushListeners()
    await changes.idle()
  }
  const file = (name: string) => path.join(at.own, name)
  const read = (name: string) =>
    fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : null
  const write = (name: string, text: string | null) =>
    text === null ? fs.rmSync(file(name), { force: true }) : h.file(name, text)
  const url = (id: string) => `/api/code/messages/${encodeURIComponent(id)}/changes`
  return {
    ...{ h, at, changes, programs, settle, read, write, url },
    /** A turn of builder that begins. */
    async turn() {
      h.file('talk.txt', 'x\n')
      await h.add(AGENT, { path: 'talk.txt', line: 1, lineText: 'x', sendTo: 'builder' })
      return h.start()
    },
    /** A step: the file is written, then its frame is stored. */
    async step(runId: string, name: string, to: string | null, named = name, diff?: string) {
      const before = read(name)
      write(name, to)
      const shown = diff ?? diffOf(name, before ?? undefined, to ?? undefined)
      await at.ingest.submit({
        ...{ source: 'test', identity: `step:${(n += 1)}` },
        apply: ({ sqlite, now }) => [
          {
            type: 'watch.frame',
            data: recordFrame(sqlite, {
              ...{ agentId: 'builder', runId, at: now, callKey: null, surface: 'editor' },
              payload: { path: named, diff: shown, language: null },
              caption: `Edited ${named}`,
            }),
          },
        ],
      })
      await settle()
    },
    /** The agent runs a command: a frame of the terminal. */
    async command(runId: string) {
      await at.ingest.submit({
        ...{ source: 'test', identity: `step:${(n += 1)}` },
        apply: ({ sqlite, now }) => [
          {
            type: 'watch.frame',
            data: recordFrame(sqlite, {
              ...{ agentId: 'builder', runId, at: now, callKey: null, surface: 'terminal' },
              payload: { cwd: '~', command: 'pnpm format', output: '', status: 'ok' },
              caption: 'Ran a command',
            }),
          },
        ],
      })
      await settle()
    },
    of: (id: string) => h.ok<CodeRunChanges>('GET', url(id)),
    go: (id: string, to: 'undone' | 'stands') => h.send('POST', url(id), { to }),
  }
}
