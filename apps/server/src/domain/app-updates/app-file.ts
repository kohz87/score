import { APP_FILE_MAX, type AppNewest } from '@score/contract'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'

// Apps as files in a folder of Score's home, by the name that says which one it is.

const NAME = /^score-(\d{1,4}(?:\.\d{1,4}){1,3})-([1-9]\d{0,8})\.apk$/

export interface AppName {
  name: string
  version: string
  build: number
}
export const appFileName = ({ version, build }: Omit<AppName, 'name'>) =>
  `score-${version}-${build}.apk`

/** What a phone is told of a file. */
export const newestOf = (bytes: Buffer, build: number, version: string): AppNewest => ({
  ...{ build, version, size: bytes.length },
  sha256: createHash('sha256').update(bytes).digest('hex'),
})
export interface NewestApp extends AppNewest {
  bytes: Buffer
}
/** What Score fetched itself, for a phone whose app says it has this signature. */
export interface FetchedApps {
  look(signer: string | undefined): Promise<AppNewest | null>
  take(signer: string | undefined): Promise<NewestApp | null>
}

/** The highest build first. */
export async function appsIn(folder: string): Promise<AppName[]> {
  const names = await readdir(folder).catch((): string[] => [])
  return names
    .flatMap((name) => {
      const [, version, build] = NAME.exec(name) ?? []
      return version && build ? [{ name, version, build: Number(build) }] : []
    })
    .sort((a, b) => b.build - a.build || (a.name < b.name ? 1 : -1))
}

/** `of` is another one once the file was written anew. Null for what is no plain file, is empty or is too large to be sent. */
export async function withAppFile<T>(
  folder: string,
  name: string,
  use: (of: string, read: () => Promise<Buffer>) => Promise<T>,
): Promise<T | null> {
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
    return await use([name, size, mtimeMs, ino].join('/'), () => file.readFile())
  } finally {
    await file.close()
  }
}
