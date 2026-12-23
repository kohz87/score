import { useCallback, useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ChatTools } from '../shell/ChatTools.tsx'
import { ChatSelect } from './ChatSelect.tsx'
import { chatAddress, type ChatLists } from './chat-model.ts'

/**
 * The head's chat picker. A pick can swap the whole head (a room for a direct chat), so keyboard focus goes back to
 * the new picker until the person moves to something else.
 */
export function useChatPicker(
  lists: ChatLists,
  selected: string | null,
  shown: boolean,
): ReactNode {
  const navigate = useNavigate()
  const wanted = useRef(false)
  const restore = useCallback((node: HTMLSpanElement | null) => {
    if (node && wanted.current && document.activeElement === document.body)
      node.querySelector('select')?.focus()
  }, [])
  if (!shown) return null
  return (
    <>
      <span
        className="bold-chat-picker"
        ref={restore}
        onBlur={(event) => {
          // A removed head blurs to nowhere; only a move to another control gives the picker up.
          if (event.relatedTarget) wanted.current = false
        }}
      >
        <ChatSelect
          lists={lists}
          selected={selected}
          onPick={(entry) => {
            wanted.current = true
            void navigate(chatAddress(entry))
          }}
        />
      </span>
      <ChatTools compact />
    </>
  )
}
