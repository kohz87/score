/** A picture as the screen sends it: four bytes a dot, red, green, blue and one that means nothing. */
export interface Dots {
  width: number
  height: number
  rgbx: Uint8Array
}

/**
 * The picture at half its size: each dot is the mean of the two by two it stands for. At an odd edge there are fewer, and
 * it is the mean of those.
 */
export function half({ width, height, rgbx }: Dots): Dots {
  const w = Math.ceil(width / 2)
  const h = Math.ceil(height / 2)
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    const top = y * 2 * width * 4
    // The last row of an odd height, and the last dot of an odd width, are counted twice: that is their mean.
    const below = y * 2 + 1 < height ? top + width * 4 : top
    for (let x = 0; x < w; x++) {
      const left = x * 8
      const right = x * 2 + 1 < width ? left + 4 : left
      const to = (y * w + x) * 4
      for (let c = 0; c < 3; c++)
        out[to + c] =
          (rgbx[top + left + c]! +
            rgbx[top + right + c]! +
            rgbx[below + left + c]! +
            rgbx[below + right + c]! +
            2) >>
          2
    }
  }
  return { width: w, height: h, rgbx: out }
}
