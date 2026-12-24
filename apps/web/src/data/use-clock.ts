import { useEffect, useState } from 'react'

/** The time, read again every so often, for a line that counts. */
export function useClock(every: number, read: () => number = Date.now): number {
  const [now, setNow] = useState(read)
  useEffect(() => {
    const timer = setInterval(() => setNow(read()), every)
    return () => clearInterval(timer)
  }, [every, read])
  return now
}
