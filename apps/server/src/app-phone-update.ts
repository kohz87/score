import { APP_FILE_MAX, type AppNewest } from '@score/contract'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'

// The app that a person put into `<home>/android-app/` for their phones, as `score-<version>-<build>.apk`. The highest build counts. Score
// reads that one file and says its size and sha256; whose app it is only the phone can tell, by who signed the app it runs.

const NAME = /^score-(\d{1,4}(?:\.\d{1,4}){1,3})-([1-9]\d{0,8})\.apk$/

export interface NewestApp extends AppNewest {
  bytes: Buffer
}
/** One look for all who ask at the same time. The bytes aren't kept, only what was found out about the file as it stood. */
export function newestApp(home: string) {
  const folder = join(home, 'android-app')
  let known: { of: string; app: AppNewest } | undefined

  async function find() {
    const names = await readdir(folder).catch((): string[] => [])
    return names
      .flatMap((name) => {
        const [, version, build] = NAME.exec(name) ?? []
        return version && build ? [{ name, version, build: Number(build) }] : []
      })
      .sort((a, b) => b.build - a.build || (a.name < b.name ? 1 : -1))[0]
  }
  async function read(whole: boolean): Promise<AppNewest | NewestApp | null> {
    const found = await find()
    if (!found) return null
    const { name, version, build } = found
    // A link would let whatever it points to out of the house, and a pipe would never end.
    const file = await open(
      join(folder, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch(() => null)
    if (!file) return null
    try {
      const stat = await file.stat()
      const { size, mtimeMs, ino } = stat
      if (!stat.isFile() || size === 0 || size > APP_FILE_MAX) return null
      const of = [name, size, mtimeMs, ino].join('/')
      if (!whole && known?.of === of) return known.app
      const bytes = await file.readFile()
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const app = { build, version, size: bytes.length, sha256 }
      // It may have been written on meanwhile: then the next look reads it again.
      if (bytes.length === size) known = { of, app }
      return whole ? { ...app, bytes } : app
    } finally {
      await file.close()
    }
  }
  let looking: Promise<AppNewest | null> | undefined
  return {
    look: () =>
      (looking ??= read(false)
        // The first thing each phone asks for never fails because of it.
        .catch(() => null)
        .finally(() => (looking = undefined))),
    take: () => read(true) as Promise<NewestApp | null>,
  }
}
