import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Point } from './board-geometry.ts'
import { pointOn } from './board-sight.ts'

/** Files dropped on the canvas. True while some are held over it. */
export function useBoardDrop(board: {
  zoom: number
  scroller: RefObject<HTMLElement | null>
  onFiles(files: File[], at: Point): void
}): boolean {
  const [over, setOver] = useState(false)
  const now = useRef(board)
  useEffect(() => {
    now.current = board
  })
  useEffect(() => {
    const drag = (event: DragEvent) => {
      const { dataTransfer: data, target } = event
      if (event.defaultPrevented || !data?.types.includes('Files')) return
      // A little beside the canvas the browser would open the file in place of Score.
      event.preventDefault()
      const { scroller, zoom, onFiles } = now.current
      const area = scroller.current
      const on = area !== null && target instanceof Node && area.contains(target)
      data.dropEffect = on ? 'copy' : 'none'
      setOver(on && event.type === 'dragover')
      if (on && event.type === 'drop')
        onFiles([...data.files], pointOn(area, zoom, { x: event.clientX, y: event.clientY }))
    }
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setOver(false)
    }
    window.addEventListener('dragover', drag)
    window.addEventListener('drop', drag)
    window.addEventListener('dragleave', leave)
    return () => {
      window.removeEventListener('dragover', drag)
      window.removeEventListener('drop', drag)
      window.removeEventListener('dragleave', leave)
    }
  }, [])
  return over
}
