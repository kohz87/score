import type { BoardNewItem } from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { apiUpload } from '../../data/api.ts'
import { parseUpload } from '../../routes/chat/attachments.ts'
import type { Box, Point } from './board-geometry.ts'
import { placedAround, seenFirst, sideBySide } from './board-group.ts'
import {
  createUploads,
  firstSize,
  imageName,
  IMAGES_AT_ONCE,
  refusal,
  refusedWords,
  unreadable,
  type Ready,
  type Upload,
} from './board-uploads.ts'
import { pictureSize } from './read-picture.ts'

async function send(
  { file, name }: Ready,
  onPart: (part: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const form = new FormData()
  // Without the type that its ending claims: many a "photo.jpg" is a WebP, and the server looks at the bytes itself.
  form.append('file', file.slice(), file.name || name)
  const track = ({ loaded, total }: { loaded: number; total: number }) =>
    onPart(total ? Math.min(1, loaded / total) : 0)
  return parseUpload(await apiUpload('media', form, track, {}, 'POST', signal)).mediaId
}

/** Files on their way to the board: pasted, dropped or chosen, they all come here. */
export function useBoardImages(board: {
  add(card: BoardNewItem): void
  /** Where cards lie already. */
  taken(): Iterable<Point>
  /** The seen part of the board. */
  sight(): Box
  /** Why some weren't taken. */
  notice(words: string): void
  say(words: string): void
}) {
  const [list, setList] = useState<readonly Upload[]>([])
  const now = useRef(board)
  useEffect(() => {
    now.current = board
  })
  const uploads = useRef<ReturnType<typeof createUploads> | null>(null)
  useEffect(() => () => uploads.current?.leave(), [])
  const start = () =>
    (uploads.current ??= createUploads({
      send,
      add(card) {
        now.current.add(card)
        now.current.say(`Image added: ${card.text}`)
      },
      changed: setList,
      failed: (words) => now.current.say(words),
      release: (url) => URL.revokeObjectURL(url),
    }))

  /** Reads each and lays them side by side around that point; the point is asked for once the sizes are known. */
  async function take(files: readonly File[], at: () => Point) {
    // Where the person is now, for the page may be left before the files are read.
    const first = { sight: now.current.sight(), at: at() }
    const problems: string[] = []
    const ready: Ready[] = []
    for (const file of files) {
      const problem =
        ready.length < IMAGES_AT_ONCE
          ? refusal(file)
          : `${IMAGES_AT_ONCE} images at once are the most.`
      if (problem !== null) {
        problems.push(problem)
        continue
      }
      const url = URL.createObjectURL(file)
      try {
        ready.push({ file, name: imageName(file), url, size: await pictureSize(url) })
      } catch {
        URL.revokeObjectURL(url)
        problems.push(unreadable(file))
      }
    }
    const seen = now.current.sight()
    const { sight, at: middle } = seen.w > 0 ? { sight: seen, at: at() } : first
    const row = sideBySide(ready.map(({ size }) => firstSize(size, sight.w)))
    const boxes = placedAround(row, seenFirst(row, middle, sight), [
      ...now.current.taken(),
      ...start().boxes(),
    ])
    start().begin(ready.map((one, nth) => ({ ...one, box: boxes[nth]! })))
    const words = refusedWords(problems)
    if (words !== null) now.current.notice(words)
    else if (ready.length)
      now.current.say(
        ready.length === 1 ? 'Uploading 1 image.' : `Uploading ${ready.length} images.`,
      )
  }
  return {
    ...{ list, take },
    again: (key: string) => uploads.current?.again(key),
    drop: (key: string) => uploads.current?.drop(key),
  }
}
