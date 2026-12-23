import type { MadeUpNode } from './fake-pages.ts'
import { FIELD, type Placed } from './fake-tree.ts'

// A picture of a made-up page: its parts as plain boxes, each letter as a small bar. Enough to see on a screen where things
// are, and that something was typed.

export interface Drawn {
  size: [width: number, height: number]
  scrollY: number
  placed: readonly Placed[]
  focus: MadeUpNode | null
}
type Colour = readonly [red: number, green: number, blue: number]
type Box = readonly [left: number, top: number, width: number, height: number]

const GROUND: Colour = [255, 255, 255]
const INK: Colour = [40, 44, 54]
const LINE: Colour = [150, 156, 170]
const FOCUS: Colour = [36, 99, 235]
const ACTION: Colour = [205, 220, 250]
/** The bar for one letter. */
const LETTER = 6

/** RGBX, row by row. */
export function drawPage({ size: [width, height], scrollY, placed, focus }: Drawn): Uint8Array {
  const pixels = new Uint8Array(width * height * 4).fill(255)
  const fill = ([left, top, w, h]: Box, colour: Colour) => {
    for (let y = Math.max(0, top); y < Math.min(height, top + h); y++)
      for (let x = Math.max(0, left); x < Math.min(width, left + w); x++)
        pixels.set(colour, (y * width + x) * 4)
  }
  const letters = (text: string, left: number, top: number) =>
    [...text].forEach((letter, i) => {
      if (letter.trim()) fill([left + i * (LETTER + 2), top, LETTER, 10], INK)
    })
  for (const { node, parent } of placed) {
    const box = node.box ?? parent?.node.box
    if (!box) continue
    const [left, top, w, h] = [box[0], box[1] - scrollY, box[2], box[3]]
    if (node.box && node.role !== 'heading' && node.role !== 'paragraph') {
      fill([left, top, w, h], node === focus ? FOCUS : LINE)
      fill([left + 2, top + 2, w - 4, h - 4], FIELD.test(node.role) ? GROUND : ACTION)
    }
    // A password is as unreadable as everything else here.
    letters(FIELD.test(node.role) ? (node.value ?? '') : (node.name ?? ''), left + 8, top + 10)
  }
  return pixels
}
