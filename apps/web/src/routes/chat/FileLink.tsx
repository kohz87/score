import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { rememberOpenedRow } from '../../bold/chats/opened-row.ts'
import { InLinkContext, MessagePlaceContext, useRoomFiles } from './message-files.ts'
import { namedFile } from './named-file.ts'

const plainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/** A link to a file. Another tab or window opens the same address, at once. */
export function FileLink({
  row,
  addressFrom,
  prepare,
  onOpen,
  className = 'chat-workspace-link',
  children,
}: {
  /** Closing the panel gives focus back to the element marked so. */
  row: string
  /** The address, from the one the person is at; null when there is none. */
  addressFrom: (search: string) => string | null
  /** Runs before the link is followed, which may change the address. */
  prepare?: (() => Promise<void>) | undefined
  /** Runs when the link is pressed to open the file here. */
  onOpen?: () => void
  className?: string
  children: ReactNode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const files = useRoomFiles()
  const here = useRef<string | null>(location.key)
  useEffect(() => {
    here.current = location.key
    return () => {
      here.current = null
    }
  }, [location.key])
  const to = addressFrom(location.search)
  if (to === null) return children
  return (
    <Link
      className={className}
      to={to}
      data-files-row={row}
      onClick={(event) => {
        if (!plainClick(event)) return
        rememberOpenedRow(row)
        onOpen?.()
        if (!prepare) return
        event.preventDefault()
        const from = location.key
        const open = () => {
          // Whoever went on to another place meanwhile stays there. In a room the chat knows, not this link: its message
          // may have been drawn anew, and the click still counts.
          if ((files ? files.placeNow() : here.current) === from)
            void navigate(addressFrom(location.search) ?? to)
        }
        // Also when it couldn't be read: the file itself may still open.
        void prepare().then(open, open)
      }}
    >
      <InLinkContext value={true}>{children}</InLinkContext>
    </Link>
  )
}

/**
 * Words of a message that name a file: a link in the bold room when the file is there (RT.U1-22) or the job's results have
 * it, else the words.
 */
export function NamedFile({
  text,
  sure = false,
  children,
}: {
  text: string
  /** The place says that it is a file, whatever its ending. */
  sure?: boolean
  children: ReactNode
}) {
  const files = useRoomFiles()
  const place = useContext(MessagePlaceContext)
  const inLink = useContext(InLinkContext)
  const agentId = place?.agentId
  const folder = place?.folder
  const path = files && agentId && !inLink ? namedFile(text, sure) : null
  const names = files?.names
  const subscribe = useCallback(
    (listener: () => void) => names?.subscribe(listener) ?? (() => undefined),
    [names],
  )
  const found = useSyncExternalStore(subscribe, () =>
    names && agentId && path !== null ? names.pathOf(agentId, path, folder) : null,
  )
  useEffect(
    () => (names && agentId && path !== null ? names.show(agentId, path, folder) : undefined),
    [agentId, folder, names, path],
  )
  if (!files || !agentId || path === null) return children
  // Not found: where it would have to be, so that no other file of that name opens.
  const at = folder && found !== null ? files.names.folderOf(agentId, path, folder) : folder
  const target = { agentId, path: found ?? path, ...(at ? { folder: at } : {}) }
  return (
    <FileLink
      row={`chip:name:${agentId}/${path}`}
      addressFrom={(search) =>
        files.linkFor(place.jobId, target, search, true, sure || found !== null)
      }
      prepare={() => files.prepare(place.jobId)}
    >
      {children}
    </FileLink>
  )
}
