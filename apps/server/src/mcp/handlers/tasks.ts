import { z } from 'zod'
import { assertAgentAdmits } from '../../domain/agent-lifecycle.ts'
import { projectedTasks, taskSummary } from '../../domain/tasks.ts'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import { checkText, MAX_LIST } from './limits.ts'
import type { OwnTool } from './types.ts'

const COMMENT_BYTES = 1500
const VIA = '[via MCP]'

const list: OwnTool<{ limit?: number | undefined }> = {
  name: 'tasks.list',
  writes: false,
  description: 'List the Score tasks assigned to you or waiting for your review.',
  input: { limit: z.int().min(1).max(MAX_LIST).optional() },
  run: ({ agentId }, { limit }, { db, clock = Date.now }) =>
    db.read((sqlite) => ({
      tasks: projectedTasks(sqlite, clock())
        .filter((task) => task.assignee === agentId || task.reviewer === agentId)
        .map(taskSummary)
        .slice(0, limit ?? 20),
    })),
}

const comment: OwnTool<{ taskId: string; text: string }> = {
  name: 'tasks.comment',
  writes: true,
  description:
    'Add a comment to a Score task assigned to you or waiting for your review. The comment is tagged "via MCP".',
  input: {
    taskId: z.string().min(1).max(256),
    text: z.string().min(1).max(1500),
  },
  async run({ agentId }, { taskId, text: body }, { db, access, port, clock = Date.now }) {
    checkText(body, COMMENT_BYTES)
    const mine = db.read((sqlite) => {
      assertAgentAdmits(sqlite, agentId)
      return projectedTasks(sqlite, clock()).some(
        (task) => task.id === taskId && (task.assignee === agentId || task.reviewer === agentId),
      )
    })
    if (!mine) throw new HttpError(404, 'not_found', 'Couldn’t find that task.')
    const release = access.reservePost(agentId, 'tasks.comment')
    try {
      // Hermes records the comment's author as Score, so the tag names the agent.
      await port.taskAction({
        taskId,
        action: 'comment',
        text: `${VIA} ${redact(body)}`,
        author: agentId,
      })
    } catch (error) {
      release()
      throw error
    }
    return { ok: true }
  },
}

export const TASK_TOOLS: readonly OwnTool[] = [list, comment]
