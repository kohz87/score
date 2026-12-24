import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { fileOf, folderKeyOf, holdsWork, isUnsaved, tabsOf, type FolderKey } from './tabs-model.ts'
import { createTabsSession, type TabsSession } from './tabs-session.ts'
import type { TabStorage } from './tabs-store.ts'

// U4-7a: a typed text is saved, in its tab, or given up by the person. U4-7b: a save goes to the file and the folder it was
// typed for. With a server whose requests are done and answered in any order, answers that get lost, an agent that writes and
// deletes, other names, two folders and pages loaded anew.

const KEYS = [folderKeyOf('agent:builder', '/work/a'), folderKeyOf('project:p1', '/work/b')]
const PATHS = ['src/a.ts', 'src/b.ts', 'c.md']

interface Request {
  run: () => void
  answer: (lost: boolean) => void
  done: boolean
}

function memory(): TabStorage {
  const kept = new Map<string, string>()
  return {
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
    removeItem: (name) => void kept.delete(name),
  }
}

class World {
  /** What is on the disk. An etag is the text itself, as the server's is a hash of it. */
  disk = new Map<string, string>()
  requests: Request[] = []
  /** Texts of the person that were on the disk at some time. */
  saved = new Set<string>()
  /** What the person typed last in each tab, and which file that is. */
  typed = new Map<string, string>()
  wrong: string[] = []
  storage = memory()
  session: TabsSession = this.start()
  count = 0

  at = (key: FolderKey, path: string) => `${key}\n${path}`
  start(): TabsSession {
    return createTabsSession({
      storage: this.storage,
      newId: () => `save-${++this.count}`,
      sentence: () => 'It failed.',
      // The last moment is `leaving`.
      later: () => () => undefined,
      api: {
        read: (key, path) =>
          this.ask(() => {
            const text = this.disk.get(this.at(key, path))
            return text === undefined
              ? { kind: 'gone' }
              : text.startsWith('\0')
                ? { kind: 'other', reason: 'binary', size: 1 }
                : { kind: 'text', text, etag: text, eol: '\n' }
          }),
        write: (key, path, { text, etag }) => {
          const place = this.at(key, path)
          if (this.typed.get(place) !== undefined && !this.wasTyped(place, text))
            this.wrong.push(`${JSON.stringify(text)} went to ${JSON.stringify(place)}`)
          return this.ask(() => {
            const now = this.disk.get(place) ?? null
            if (now !== etag)
              throw new ApiError(412, 'precondition_failed', 'Changed', { etag: now })
            this.disk.set(place, text)
            this.saved.add(text)
            met.saved++
            return text
          })
        },
      },
    })
  }
  /** Every typed text names its file: `<n>|<place>|`. */
  tags = new Map<string, string>()
  wasTyped = (place: string, text: string) => text.includes(`|${this.tags.get(place)}|`)

  private ask<T>(work: () => T): Promise<T> {
    return new Promise((resolve, reject) => {
      let result: (() => void) | undefined
      const request: Request = {
        done: false,
        run: () => {
          if (result) return
          try {
            const value = work()
            result = () => resolve(value)
          } catch (error) {
            result = () => reject(error as Error)
          }
        },
        answer: (lost) => {
          // Lost on the way there or on the way back.
          if (!lost) request.run()
          request.done = true
          if (lost) reject(new TypeError('Failed to fetch'))
          else result!()
        },
      }
      this.requests.push(request)
    })
  }
}

const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

const step = fc.record({
  what: fc.constantFrom(
    ...(['open', 'open', 'type', 'type', 'type', 'save', 'save', 'mine', 'theirs'] as const),
    ...(['close', 'giveUp', 'rename', 'agent', 'agent', 'agentDeletes', 'binary'] as const),
    ...(['run', 'answer', 'answer', 'answer', 'answer', 'lost', 'look', 'reload'] as const),
  ),
  // Mostly one file, so that the steps meet; the others are there to be mixed up with it.
  key: fc.constantFrom(KEYS[0]!, KEYS[0]!, KEYS[0]!, KEYS[0]!, KEYS[1]!),
  path: fc.constantFrom(PATHS[0]!, PATHS[0]!, PATHS[0]!, PATHS[0]!, PATHS[1]!, PATHS[2]!),
  n: fc.nat(6),
})

/** How often the steps met what the rule is about: a test that never gets there proves nothing. */
const met = { typed: 0, conflict: 0, saved: 0, overAnother: 0, renamedWork: 0 }

test('no typed text disappears, and none goes to another file or folder', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 20, maxLength: 70 }), async (steps) => {
      const world = new World()
      let count = 0
      for (const key of KEYS)
        for (const path of PATHS) {
          world.disk.set(world.at(key, path), `first of ${path}`)
          world.tags.set(world.at(key, path), world.at(key, path).replaceAll('\n', ' '))
        }
      // Every file is open and read when it begins.
      for (const key of KEYS) for (const path of PATHS) world.session.open(key, path)
      for (const request of world.requests) request.answer(false)
      await settle()
      for (const { what, key, path, n } of steps) {
        const place = world.at(key, path)
        const { session } = world
        const file = fileOf(session.getSnapshot().model, key, path)
        if (what === 'open') session.open(key, path)
        else if (what === 'type' && file && file.text !== null) {
          const text = `${++count}|${world.tags.get(place)}|`
          session.type(key, path, text)
          world.typed.set(place, text)
          met.typed++
          if (file.saving) met.overAnother++
        } else if (what === 'save') void session.save(key, path)
        else if (what === 'mine') void session.keepMine(key, path)
        else if (what === 'theirs' && file?.disk) {
          session.takeTheirs(key, path)
          const now = fileOf(session.getSnapshot().model, key, path)!
          if (now.text !== file.text) world.typed.delete(place)
        } else if (what === 'close' && file && !holdsWork(file)) session.close(key, path)
        else if (what === 'giveUp' && file) {
          session.close(key, path)
          world.typed.delete(place)
        } else if (what === 'rename') {
          const to = PATHS[n % PATHS.length]!
          const target = world.at(key, to)
          const text = world.disk.get(place)
          // The agent may just have made room for it.
          if (n % 2 === 0 && target !== place) world.disk.delete(target)
          // As the server: only what is there, and never over something.
          if (text !== undefined && !world.disk.has(target)) {
            const held = fileOf(session.getSnapshot().model, key, to)
            world.disk.delete(place)
            world.disk.set(target, text)
            session.rename(key, path, to)
            if (file && !(held && holdsWork(held))) {
              const mine = world.typed.get(place)
              if (mine !== undefined) met.renamedWork++
              world.typed.delete(place)
              if (mine === undefined) world.typed.delete(target)
              else world.typed.set(target, mine)
              const [a, b] = [world.tags.get(place)!, world.tags.get(target)!]
              world.tags.set(target, a)
              world.tags.set(place, b)
            }
          }
        } else if (what === 'agent') {
          world.disk.set(place, `agent ${++count}`)
          // Told of it at once, or not.
          if (n % 3 > 0) session.lookAgain(key)
        } else if (what === 'binary') world.disk.set(place, `\0${++count}`)
        else if (what === 'agentDeletes') world.disk.delete(place)
        else if (what === 'look') session.lookAgain(key)
        else if (what === 'reload') {
          expect(session.leaving()).toBe(false)
          world.requests = []
          world.session = world.start()
          for (const one of KEYS) world.session.lookAgain(one)
        } else {
          const open = world.requests.filter((request) => !request.done)
          const request = open[n % Math.max(open.length, 1)]
          if (what === 'run') request?.run()
          else if (what === 'answer') request?.answer(false)
          else if (what === 'lost') request?.answer(true)
        }
        await settle()
        if (fileOf(world.session.getSnapshot().model, key, path)?.disk?.text) met.conflict++
        for (const [where, text] of world.typed) {
          const cut = where.lastIndexOf('\n')
          const now = fileOf(
            world.session.getSnapshot().model,
            where.slice(0, cut),
            where.slice(cut + 1),
          )
          if (now?.text !== text && !world.saved.has(text))
            throw new Error(`Lost: ${JSON.stringify(text)}, now ${JSON.stringify(now)}`)
        }
        expect(world.wrong).toEqual([])
      }
      // In the end every request is answered, and what a tab shows as saved is on the disk.
      const drain = async () => {
        for (;;) {
          const open = world.requests.filter((request) => !request.done)
          if (open.length === 0) return
          for (const request of open) request.answer(false)
          await settle()
        }
      }
      await drain()
      for (const key of KEYS) world.session.lookAgain(key)
      await drain()
      for (const key of KEYS) {
        // Every tab, not only the one on the screen: an agent may have written any of them (RT.U4-13).
        for (const file of tabsOf(world.session.getSnapshot().model, key).open)
          if (file.text !== null && !isUnsaved(file))
            expect(world.disk.get(world.at(key, file.path))).toBe(file.text)
      }
    }),
    { numRuns: 1200 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(50)
}, 60_000)
