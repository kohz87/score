import { RESULT_MAX_BYTES } from './limits.ts'

/** What the end of cut output loses: half a key has no shape, so nothing could find it there. */
const TORN_BYTES = 512
const HALF = RESULT_MAX_BYTES / 2

const continues = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80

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
  const whole = output.cut ? bytes.subarray(0, Math.max(0, bytes.length - TORN_BYTES)) : bytes
  const lost = bytes.length - whole.length
  const text = redactKeys(whole.toString('utf8'))
  const kept = Buffer.from(text)
  if (kept.length <= RESULT_MAX_BYTES)
    return output.cut
      ? { text: `${text}\n[… at least ${lost} bytes left out …]`, whole: false }
      : { text, whole: true }
  let head = HALF
  while (continues(kept[head])) head -= 1
  let tail = kept.length - HALF
  while (continues(kept[tail])) tail += 1
  const left = `${output.cut ? 'at least ' : ''}${tail - head + lost} bytes left out`
  const [start, end] = [kept.toString('utf8', 0, head), kept.toString('utf8', tail)]
  return { text: `${start}\n[… ${left} …]\n${end}`, whole: false }
}
