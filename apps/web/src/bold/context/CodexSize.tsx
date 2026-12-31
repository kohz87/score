import { useState } from 'react'
import { MeterPanel } from './MeterPanel.tsx'

/** Codex tells neither how full a chat is nor when it was shortened, and nothing can ask it to. */
export function CodexSize({ name }: { name: string }) {
  const [open, setOpen] = useState(false)
  return (
    <MeterPanel
      name={name}
      open={open}
      onOpen={setOpen}
      words={
        <>
          Context <span>not known</span>
        </>
      }
    >
      <p className="chat-ctx-summary">Codex doesn’t tell how full this chat is.</p>
      <p className="chat-ctx-meta">Score can’t ask it to compact.</p>
    </MeterPanel>
  )
}
