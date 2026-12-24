import { useEffect, useRef, useState, type DragEvent } from 'react'
import { filesInDrag } from './bold-library-model.ts'
import { canMoveTo } from './knowledge-tree-model.ts'

/** A closed folder opens when somebody waits over it with something in hand. */
const OPEN_AFTER_MS = 600

/** Dragging a note, a file or a folder onto a folder of the tree; files from the computer go through the same places. */
export function useTreeDrag({
  onMove,
  onFiles,
  onFilesOver,
}: {
  onMove: (path: string, kind: 'folder' | 'note' | 'document', folder: string) => void
  onFiles: (files: File[], folder: string) => void
  /** The folder that files from the computer are over; null when they left it. */
  onFilesOver: (folder: string | null) => void
}) {
  const held = useRef<{ path: string; kind: 'folder' | 'note' | 'document' } | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const waiting = useRef<{ folder: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const stopWaiting = () => {
    clearTimeout(waiting.current?.timer)
    waiting.current = null
  }
  useEffect(() => stopWaiting, [])
  const end = () => {
    held.current = null
    stopWaiting()
    setTarget(null)
  }
  return {
    target,
    source: (path: string, kind: 'folder' | 'note' | 'document') => ({
      draggable: true,
      onDragStart: (event: DragEvent) => {
        held.current = { path, kind }
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', path)
      },
      onDragEnd: end,
    }),
    over: (folder: string, open?: () => void) => ({
      onDragOver: (event: DragEvent) => {
        const files = filesInDrag(event)
        if (!files && !held.current) return
        // The innermost row decides, also when it says no.
        event.stopPropagation()
        if (!files && !canMoveTo(held.current!.path, folder)) return setTarget(null)
        event.preventDefault()
        if (files) onFilesOver(folder)
        setTarget(folder)
        if (open && waiting.current?.folder !== folder) {
          stopWaiting()
          waiting.current = { folder, timer: setTimeout(open, OPEN_AFTER_MS) }
        } else if (!open) stopWaiting()
      },
      onDragLeave: (event: DragEvent) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        stopWaiting()
        setTarget(null)
        onFilesOver(null)
      },
      onDrop: (event: DragEvent) => {
        const item = held.current
        const files = filesInDrag(event)
        if (!files && !item) return
        event.preventDefault()
        event.stopPropagation()
        end()
        if (files) onFiles([...event.dataTransfer.files], folder)
        else if (canMoveTo(item!.path, folder)) onMove(item!.path, item!.kind, folder)
      },
    }),
  }
}

export type TreeDrag = ReturnType<typeof useTreeDrag>
