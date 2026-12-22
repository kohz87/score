/**
 * The data of each event in an event stream. Names, ids and comments are passed over, and so is an event without data: some
 * servers open with one. An event counts only once its empty line came, so a cut one is never given out.
 */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  // Joined only when a line ends: a long line in many pieces must not be read again with each of them.
  let open: string[] = []
  let data: string[] = []
  let afterReturn = false
  for await (const bytes of body) {
    let piece = decoder.decode(bytes, { stream: true })
    if (piece === '') continue
    // The two characters of one line break can come in two pieces.
    if (afterReturn && piece.startsWith('\n')) piece = piece.slice(1)
    afterReturn = piece === '' ? false : piece.endsWith('\r')
    if (!/[\r\n]/.test(piece)) {
      open.push(piece)
      continue
    }
    const lines = (open.join('') + piece).split(/\r\n|\r|\n/)
    open = [lines.pop()!]
    for (const line of lines) {
      if (line === '') {
        const event = data.join('\n')
        data = []
        if (event !== '') yield event
      } else if (line === 'data') data.push('')
      else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
    }
  }
}
