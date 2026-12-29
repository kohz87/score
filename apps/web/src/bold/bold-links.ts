/**
 * Every destination inside the bold shell. The query parameters are read by later tasks:
 * `job`/`message` by the room (11.4), `with`/`chat` by one-to-ones (11.7), `note` by Library (11.10e),
 * `start` by Start a job (11.10c), `/b/workflows[/:id]` is the Workflows designer (RT.U1-3), `first` by first run (11.10b),
 * `add` by Add an agent (11.8c), and `command` by the composer's slash-command hand-off (11.4a).
 */

function boldQuery(values: Record<string, string>): string {
  return `/b?${new URLSearchParams(values).toString()}`
}

/** 11.4 room: open a team-room job. */
export function boldJobLink(jobId: string): string {
  return boldQuery({ job: jobId })
}

/** 11.4 room: open a team-room message at its job. */
export function boldMessageLink(jobId: string, messageId: string): string {
  return boldQuery({ job: jobId, message: messageId })
}

/** 11.7 one-to-ones: open an agent's chat, at one message when a search found it. */
export function boldChatLink(agentId: string, chatId: string, messageId?: string): string {
  return boldQuery({ with: agentId, chat: chatId, ...(messageId ? { message: messageId } : {}) })
}

/** 11.7 "Take it aside": a new one-to-one whose first message refers to the team-room job. */
export function boldChatRefLink(agentId: string, chatId: string, jobId: string): string {
  return boldQuery({ with: agentId, chat: chatId, ref: jobId })
}

/** 11.7 "Take it aside" / "Bring into a new chat": an empty new chat that refers to a job; it is made on first send. */
export function boldAsideLink(agentId: string, jobId: string): string {
  return boldQuery({ with: agentId, ref: jobId })
}

/** 11.7 one-to-ones: open an agent's home, keeping the room's job and any other unrelated parameters. */
export function boldOneToOneLink(agentId: string, search = ''): string {
  const params = new URLSearchParams(search)
  params.set('with', agentId)
  params.delete('chat')
  params.delete('ref')
  return `/b?${params.toString()}`
}

/** 11.12b search: a schedule is listed as Assigned in the agent's Work (RT.U1-3: it is managed in Workflows). */
export function boldAgentRoutinesLink(agentId: string): string {
  return `/b/agents/${encodeURIComponent(agentId)}#agent-routines`
}

/** RT.U3-15: a group chat, such as the one a board has with an agent, at one of its messages when that is given. */
export function boldRoomLink(roomId: string, messageId?: string): string {
  return boldQuery({ room: roomId, ...(messageId ? { message: messageId } : {}) })
}

/** 11.10e Library: open a note. */
export function boldNoteLink(path: string): string {
  return boldQuery({ note: path })
}

/** The Tasks page, or one task: its details open over the board. */
export function boldTaskLink(taskId?: string): string {
  return taskId ? `/b/tasks/${encodeURIComponent(taskId)}` : '/b/tasks'
}

/** RT.U2 Boards: the page with the board that was open last, or one of them. */
export function boldBoardLink(boardId?: string): string {
  return boardId ? `/b/boards/${encodeURIComponent(boardId)}` : '/b/boards'
}

/**
 * Open a run (by its brief id). 3.29.0: the run's chat opens with its Graph tab (BoldRoom resolves `?run=`); a run that
 * belongs to no chat opens as a read-only sheet over Workflows. There is no run page any more.
 */
export function boldRunLink(briefId: string): string {
  return boldQuery({ run: briefId })
}

/** 11.10c Start a job: open its dialog, optionally with a saved recipe already chosen (2.8.0). */
export function boldStartJobLink(recipeId?: string): string {
  return boldQuery(recipeId ? { start: 'job', recipe: recipeId } : { start: 'job' })
}

/** 2.8.0 Recipes, RT.U1-3 Workflows: the page, or one recipe (`new` starts a new one). */
export function boldRecipesLink(recipeId?: string): string {
  return recipeId ? `/b/workflows/${encodeURIComponent(recipeId)}` : '/b/workflows'
}

/** 11.10b First run: replay it. */
export function boldFirstRunLink(): string {
  return boldQuery({ first: 'run' })
}

/** 11.4a composer: load a slash command. */
export function boldCommandLink(name: string): string {
  return boldQuery({ command: name })
}

/** 11.8c Add an agent: open the team page's add flow. */
export function boldAddAgentLink(): string {
  return '/b/agents?add=agent'
}

export function boldSettingsSectionLink(sectionId: string): string {
  return `/b/settings/${encodeURIComponent(sectionId)}`
}

/** The Workbench tabs a Results card links to (11.5); the Workbench screen itself reads `work` in 11.6b. */
export type WorkbenchTab = 'code' | 'screen' | 'draft' | 'workbench'

/** 11.6b Workbench: a job's Workbench at the tab a Results card chose, optionally on one file. */
export function workbenchHref(jobId: string, tab: WorkbenchTab, file?: string): string {
  return boldQuery(file ? { job: jobId, work: tab, file } : { job: jobId, work: tab })
}

/** 11.6b: an agent's full screen, reached from the Workbench and the agent page. */
export function boldAgentScreenLink(agentId: string): string {
  return `/b/screen/${encodeURIComponent(agentId)}`
}

/** RT.R6-9: the shared browser, and the switch that gives an agent a screen of its own. */
export const SHARED_BROWSER_LINK = '/b/screens/shared-browser'
export const agentScreenSwitchLink = (agentId: string): string =>
  `/b/agents/${encodeURIComponent(agentId)}#agent-screen`

/** What a coding agent may do, with "May work on schedules" (decision 229). */
export const boldAgentAccessLink = (agentId: string): string =>
  `/b/agents/${encodeURIComponent(agentId)}#agent-safety`

/** 11.8b: the agent's Workspace tab (inside More), optionally on one file. */
export function boldAgentWorkspaceLink(agentId: string, path?: string): string {
  const query = path ? `?path=${encodeURIComponent(path)}` : ''
  return `/b/agents/${encodeURIComponent(agentId)}${query}#agent-workspace`
}

/** Normalises the paths workspace links and Workbench files use before comparing them. */
export function samePath(one: string, other: string): boolean {
  const clean = (path: string) => path.replace(/^\.\//u, '').replace(/^\/+/u, '')
  return clean(one) === clean(other)
}
