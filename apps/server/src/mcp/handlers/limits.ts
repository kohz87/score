import { HttpError } from '../../errors.ts'

export const MAX_LIST = 50

// Zod's max() counts UTF-16 units; the documented limits are bytes.
export function checkText(value: string, bytes: number): void {
  if (value.includes('\0'))
    throw new HttpError(400, 'bad_request', 'Text can’t contain null bytes.')
  if (Buffer.byteLength(value, 'utf8') > bytes)
    throw new HttpError(413, 'payload_too_large', `Text may be at most ${bytes} bytes`)
}
