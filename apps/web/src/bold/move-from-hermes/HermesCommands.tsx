import type { HermesCommand } from '@score/contract'
import { useId, useState } from 'react'
import { copyText } from '../../data/clipboard.ts'

/** Commands for Hermes, exactly as the server wrote them. Score only shows them. */
export function HermesCommands({ commands }: { commands: readonly HermesCommand[] }) {
  if (commands.length === 0) return null
  return (
    <ol className="bold-move-commands" data-protected="block" aria-label="Commands for Hermes">
      {commands.map((one) => (
        <Command key={`${one.command}\n${one.why}`} {...one} />
      ))}
    </ol>
  )
}

function Command({ why, command }: HermesCommand) {
  const id = useId()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <li>
      <p>{why}</p>
      <div className="bold-move-command">
        <code id={id}>{command}</code>
        <button
          type="button"
          className="btn sm"
          aria-describedby={id}
          onClick={() => void copyText(command).then(setCopied)}
        >
          Copy
        </button>
      </div>
      <span role="status" className="small muted">
        {copied === null ? '' : copied ? 'Copied.' : 'Couldn’t copy it. Select the text instead.'}
      </span>
    </li>
  )
}
