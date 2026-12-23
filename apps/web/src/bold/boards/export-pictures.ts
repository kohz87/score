import type { BoardItem } from '@score/contract'
import { isPictureData, type Pictures } from './export-svg.ts'

// The pictures of a board for its exported file (RT.U2-8): their bytes, as they are while all of them fit, and otherwise drawn
// smaller.

/** Of all pictures together, as they are written in the file. */
export const PICTURES_MAX = 24 * 1024 * 1024
/** How sharp a picture is drawn when the originals don't fit: pixels for each one of the board. */
const SHARPNESS = [2, 1, 0.5, 0.25]

export interface PictureTools {
  /** The bytes of a file of Score's media store. */
  load(mediaId: string): Promise<Blob>
  /** The same picture this many pixels wide, at most. */
  redraw(blob: Blob, wide: number): Promise<Blob>
  toData(blob: Blob): Promise<string>
}
export interface ExportPictures {
  pictures: Pictures
  /** Some aren't as sharp as their files. */
  smaller: boolean
  /** How many couldn't be loaded. */
  missing: number
}

/** In base64, with the few letters before it. */
const written = (bytes: number) => Math.ceil(bytes / 3) * 4 + 30

export async function picturesOf(
  items: readonly BoardItem[],
  { load, redraw, toData }: PictureTools,
  most = PICTURES_MAX,
): Promise<ExportPictures> {
  /** How wide each file is drawn, at its largest. */
  const wide = new Map<string, number>()
  for (const { image, w } of items)
    if (image) wide.set(image.mediaId, Math.max(w, wide.get(image.mediaId) ?? 0))
  const uses = (id: string) => items.filter(({ image }) => image?.mediaId === id).length
  const originals = new Map<string, Blob>()
  for (const id of wide.keys())
    try {
      originals.set(id, await load(id))
    } catch {
      // Its place stays, and the person is told.
    }
  const fits = (blobs: ReadonlyMap<string, Blob>) => {
    let sum = 0
    for (const [id, { size }] of blobs) sum += written(size) * uses(id)
    return sum <= most
  }
  let chosen: ReadonlyMap<string, Blob> = originals
  let smaller = false
  for (const sharp of SHARPNESS) {
    if (fits(chosen)) break
    smaller = true
    const drawn = new Map<string, Blob>()
    for (const [id, blob] of originals) {
      // One that this browser can't draw stays as it is.
      const less = await redraw(blob, Math.max(1, Math.round(wide.get(id)! * sharp))).catch(
        () => blob,
      )
      // A drawing with few colours can be larger as pixels than its file.
      drawn.set(id, less.size < blob.size ? less : blob)
    }
    chosen = drawn
  }
  if (!fits(chosen)) throw new Error('The pictures don’t fit')
  const pictures = new Map<string, string>()
  for (const [id, blob] of chosen) {
    const data = await toData(blob)
    if (isPictureData(data)) pictures.set(id, data)
  }
  return { pictures, smaller, missing: wide.size - pictures.size }
}
