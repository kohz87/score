// How wide the right side of Code is (RT.U4-13).

export const SIDE_LEAST = 320
export const SIDE_FIRST = 400
export const EDITOR_LEAST = 480
export const HANDLE = 6
export const STEP = 24

/** The widest it can be; under `SIDE_LEAST` there is no room for it beside the text. `whole` 0: not measured yet. */
export const mostWide = (whole: number, tree: number): number =>
  whole === 0 ? Infinity : whole - tree - EDITOR_LEAST - HANDLE

/** As wide as the person wants it, for as far as there is room. */
export const sideWide = (wanted: number, most: number): number =>
  Math.round(Math.max(SIDE_LEAST, Math.min(wanted, most)))

export function wantedWidth(kept: string | null): number {
  const wanted = Number(kept)
  return Number.isFinite(wanted) && wanted >= SIDE_LEAST ? wanted : SIDE_FIRST
}
