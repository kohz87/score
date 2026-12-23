import { RESULT_MAX_BYTES } from './limits.ts'

/** What the end of cut output loses: half a key has no shape, so nothing could find it there. */
const TORN_BYTES = 512
const HALF = RESULT_MAX_BYTES / 2

const continues = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80

/**
 * Output that may stop in the middle of a key, without keys and without its end. A whole key can lie across the place where it is
 * shortened, and would be half a key afterwards: so only what is the same in the text that wasn't shortened stays.
 */
export function withoutTornEnd(
  bytes: Buffer,
  redactKeys: (text: string) => string,
): { text: Buffer; lost: number } {
  const shorter = bytes.subarray(0, Math.max(0, bytes.length - TORN_BYTES))
  const text = Buffer.from(redactKeys(shorter.toString('utf8')))
  // In two parts, so that a character halved there is the same in both.
  const end = bytes.toString('utf8', shorter.length)
  const all = Buffer.from(redactKeys(shorter.toString('utf8') + end))
  let same = text.length
  if (!all.subarray(0, same).equals(text)) {
    same = 0
    while (text[same] === all[same]) same += 1
    while (continues(text[same])) same -= 1
  }
  return { text: text.subarray(0, same), lost: bytes.length - shorter.length + text.length - same }
}

/**
 * What a model gets of a tool's output: text without keys, and then the first and last 32 KB of it. In that order, because a
 * key that was cut can't be found any more. `cut`: the sandbox kept only the start of the output.
 */
export function toolText(
  bytes: Buffer,
  redactKeys: (text: string) => string,
  output: { cut: boolean } = { cut: false },
): string {
  return cutText(bytes, redactKeys, output).text
}

/** The same. `whole`: nothing was left out but keys. */
export function cutText(
  bytes: Buffer,
  redactKeys: (text: string) => string,
  output: { cut: boolean } = { cut: false },
): { text: string; whole: boolean } {
  const { text: kept, lost } = output.cut
    ? withoutTornEnd(bytes, redactKeys)
    : { text: Buffer.from(redactKeys(bytes.toString('utf8'))), lost: 0 }
  if (kept.length <= RESULT_MAX_BYTES)
    return output.cut
      ? { text: `${kept.toString('utf8')}\n[… at least ${lost} bytes left out …]`, whole: false }
      : { text: kept.toString('utf8'), whole: true }
  let head = HALF
  while (continues(kept[head])) head -= 1
  let tail = kept.length - HALF
  while (continues(kept[tail])) tail += 1
  const left = `${output.cut ? 'at least ' : ''}${tail - head + lost} bytes left out`
  const [start, end] = [kept.toString('utf8', 0, head), kept.toString('utf8', tail)]
  return { text: `${start}\n[… ${left} …]\n${end}`, whole: false }
}
