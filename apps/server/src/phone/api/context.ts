import type {
  AgentSummary,
  AppTaskAction,
  Approval,
  ApprovalChoice,
  BotScreenStatus,
  ListAnswer,
  MemoryItem,
  MessagePart,
  NamedKind,
  TaskColumn,
  TaskCreateRequestSchema,
  TaskPatchRequest,
} from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ModelsFor } from '../../app-phone-models.ts'
import type { newestApp } from '../../app-phone-update.ts'
import type { ScoreDb } from '../../db/index.ts'
import type { ProgramView } from '../../domain/needs-elsewhere.ts'
import type { BotScreenFrame, BotScreenSize } from '../../desks/view/types.ts'
import { HttpError } from '../../errors.ts'
import type { AgentPause } from '../../http/agent-pause.ts'
import type { AnswerQuestion } from '../../http/questions.ts'
import type { ReportLoader } from '../../http/report-loader.ts'
import type { postMessage, WrittenElsewhere } from '../../http/rooms/post-message.ts'
import type { MessageBody } from '../../http/rooms/route-schemas.ts'
import type { ChangeModel } from '../../http/score-agents.ts'
import type { newTask, openingFor } from '../../http/tasks.ts'
import type { TeamPause } from '../../http/team-pause.ts'
import type { Ingest } from '../../hub/ingest.ts'
import type { KnowledgeVault } from '../../knowledge/vault.ts'
import type { MediaStore } from '../../media/store.ts'
import type { Guest } from '../listener.ts'
import { phoneOf, type Phone } from '../store.ts'
import { assertChatShown } from './shown-chats.ts'

/** A file of a message: an upload, or one in the folder of an agent. */
export interface FileShown {
  kind: 'file'
  name: string
  from: { mediaId: string } | { agentId: string; path: string; folder?: string | undefined }
}
/** What a reply names as a picture, by the rules of the web (decision 284). It throws an `HttpError` with the sentence that says why not. */
export type ReadNamedForPhones = (at: {
  agentId: string
  messageId: string
  name: string
}) => Promise<{ kind: NamedKind; title: string; type: string; bytes: Buffer }>
/** How a message and a question look outside Score's pages: one set of rules for Telegram and for the app. */
export interface ShownElsewhere {
  /** What stands under the command. Null: it is answered in Score. The app's own rule, `app-phone-commands.ts`. */
  commandOnPhone(this: void, approval: Approval): string[] | null
  /** The same for a card with a list of calls, in a place that draws each of them. */
  callsOnPhone(this: void, approval: Approval): string[] | null
  showsAll(this: void, text: string): boolean
  filesIn(
    this: void,
    parts: readonly MessagePart[],
    agentId: string,
    messageId?: string,
  ): { files: FileShown[]; inScore: number }
}

/**
 * All that the app does with Knowledge (decision 238), written out by hand: who may read or change what, folders, and what is read
 * in every chat stay on the web, so no route can touch them.
 */
export type NotesForPhones = Pick<
  KnowledgeVault,
  | ('tree' | 'searchNotes' | 'readNote' | 'noteFile' | 'linkedFrom' | 'deletedNotes')
  | ('history' | 'version' | 'memoryOf' | 'memoryInGit')
  | (
      | 'writeNote'
      | 'tagNote'
      | 'moveNote'
      | 'deleteNote'
      | 'bringBack'
      | 'restoreNote'
      | ('wasWritten' | 'wasBroughtBack' | 'wasMoved')
      | 'forgetFact'
    )
>

/**
 * What the app's API needs of Score: the very functions that Score's pages use, so the same rules count (decision 232). Approvals,
 * new tasks and what is asked of a task go through this seam only.
 */
export interface AppApiDeps extends ShownElsewhere {
  db: ScoreDb
  ingest: Ingest
  clock: () => number
  getEpoch(this: void): string
  media: MediaStore
  guestOf(this: void, socket: unknown): Guest | null
  /** Takes the phone off the list, when `still` holds in that transaction. */
  unlink(this: void, id: string, still: Still): void
  /** Ends every connection of this phone, also the one that asks. */
  drop(this: void, id: string): void
  /** The agents that are ready. */
  agents(this: void): Promise<AgentSummary[]>
  post(
    this: void,
    roomId: string,
    body: MessageBody,
    from: WrittenElsewhere,
  ): ReturnType<typeof postMessage>
  /** "Add" under a message that named somebody who isn't in the room (decision 233). */
  add(
    this: void,
    at: { roomId: string; messageId: string; agentId: string },
    still: Still,
  ): Promise<unknown>
  stop(this: void, roomId: string, messageId: string, still: Still): Promise<void>
  /** Asks the engine of this one run to end it, and writes nothing: for a Stop that is written down already. */
  stopRun(this: void, run: { agentId: string; runId: string }): Promise<unknown>
  decide(
    this: void,
    asked: { approvalId: string; choice: ApprovalChoice; list?: ListAnswer },
    also: (sqlite: DatabaseSync, current: Approval) => void,
  ): Promise<Approval>
  /** Features of approvals that are switched off now. */
  disabled(this: void): readonly string[]
  /** Of a connector that is a program on this computer. */
  programOf: ProgramView
  answer: AnswerQuestion
  newTask(
    this: void,
    req: z.infer<typeof TaskCreateRequestSchema> & { shared?: string },
    key: string,
    still: Still,
  ): ReturnType<typeof newTask>
  /** Why this agent can't be given a task now; null: it can. */
  whyNoTasks(this: void, sqlite: DatabaseSync, agentId: string): string | null
  /** What its agent is told when it starts, as the page shows it. */
  openingFor: typeof openingFor
  /** `still` is asked in the very transaction that writes. */
  actOnTask(
    this: void,
    asked: {
      taskId: string
      action: AppTaskAction
      text?: string
      seen?: string
      from?: TaskColumn
    },
    still: (sqlite: DatabaseSync) => void,
  ): Promise<unknown>
  /** How many files of the task's work stand in Score's pages and aren't among these. */
  filesBeside(this: void, taskId: string, shown: readonly FileShown[]): Promise<number>
  /** Who does it, when it starts, and whether the person looks first. */
  editTask(
    this: void,
    taskId: string,
    change: Pick<TaskPatchRequest, 'assignee' | 'when' | 'check' | 'seen'>,
    still: (sqlite: DatabaseSync) => void,
  ): Promise<unknown>
  /** Its bytes, or one line that says why it stays in Score. */
  readFile(this: void, file: FileShown): Promise<{ name: string; bytes: Buffer } | string>
  readNamed: ReadNamedForPhones
  /** To look at only, and asked without a viewer: nobody who has control is ever looked at. */
  screens: {
    /** It has one, and it is switched on. */
    has(this: void, sqlite: DatabaseSync, agentId: string): boolean
    status(this: void, agentId: string): Promise<BotScreenStatus>
    /** A person has control of it now. It answers at once, whatever the screen does. */
    held(this: void, agentId: string): Promise<boolean>
    /** The same of the shared browser. Nothing else of that is ever asked. */
    sharedHeld(this: void): Promise<boolean>
    frame(
      this: void,
      agentId: string,
      size: BotScreenSize,
    ): Promise<BotScreenFrame | BotScreenStatus>
  }
  /** Undefined while Knowledge is off. */
  notes: NotesForPhones | undefined
  /** What an agent remembers that Score doesn't keep itself, to read only. */
  outsideMemory(this: void, agentId: string): Promise<MemoryItem[]>
  /** The figures of the page Reports, by its very function. */
  report: ReportLoader['load']
  /** Pause and Resume as the page has them, for one agent and for everyone. */
  pauseAgent: AgentPause
  pauseAll: TeamPause
  changeModel: ChangeModel
  /** What an agent of Score's own can answer with: the models of the connections that work, as the page lists them. */
  modelsFor: ModelsFor
  /** The app that a person put into Score's folder for their phones, or that Score fetched for a phone with this signature. */
  newestApp: ReturnType<typeof newestApp>
  onError(this: void, error: unknown): void
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Whose request it is, in the app's API only: set before anything else is done. */
    phone?: Phone
  }
}
export type Part = (app: FastifyInstance, deps: AppApiDeps) => void

/** Who signed the app that asks, as it says itself (since 0.4.1); it decides only which newer app is offered to it. */
export const signerOfApp = ({ headers }: FastifyRequest): string | undefined => {
  const signer = headers['x-score-app-key']
  return typeof signer === 'string' ? signer : undefined
}

export const phoneIn = (request: FastifyRequest): Phone => {
  if (!request.phone) throw new HttpError(401, 'not_linked', 'This phone isn’t linked.')
  return request.phone
}
/** Throws when the phone was removed, or when the chat of the request isn't one that it sees. */
export type Still = (sqlite: DatabaseSync) => Phone
const ChatOfSchema = z.object({ chatId: z.string().optional() }).catch({})
/**
 * Whether this phone may still do what it asked. Every route that changes something calls it in each transaction that writes (a test
 * walks over the list of routes): nothing can come between this look and the act.
 */
export function stillAllowed(request: FastifyRequest): Still {
  const { id } = phoneIn(request)
  const { chatId } = asked(ChatOfSchema, request.params)
  return (sqlite) => {
    const phone = phoneOf(sqlite, id)
    if (!phone) throw new HttpError(401, 'not_linked', 'This phone isn’t linked.')
    if (chatId !== undefined) assertChatShown(sqlite, chatId)
    return phone
  }
}

/** What the phone sent, checked. Any other error of a schema is Score's own fault, and is told and logged as that. */
export function asked<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const read = schema.safeParse(value)
  if (!read.success) throw new HttpError(400, 'bad_request', 'Score couldn’t read that.')
  return read.data
}
