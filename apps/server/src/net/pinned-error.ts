export type PinnedErrorCode =
  'address' | 'other_origin' | 'too_large' | 'timeout' | 'network' | 'tls'

const SAID: Record<PinnedErrorCode, string> = {
  address: 'The address is not one this request may reach',
  other_origin: 'The request was for another address than the one allowed',
  too_large: 'The answer is too large',
  timeout: 'No answer in time',
  network: 'The address could not be reached',
  tls: 'The certificate is not valid',
}

/** A code only. The address, the headers and the text of the other side stay out, and so does the underlying error. */
export class PinnedError extends Error {
  override readonly name = 'PinnedError'
  readonly code: PinnedErrorCode
  /** False only when nothing of the request can have gone out: it broke before the connection stood. */
  sent = true
  constructor(code: PinnedErrorCode) {
    super(SAID[code])
    this.code = code
  }
}
