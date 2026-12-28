/** Marks a picture of a phone's shape: it is shown whole, for a wide window would cut off most of its height. */
export const noteTall = ({ currentTarget: img }: { currentTarget: HTMLImageElement }): void => {
  img.toggleAttribute('data-tall', img.naturalHeight > img.naturalWidth)
}
