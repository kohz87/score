import { folderOfMessage, type AgentSummary, type Message } from '@score/contract'
import { createContext, useContext, useMemo } from 'react'
import { isCodingRuntime } from '../team/quota-view.ts'
import type { FilePart, PanelLink } from './message-item-types.ts'

/** A file by the agent whose folder it is in and its path there; `folder`: another one, where that agent worked. */
export type FileTarget = { agentId: string; path: string; folder?: string | undefined }

/** How the bold room opens the files its messages name: in its panel, beside the chat. The classic pages have none. */
export type RoomFiles = {
  /**
   * The address, from the one the person is at; null when Score can't open it. `loose`: a name as it stands in a text, not
   * a link, so a bare name may be one of the job's results in some folder. `there` false: nobody knows of such a file in
   * the folder, so only a result of the job opens.
   */
  linkFor: (
    jobId: string | null,
    target: FileTarget,
    search: string,
    loose?: boolean,
    there?: boolean,
  ) => string | null
  /** Which names are files of an agent's folder now. */
  names: {
    subscribe: (listener: () => void) => () => void
    pathOf: (agentId: string, name: string, folder?: string) => string | null
    /** The folder it was found in; undefined: the agent's own. */
    folderOf: (agentId: string, name: string, folder?: string) => string | undefined
    /** Asks for it while the name is on screen, which ends with the answer. */
    show: (agentId: string, name: string, folder?: string) => () => void
  }
  /** A page or a drawing that stands in a message, by the number of its block. */
  typedLink: (messageId: string, block: number, search: string) => string
  /** A handed-over file; null keeps the chip's own preview. */
  partLink: (
    message: Message,
    part: FilePart,
    previous: boolean,
    /** `MessagePlace.folder` of the message. */
    folder?: string,
  ) => PanelLink | null
  /** Reads what the job made again when that is out of date, before a link is followed. */
  prepare: (jobId: string | null) => Promise<void>
  /** The key of the place the person is at now; null once the chat is closed. Outlives a message that is drawn anew. */
  placeNow: () => string | null
}
/** Set where a chat stands on another page: the search of the address under which Chats has it. Files open there. */
export const FilesPlaceContext = createContext<string | null>(null)
export const RoomFilesContext = createContext<RoomFiles | null>(null)

/** What the parts of one message need to know of it. */
export type MessagePlace = {
  roomId: string
  messageId: string
  jobId: string | null
  /** The agent that wrote it: a path in it is in that agent's folder. */
  agentId: string | null
  /** Set for a coding agent, which may have worked in another folder than its own (`WorkFolderSchema`). */
  folder?: string | undefined
}
export const MessagePlaceContext = createContext<MessagePlace | null>(null)

export function useMessagePlace(
  { id, roomId, jobId, author }: Message,
  agents: readonly Pick<AgentSummary, 'id' | 'runtime'>[],
): MessagePlace {
  const agentId = author.kind === 'agent' ? author.agentId : null
  const isCoding = isCodingRuntime(agents.find((agent) => agent.id === agentId)?.runtime)
  return useMemo(
    () => ({
      ...{ roomId, messageId: id, jobId: jobId ?? null, agentId },
      ...(isCoding ? { folder: folderOfMessage(id) } : {}),
    }),
    [agentId, id, isCoding, jobId, roomId],
  )
}

/** Set inside a link: a file named in its words is no second link in it. */
export const InLinkContext = createContext(false)

export const useRoomFiles = () => useContext(RoomFilesContext)
