const [QUOTE, SLASH, COMMA] = ['"', '\\', ','].map((sign) => sign.charCodeAt(0))
const OPEN = new Set(['[', '{'].map((sign) => sign.charCodeAt(0)))
const CLOSE = new Set([']', '}'].map((sign) => sign.charCodeAt(0)))

/**
 * Whether a message has more entries, or more of them one in the other, than may be read. Said before anything reads it: a short
 * message of countless tiny entries costs hundreds of times its own size to read. Whether it is JSON at all isn't said.
 */
export function tooMany(message: Buffer, most: { entries: number; depth: number }): boolean {
  let entries = 0
  let depth = 0
  for (let at = 0; at < message.length; at += 1) {
    const sign = message[at]!
    if (sign === QUOTE) {
      // A picture is one long text: its end is looked for, not walked to.
      for (;;) {
        const end = message.indexOf(QUOTE!, at + 1)
        if (end < 0) return false
        let slashes = 0
        while (end - 1 - slashes > at && message[end - 1 - slashes] === SLASH) slashes += 1
        at = end
        if (slashes % 2 === 0) break
      }
    } else if (sign === COMMA) entries += 1
    else if (OPEN.has(sign)) {
      entries += 1
      depth += 1
      if (depth > most.depth) return true
    } else if (CLOSE.has(sign)) depth -= 1
    if (entries > most.entries) return true
  }
  return false
}
