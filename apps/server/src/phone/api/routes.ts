import { APP_ROOT } from '@score/contract'

// Everything that a linked phone may ask of Score (decision 232). Written out by hand: a route that isn't here can't be added to the
// door (`app.ts` refuses it), and a test asks the door for every other route Score has.

export const APP_ROUTES = [
  'GET /hello',
  'GET /update',
  'GET /home',
  'GET /agents',
  'GET /chats',
  'GET /chats/:chatId/messages',
  'POST /chats/:chatId/messages',
  'POST /chats/:chatId/messages/:messageId/stop',
  'POST /chats/:chatId/messages/:messageId/add',
  'POST /chats/:chatId/read',
  'GET /chats/:chatId/messages/:messageId/files/:n',
  'GET /waiting',
  'POST /waiting/approvals/:approvalId',
  'POST /waiting/questions/:questionId',
  'GET /tasks',
  'POST /tasks',
  'POST /tasks/start',
  'GET /tasks/:taskId',
  'POST /tasks/:taskId/change',
  'POST /tasks/:taskId/act',
  'POST /tasks/:taskId/edit',
  'GET /tasks/:taskId/files/:n',
  'POST /files',
  'GET /reports',
  'GET /screens',
  'GET /screens/:agentId',
  'GET /screens/:agentId/picture',
  'POST /screens/:agentId/stop',
  'GET /settings/agents',
  'POST /settings/pause-all',
  'POST /settings/resume-all',
  'POST /settings/agents/:agentId/pause',
  'POST /settings/agents/:agentId/resume',
  'GET /settings/agents/:agentId/models',
  'POST /settings/agents/:agentId/model',
  'GET /device',
  'PUT /device/settings',
  'DELETE /device',
  'GET /stream',
] as const
export const doorRoutes: ReadonlySet<string> = new Set(
  APP_ROUTES.map((route) => route.replace(' ', ` ${APP_ROOT}`)),
)
