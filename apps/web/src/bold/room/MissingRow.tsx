import { useEffect, useRef } from 'react'
import type { Gap } from './chat-run.ts'

/** Where messages are missing in between (RT.U1-33). It reads them as soon as it comes into view; a press does it too. */
export function MissingRow({ gap, onLoad }: { gap: Gap; onLoad: (gap: Gap) => void }) {
  const row = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (gap.loading || !row.current || typeof IntersectionObserver !== 'function') return
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoad(gap)
    })
    seen.observe(row.current)
    return () => seen.disconnect()
  }, [gap, onLoad])
  return (
    <button type="button" className="bold-history" ref={row} onClick={() => onLoad(gap)}>
      Messages are missing here. Load them.
    </button>
  )
}
