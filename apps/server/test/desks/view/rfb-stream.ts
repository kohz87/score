// The bytes a screen sends, built by hand: RFB 3.8 without a sign-in, raw rectangles.

export type Rgb = [number, number, number]

/** Version, "no sign-in", "accepted" and the size: everything before the first picture. */
export function hello(width: number, height: number): Buffer {
  const init = Buffer.alloc(24)
  init.writeUInt16BE(width, 0)
  init.writeUInt16BE(height, 2)
  return Buffer.concat([Buffer.from('RFB 003.008\n'), Buffer.from([1, 1]), Buffer.alloc(4), init])
}
function rectHead(x: number, y: number, w: number, h: number, encoding: number): Buffer {
  const head = Buffer.alloc(12)
  head.writeUInt16BE(x, 0)
  head.writeUInt16BE(y, 2)
  head.writeUInt16BE(w, 4)
  head.writeUInt16BE(h, 6)
  head.writeInt32BE(encoding, 8)
  return head
}
/** One rectangle; `pixels` is RGBX. */
export const rawRect = (x: number, y: number, w: number, h: number, pixels: Uint8Array) =>
  Buffer.concat([rectHead(x, y, w, h, 0), pixels])
export const resizeRect = (width: number, height: number) => rectHead(0, 0, width, height, -223)
export function update(...rects: Buffer[]): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(rects.length, 2)
  return Buffer.concat([head, ...rects])
}
/** A whole session up to its first picture, all in one colour. */
export function screenOf(width: number, height: number, rgb: Rgb): Buffer {
  const pixels = Buffer.alloc(width * height * 4)
  for (let at = 0; at < pixels.length; at += 4) pixels.set(rgb, at)
  return Buffer.concat([hello(width, height), update(rawRect(0, 0, width, height, pixels))])
}
