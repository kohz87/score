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
  'GET /device',
  'PUT /device/settings',
  'DELETE /device',
  'GET /stream',
] as const
export const doorRoutes: ReadonlySet<string> = new Set(
  APP_ROUTES.map((route) => route.replace(' ', ` ${APP_ROOT}`)),
)
