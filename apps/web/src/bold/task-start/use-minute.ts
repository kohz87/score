import { useEffect, useState } from 'react'

/** The time, once a minute: "Tomorrow 9:00" becomes "Today 9:00" on a page that stays open. */
export function useMinute(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}
