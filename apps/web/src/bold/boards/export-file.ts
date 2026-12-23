// The files of an exported board (RT.U2-5): their name, the size of a picture, and how they get to the person.

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i

/** The board's name as a file name on any computer. */
export function fileNameOf(name: string, ending: 'svg' | 'png'): string {
  const clean = Array.from(
    name
      .toWellFormed()
      .replace(/[\p{C}\u2028\u2029]/gu, '')
      .replace(/[<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.]+/, ''),
  )
    .slice(0, 60)
    .join('')
    .replace(/[\s.]+$/, '')
  // Windows keeps some names for itself, whatever comes after their first dot.
  const usable = RESERVED.test(clean.split('.')[0]!.trim()) ? `board ${clean}` : clean
  return `${usable || 'board'}.${ending}`
}

export const PNG_SIDE_MAX = 8_000

/** Twice the size, or as much of it as a picture may have. */
export function pngSize({ w, h }: { w: number; h: number }) {
  const scale = Math.min(2, PNG_SIDE_MAX / Math.max(w, h))
  const side = (length: number) => Math.min(PNG_SIDE_MAX, Math.max(1, Math.round(length * scale)))
  return { w: side(w), h: side(h), smaller: scale < 2 }
}

export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const svgBlob = (svg: string) => new Blob([svg], { type: 'image/svg+xml' })

/** The same SVG as a picture; fails where the browser has no room for it. */
export async function pngBlob(svg: string, { w, h }: { w: number; h: number }): Promise<Blob> {
  const url = URL.createObjectURL(svgBlob(svg))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const pen = canvas.getContext('2d')
    if (!pen) throw new Error('No canvas')
    pen.drawImage(image, 0, 0, w, h)
    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('No picture'))),
        'image/png',
      ),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}
