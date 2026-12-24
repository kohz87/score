import type { MediaStore } from '../media/store.ts'
import type { Telegram } from './api.ts'
import type { Bundle } from './bundle.ts'
import type { Place } from './outbox.ts'

// The files of messages, fetched beside the loop (RT.U5-2, 6): a slow one holds up its own message and nothing else. What is
// under way stands only here; after a restart the message is still in the inbox and its files are fetched again.

/** At once; each has one file in memory. */
const AT_ONCE = 3

export interface Fetched {
  bundle: Bundle
  /** Where it goes, as it was when the message came to its turn. */
  place: Place
  files: { mediaId: string; name: string }[]
  error: unknown
}

export function createDownloads(media: Pick<MediaStore, 'store'>) {
  const under = new Map<Bundle, Place>()
  const done: Fetched[] = []
  const all = () => [...under, ...done.map(({ bundle, place }) => [bundle, place] as const)]
  return {
    full: () => under.size >= AT_ONCE,
    /** The rows of these messages. */
    busy: () => all().flatMap(([{ rows }]) => rows.map(({ n }) => n)),
    /** Where the message with this row goes. */
    placeOf: (n: number): Place | null =>
      all().find(([{ rows }]) => rows.some((row) => row.n === n))?.[1] ?? null,
    next: (): Fetched | undefined => done.shift(),
    /** Resolves when all of them are here, or one can't be had. It never rejects. */
    async bring(
      telegram: Pick<Telegram, 'download'>,
      bundle: Bundle,
      place: Place,
      signal: AbortSignal,
    ): Promise<void> {
      under.set(bundle, place)
      const files: Fetched['files'] = []
      let error: unknown = null
      try {
        for (const { fileId, name, type } of bundle.files) {
          const bytes = await telegram.download(fileId, signal)
          files.push({ mediaId: media.store(bytes, type, name).mediaId, name: name.slice(0, 200) })
        }
      } catch (caught) {
        error = caught ?? new Error('No file')
      }
      under.delete(bundle)
      done.push({ bundle, place, files, error })
    },
  }
}
export type Downloads = ReturnType<typeof createDownloads>
