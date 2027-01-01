import { APP_FILE_MAX } from '@score/contract'
import { z } from 'zod'
import { guardedFetch, GuardedFetchError } from '../../net/guarded-fetch.ts'
import { appFileName } from './app-file.ts'

// The apps among the releases of Score's public repository. Everything that comes from there is somebody else's word: of it Score uses a number
// and a name that fit exactly, and the file only once its signature was checked (`signed-app.ts`).

const API = 'https://api.github.com'
/** Where GitHub keeps the files of releases (docs.github.com, "GitHub-hosted runners", needed for downloading release assets). */
const FILES = 'https://release-assets.githubusercontent.com'
const TAG = /^app-v(\d{1,4}(?:\.\d{1,4}){1,3})-([1-9]\d{0,8})$/
const QUICK = { firstByteMs: 10_000, idleMs: 10_000 }

const ReleaseSchema = z.object({
  tag_name: z.string(),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(z.unknown()).max(1000),
})
const AssetSchema = z.object({ id: z.int().positive(), name: z.string(), size: z.int().positive() })

export interface ReleasedApp {
  version: string
  build: number
  asset: number
  size: number
}

/** The highest build. A release that isn't of the app, or not as Score's own script makes it, is as if it weren't there. */
export function newestRelease(list: readonly unknown[]): ReleasedApp | null {
  const apps = list.flatMap((value): ReleasedApp[] => {
    const release = ReleaseSchema.safeParse(value)
    const [, version, build] = TAG.exec(release.data?.tag_name ?? '') ?? []
    if (!release.success || !version || !build) return []
    const app = { version, build: Number(build) }
    const files = release.data.assets.flatMap((one) => AssetSchema.safeParse(one).data ?? [])
    const file = files.find(({ name }) => name === appFileName(app))
    return file ? [{ ...app, asset: file.id, size: file.size }] : []
  })
  return apps.reduce<ReleasedApp | null>(
    (best, app) => (best && best.build >= app.build ? best : app),
    null,
  )
}

/** Asks without a key or a cookie, and says nothing but that it is Score. `repo`: `owner/name`. */
export function releasesOf(repo: string, base: typeof fetch = globalThis.fetch) {
  const list = guardedFetch(
    { origin: API, maxBytes: 8 * 1024 * 1024, ...QUICK, totalMs: 30_000 },
    base,
  )
  // GitHub answers with the place where the file lies. The guard follows nothing, so that place is the answer here, and the next step asks there.
  const ask = guardedFetch(
    { origin: API, maxBytes: APP_FILE_MAX, ...QUICK, totalMs: 10 * 60_000 },
    async (input, init) => {
      const response = await base(input, { ...init, redirect: 'manual' })
      if (response.status !== 302) return response
      await response.body?.cancel()
      const headers = { 'x-lies-at': response.headers.get('location') ?? '' }
      return new Response(null, { status: 204, headers })
    },
  )
  const file = guardedFetch({ origin: FILES, maxBytes: APP_FILE_MAX, ...QUICK, totalMs: 10 * 60_000 }, base) // prettier-ignore

  async function good(response: Response): Promise<Response> {
    if (response.status === 200) return response
    await response.body?.cancel()
    throw new GuardedFetchError('network')
  }
  const asks = (accept: string, signal: AbortSignal): RequestInit => ({
    headers: { accept, 'user-agent': 'Score' },
    signal,
  })
  return {
    /** Null: what came is no list of releases. */
    async newest(signal: AbortSignal): Promise<{ app: ReleasedApp | null } | null> {
      const url = `${API}/repos/${repo}/releases?per_page=100`
      const response = await good(await list(url, asks('application/vnd.github+json', signal)))
      const text = await response.text()
      const read = z.array(z.unknown()).safeParse(json(text))
      return read.success ? { app: newestRelease(read.data) } : null
    },
    async download({ asset }: ReleasedApp, signal: AbortSignal): Promise<Buffer> {
      const url = `${API}/repos/${repo}/releases/assets/${asset}`
      const first = await ask(url, asks('application/octet-stream', signal))
      const from = first.headers.get('x-lies-at')
      const response =
        first.status === 204 && from !== null
          ? await file(from, asks('application/octet-stream', signal))
          : first
      return Buffer.from(await (await good(response)).arrayBuffer())
    },
  }
}
function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
