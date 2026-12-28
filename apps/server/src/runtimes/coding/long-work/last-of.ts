import { LONG_WORK_OUTPUT_BYTES, type LongWorkOutput } from '@score/contract'
import { tailBytes } from '../../../domain/watch-frames.ts'
import { redact } from '../../../redact.ts'
import { plainOutput } from '../../score/sandbox/clean-pieces.ts'

/** Without colours, which could hide a key, and then without keys. */
export const plainWords = (text: string): string => redact(plainOutput(text))

const MOST = LONG_WORK_OUTPUT_BYTES - 40

/** The end of it, as it is kept and sent. `cut`: more of it is gone already. */
export function lastOf(plain: string, cut: boolean): LongWorkOutput {
  return { text: tailBytes(plain, MOST).text, cut: cut || Buffer.byteLength(plain) > MOST }
}
