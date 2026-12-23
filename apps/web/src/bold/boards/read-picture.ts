// What a browser does with the bytes of a picture.

export const pictureAddress = (mediaId: string) => `/api/media/${encodeURIComponent(mediaId)}`

/** The size of a picture as a browser draws it, turned as its camera says. Fails for what isn't a picture. */
async function decoded(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}
export async function pictureSize(url: string): Promise<{ w: number; h: number }> {
  const image = await decoded(url)
  const [w, h] = [image.naturalWidth, image.naturalHeight]
  if (!w || !h) throw new Error('A picture without a size')
  return { w, h }
}

/** The bytes of a stored picture; the browser has most of them already. */
export async function loadPicture(mediaId: string): Promise<Blob> {
  const answer = await fetch(pictureAddress(mediaId), { signal: AbortSignal.timeout(30_000) })
  if (!answer.ok) throw new Error('The picture isn’t there')
  return answer.blob()
}

/** Drawn anew, never wider than it is: JPEG has no clear places, so a picture that may have some stays one that has them. */
export async function redrawn(blob: Blob, wide: number): Promise<Blob> {
  const url = URL.createObjectURL(blob)
  try {
    const image = await decoded(url)
    const [w, h] = [image.naturalWidth, image.naturalHeight]
    const scale = Math.min(1, wide / w)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const type = blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'
    return await new Promise((resolve, reject) =>
      canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('No picture'))), type, 0.85),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const pictureData = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('The picture can’t be read'))
    reader.readAsDataURL(blob)
  })
