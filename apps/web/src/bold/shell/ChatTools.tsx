import { useContext } from 'react'
import { SearchIcon, TerminalIcon } from '../BoldIcons.tsx'
import { ShellToolsContext } from './shell-tools.ts'

/**
 * Search and, where the server offers one, the terminal: at the head of the chat list, or beside the chat picker where
 * the list is hidden (`compact`). The prototype's rail has neither; Ctrl+K and Ctrl+` open them from every page.
 */
export function ChatTools({ compact = false }: { compact?: boolean }) {
  const tools = useContext(ShellToolsContext)
  if (!tools) return null
  return (
    <div className={`bold-chat-tools${compact ? ' compact' : ''}`}>
      <button
        type="button"
        className="bold-chat-find"
        aria-label="Search"
        aria-haspopup="dialog"
        aria-expanded={tools.searchOpen}
        aria-keyshortcuts="Control+K Meta+K"
        title="Search (Ctrl+K)"
        onClick={tools.openSearch}
      >
        <SearchIcon size={16} />
        {!compact && (
          <>
            <span>Search</span>
            <kbd className="kbd">Ctrl K</kbd>
          </>
        )}
      </button>
      {tools.openTerminal && (
        <button
          type="button"
          className="bold-chat-new"
          aria-label="Terminal"
          aria-keyshortcuts="Control+` Meta+`"
          title="Terminal (Ctrl+`)"
          onClick={tools.openTerminal}
        >
          <TerminalIcon size={16} />
        </button>
      )}
    </div>
  )
}
