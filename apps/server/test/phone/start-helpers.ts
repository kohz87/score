import { AppTaskDetailSchema, type AppStartCard } from '@score/contract'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { createTask, type NewTask } from '../../src/domain/score-tasks/store.ts'
import { project } from '../../src/domain/score-tasks/rows.ts'
import { insertRow } from '../db-helpers.ts'
import { newChat, type Joined } from '../score/join-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// Work that waits for the person's Start, on a linked phone (decision 230).

const now = () => new Date().toISOString()
/** An agent gave it out, after words from outside. */
export const asksStart = ({ server: { db } }: Joined, more: Partial<NewTask> & { assignee: string }) =>
  db.tx((sqlite) => createTask(sqlite, { title: 'Sum up the mails', body: 'All of this week.', createdBy: 'lead', origin: 'agent', wanted: false, asksStart: 'outside', depth: 1, ...more }, now()).task.id) // prettier-ignore
/** `giver` did its own part, gave this one out and waits for it. */
export async function givenBy(score: Joined, giver: string, taskId: string): Promise<void> {
  const chat = await newChat(score)
  score.server.db.tx((sqlite) => {
    insertRow(sqlite, 'passed_tasks', {
      ...{ task_id: taskId, agent_id: 'helper', room_id: chat.roomId, job_id: chat.id },
      ...{ chain_id: 'made-up', message_id: 'made-up', held: 1, by_rule: 0 },
    })
    sqlite.prepare("UPDATE score_tasks SET status = 'running', wanted = 1, waits = 1, assignee = 'helper', job_id = ?, message_id = 'made-up' WHERE id = ?").run(chat.id, giver) // prettier-ignore
    project(sqlite, giver, now())
  })
}
export const comment = ({ server: { db } }: Joined, taskId: string, text: string, author = 'you') =>
  db.tx((sqlite) => taskAction(sqlite, { taskId, action: 'comment', text, author }, now()))
export const readTask = async (phone: MadeUpPhone, id: string) =>
  AppTaskDetailSchema.parse(await phone.good('GET', `/tasks/${id}`))
export const cardOf = async (phone: MadeUpPhone, id: string): Promise<AppStartCard> =>
  (await readTask(phone, id)).starting!
