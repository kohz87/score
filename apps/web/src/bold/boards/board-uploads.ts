import { boardImageSize, type BoardImage, type BoardNewItem } from '@score/contract'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import type { Box } from './board-geometry.ts'

// Images on their way to a board (RT.U2-8). Until its file is in Score's media store an image is only on this screen, so one that
// fails leaves nothing on the board. What it touches is handed in.

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024
/** How wide a large one is at first. */
export const FIRST_WIDTH = 480
export const IMAGES_AT_ONCE = 50
const AT_A_TIME = 3
const TAKES = 'A board takes PNG, JPEG, GIF and WebP.'

/** A picture that this browser could read. */
export interface Ready {
  file: File
  name: string
  /** Shows it from the browser's own memory. */
  url: string
  size: Pick<BoardImage, 'w' | 'h'>
}
export interface Upload extends Ready {
  key: string
  box: Box
  /** How much of it is out, from 0 to 1. */
  part: number
  /** Why it failed; null while it is on its way. */
  problem: string | null
}
export interface UploadDeps {
  /** Gives the id of the stored file. The signal stops it. */
  send(ready: Ready, onPart: (part: number) => void, signal: AbortSignal): Promise<string>
  add(card: BoardNewItem): void
  changed(list: readonly Upload[]): void
  /** One failed, for this reason. */
  failed(words: string): void
  /** The picture isn't shown from here any more. */
  release(url: string): void
}

/** The file's name without its ending; what a screenshot is called says nothing. */
export function imageName(file: Pick<File, 'name'>): string {
  const name = file.name
    .replace(/\.[^.]{1,5}$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!name || /^(?:image|blob|unnamed|pasted[ -]?(?:image|file))$/i.test(name)) return 'Image'
  return Array.from(name.slice(0, 400)).slice(0, 200).join('').toWellFormed()
}

/** Why a file isn't even sent; the server looks at its bytes once more. */
export function refusal(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  const name = file.name || 'This file'
  if (!IMAGE_TYPES.includes(file.type)) return `${name} isn’t a picture for a board. ${TAKES}`
  if (file.size === 0) return `${name} is empty.`
  return file.size > IMAGE_MAX_BYTES ? `${name} is larger than 8 MB.` : null
}
export const unreadable = (file: Pick<File, 'name'>): string =>
  `${file.name || 'This file'} can’t be read as a picture. ${TAKES}`

/** The first reason, and how many more there are. */
export const refusedWords = ([first, ...others]: readonly string[]): string | null => {
  if (first === undefined) return null
  if (!others.length) return first
  return `${first} ${others.length === 1 ? '1 more file wasn’t' : `${others.length} more files weren’t`} added either.`
}

export function failedWords(error: unknown): string {
  if (!(error instanceof ApiError)) return 'The picture couldn’t be uploaded.'
  if (error.status === 0) return 'The connection dropped, so the picture didn’t arrive.'
  if (error.status === 413) return 'The picture is larger than 8 MB.'
  if (error.status === 415) return `Score can’t read this picture. ${TAKES}`
  if (error.status === 507)
    return 'Score’s attachment storage is full, so the picture wasn’t saved.'
  return error.message
}

/** `sight`: how wide the seen part of the board is; on a phone an image is a little narrower than that. */
export const firstSize = ({ w, h }: Pick<BoardImage, 'w' | 'h'>, sight = Infinity) =>
  boardImageSize(
    { mediaId: '', w, h },
    Math.min(FIRST_WIDTH, w, sight > 0 ? Math.max(160, sight - 40) : FIRST_WIDTH),
  )

export function createUploads({ send, add, changed, failed, release }: UploadDeps) {
  let list: readonly Upload[] = []
  const waiting: string[] = []
  const running = new Map<string, AbortController>()
  let open = 0
  let left = false
  const put = (next: readonly Upload[]) => changed((list = next))
  const set = (key: string, fields: Partial<Upload>) =>
    put(list.map((one) => (one.key === key ? { ...one, ...fields } : one)))
  const drop = (key: string) => {
    const one = list.find((upload) => upload.key === key)
    if (!one) return
    put(list.filter((upload) => upload !== one))
    release(one.url)
  }

  async function run(key: string) {
    const one = list.find((upload) => upload.key === key)
    if (!one) return
    const stop = new AbortController()
    running.set(key, stop)
    const onPart = (part: number) => {
      // A bar that is drawn anew for each packet would cost more than it says.
      const now = list.find((upload) => upload.key === key)
      if (now && (part === 1 || part - now.part >= 0.02)) set(key, { part })
    }
    try {
      const mediaId = await send(one, onPart, stop.signal)
      // Cancelled in the moment in which it arrived.
      if (stop.signal.aborted) return
      const image = { mediaId, ...one.size }
      add({
        ...{ id: newId(), kind: 'image', ...one.box, ...boardImageSize(image, one.box.w) },
        ...{ colour: '#2a2f39', text: one.name, image },
      })
      drop(key)
    } catch (error) {
      if (stop.signal.aborted) return
      if (left) return drop(key)
      const problem = failedWords(error)
      set(key, { problem })
      failed(problem)
    } finally {
      running.delete(key)
    }
  }
  function next() {
    while (open < AT_A_TIME && waiting.length) {
      open += 1
      void run(waiting.shift()!).finally(() => {
        open -= 1
        next()
      })
    }
  }
  const start = (keys: readonly string[]) => {
    waiting.push(...keys)
    next()
  }

  return {
    /** Where they will lie. */
    boxes: () => list.map(({ box }) => box),
    begin(ready: readonly (Ready & { box: Box })[]) {
      const more = ready.map((one) => ({ ...one, key: newId(), part: 0, problem: null }))
      put([...list, ...more])
      start(more.map(({ key }) => key))
    },
    again(key: string) {
      if (!list.some((one) => one.key === key && one.problem !== null)) return
      set(key, { problem: null, part: 0 })
      start([key])
    },
    /** One that failed is let go; one that is on its way, or waits for its turn, is cancelled. */
    drop(key: string) {
      running.get(key)?.abort()
      drop(key)
    },
    /** The page goes: what is on its way still arrives, and what failed is let go. */
    leave() {
      left = true
      for (const { key, problem } of list) if (problem !== null) drop(key)
    },
  }
}
