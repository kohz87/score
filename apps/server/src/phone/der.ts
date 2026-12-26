// Just enough DER (X.690) to write one certificate (decision 232). It only writes; everything that comes from outside is read by
// OpenSSL. `openssl x509` and `asn1parse` read the result back in the tests.

const length = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let rest = n; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
export const tlv = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([tag]), length(body.length), body])
}

export const sequence = (...parts: Uint8Array[]) => tlv(0x30, ...parts)
export const setOf = (part: Uint8Array) => tlv(0x31, part)
export const octets = (bytes: Uint8Array) => tlv(0x04, bytes)
export const bits = (bytes: Uint8Array, unused = 0) => tlv(0x03, Buffer.from([unused]), bytes)
export const yes = () => tlv(0x01, Buffer.from([0xff]))
export const utf8 = (text: string) => tlv(0x0c, Buffer.from(text, 'utf8'))
/** `[n] EXPLICIT`. */
export const tagged = (n: number, part: Uint8Array) => tlv(0xa0 | n, part)

/** A whole number that isn't negative, from its bytes: the shortest form, with a zero in front where its top bit is set. */
export function integer(bytes: Uint8Array): Buffer {
  let from = 0
  while (from < bytes.length - 1 && bytes[from] === 0) from += 1
  const short = bytes.length === 0 ? Buffer.from([0]) : Buffer.from(bytes.subarray(from))
  return tlv(0x02, ...(short[0]! & 0x80 ? [Buffer.from([0]), short] : [short]))
}

export function oid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number)
  const base128 = (n: number): number[] => {
    const out = [n % 128]
    for (let left = Math.floor(n / 128); left > 0; left = Math.floor(left / 128))
      out.unshift(0x80 | (left % 128))
    return out
  }
  return tlv(0x06, Buffer.from([first * 40 + second, ...rest].flatMap(base128)))
}

/** RFC 5280, 4.1.2.5: two digits for the year before 2050, four from then on. */
export function time(at: Date): Buffer {
  const digits = at
    .toISOString()
    .replace(/\.\d+Z$/, 'Z')
    .replace(/[-:T]/g, '')
  return at.getUTCFullYear() < 2050
    ? tlv(0x17, Buffer.from(digits.slice(2), 'latin1'))
    : tlv(0x18, Buffer.from(digits, 'latin1'))
}
