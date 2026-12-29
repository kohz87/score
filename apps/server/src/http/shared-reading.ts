/**
 * One reading for everybody who asks at about the same time (decision 260): read at most once in `every` ms, however many pages ask and
 * however often. Nobody gets an answer that is older than their question, unless nothing happened since: `head` is the number of the last
 * event. Who asks too soon after a reading waits for the next one, together with all others.
 */
export function sharedReading<T>(
  read: () => T,
  head: () => number,
  every = 1_000,
): () => Promise<T> {
  let last: { value: T; head: number } | null = null
  let readAt = -Infinity
  let next: Promise<T> | null = null
  const now = () => performance.now()
  const readNow = () => {
    last = null
    try {
      const seen = head()
      last = { value: read(), head: seen }
      return last.value
    } finally {
      readAt = now()
    }
  }
  return async () => {
    if (next) return next
    const wait = readAt + every - now()
    if (wait <= 0) return readNow()
    if (last?.head === head()) return last.value
    next = new Promise((resolve) => setTimeout(resolve, wait)).then(() => {
      next = null
      return readNow()
    })
    return next
  }
}
