import { encodeJpeg } from './jpeg.ts'
import { readPng } from './read-png.ts'
import { DESKTOP_LIMITS, DesktopError, SCREEN, type Picture } from './types.ts'

/** Each with less of the picture, until it is small enough. Letters are still easy to read in the first. */
const QUALITIES = [80, 50, 20]

/** As it came when it is small, else as a JPEG. Throws `DesktopError` when it isn't a whole picture of the screen. */
export function pictureOf(png: Buffer): Picture {
  // Read to the last point also when it goes on as it came: the sums of a file say nothing of what is packed in it.
  const points = readPng(png, SCREEN)
  if (png.length <= DESKTOP_LIMITS.pngBytes) return { type: 'image/png', bytes: png, ...SCREEN }
  for (const quality of QUALITIES) {
    const bytes = encodeJpeg(points, quality)
    if (bytes.length <= DESKTOP_LIMITS.pictureBytes) return { type: 'image/jpeg', bytes, ...SCREEN }
  }
  throw new DesktopError('too-large', 'The picture of the desktop is too large.')
}
