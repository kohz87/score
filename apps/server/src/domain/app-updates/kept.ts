import { APP_LEVEL, type AppNewest } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  appFileName,
  appsIn,
  newestOf,
  withAppFile,
  type FetchedApps,
  type NewestApp,
} from './app-file.ts'
import { signedApp, type AppFacts } from './signed-app.ts'

/** Score's own folder; a person's apps lie in `android-app`, which nothing here ever touches. */
const FOLDER = 'android-app-github'
const PART = /^[0-9a-f-]{36}\.part$/

type Kept = { name: string; facts: AppFacts; newest: AppNewest }

/**
 * The fetched apps. No list says which of them are good: each file is checked against the key whenever Score meets it, so one that was changed
 * on the disk, or signed with a key that no longer counts, is none.
 */
export function keptApps(home: string, key: string, level = APP_LEVEL) {
  const folder = join(home, FOLDER)
  const known = new Map<string, { of: string; kept: Kept | null }>()

  function judge(name: string, bytes: Buffer): Kept | null {
    const app = signedApp(bytes, key)
    if (!app.ok || appFileName(app.facts) !== name) return null
    return { name, facts: app.facts, newest: newestOf(bytes, app.facts.build, app.facts.version) }
  }
  async function all(): Promise<Kept[]> {
    const found: Kept[] = []
    for (const { name } of await appsIn(folder)) {
      const kept = await withAppFile(folder, name, async (of, read) => {
        const before = known.get(name)
        if (before?.of === of) return before.kept
        const judged = judge(name, await read())
        known.set(name, { of, kept: judged })
        return judged
      })
      if (kept) found.push(kept)
    }
    return found
  }
  /** The highest that this Score can offer, and a higher one that needs a newer Score. */
  async function look() {
    const kept = await all()
    const ready = kept.find(({ facts }) => facts.needs <= level) ?? null
    const held = kept.find(({ facts }) => facts.needs > level) ?? null
    return { ready, held: held && held.facts.build > (ready?.facts.build ?? 0) ? held : null }
  }

  return {
    look,
    /** Of an app that `signedApp` found good. Whoever reads the folder meanwhile sees all of it or nothing. */
    async save(bytes: Buffer, facts: AppFacts): Promise<void> {
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await chmod(folder, 0o700)
      const part = join(folder, `${randomUUID()}.part`)
      try {
        const file = await open(part, 'wx', 0o600)
        try {
          await file.writeFile(bytes)
          await file.sync()
        } finally {
          await file.close()
        }
        await rename(part, join(folder, appFileName(facts)))
      } finally {
        await rm(part, { force: true })
      }
    },
    /** Leaves the two of `look`, and takes only what has a name that Score gives. */
    async tidy(): Promise<void> {
      const { ready, held } = await look()
      const stay = new Set([ready?.name, held?.name])
      const apps = (await appsIn(folder)).map(({ name }) => name)
      const parts = (await readdir(folder).catch((): string[] => [])).filter((name) =>
        PART.test(name),
      )
      for (const name of [...apps, ...parts].filter((one) => !stay.has(one))) {
        known.delete(name)
        await rm(join(folder, name), { force: true })
      }
    },
    forPhones: {
      look: async (signer) => (signer === key ? ((await look()).ready?.newest ?? null) : null),
      async take(signer): Promise<NewestApp | null> {
        const { ready } = signer === key ? await look() : { ready: null }
        if (!ready) return null
        return withAppFile(folder, ready.name, async (_, read) => {
          const bytes = await read()
          // Looked at again: these are the bytes that go out.
          const kept = judge(ready.name, bytes)
          return kept && { ...kept.newest, bytes }
        })
      },
    } satisfies FetchedApps,
  }
}
