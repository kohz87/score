/** The one change that turns `before` into `after`, as small as its shared start and end allow; null when equal.
 *  The formatted view follows the typing with it, so pictures and tables that didn't change aren't drawn again.
 *  The editor counts every line end as one character, so `after` is read the same way. */
export function textChange(
  before: string,
  after: string,
): { from: number; to: number; insert: string } | null {
  const wanted = after.replace(/\r\n?/g, '\n')
  if (before === wanted) return null
  const shortest = Math.min(before.length, wanted.length)
  let start = 0
  while (start < shortest && before[start] === wanted[start]) start += 1
  let end = 0
  while (
    end < shortest - start &&
    before[before.length - 1 - end] === wanted[wanted.length - 1 - end]
  )
    end += 1
  return { from: start, to: before.length - end, insert: wanted.slice(start, wanted.length - end) }
}
