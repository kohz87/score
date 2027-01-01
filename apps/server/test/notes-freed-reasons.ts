import type { DatabaseSync } from 'node:sqlite'
import { at, END, HERE, MARK, SECOND, type Chats } from './notes-freed-helpers.ts'

// What may stand beside such a chat, and what may be another reason for its mark.

/** Other work that has nothing to do with the chat. */
export const BESIDE: Record<string, (chats: Chats) => void> = {
  'mail elsewhere': ({ room, turn, step, mark }) => {
    room('mail')
    step(turn('mail', 1, 5, 700, { folder: '/p/mail' }), 'mcp__gmail__get_thread', at(6))
    mark('mail', 'strangers', at(6))
  },
  'mail here, over before the mark': ({ room, turn, mark }) => {
    room('old')
    turn('old', 1, -60, -30, { folder: HERE })
    mark('old', 'strangers', at(-50))
  },
  'a clean chat here': ({ room, turn }) => {
    room('clean')
    turn('clean', 1, 10, 700, { folder: HERE })
  },
  'an agent of Score with mail in a folder of its own': ({ add, room, turn, step, mark }) => {
    add('model_providers', provider)
    add('agent_profiles', { ...profile, workspace: '/p/own', updated_at: at(-100) })
    room('home')
    step(turn('home', 1, 5, 700, { runtime: 'score', run: { profile: 's' } }), 'terminal', at(6))
    mark('home', 'strangers', at(6))
  },
  'the same agent with mail elsewhere, while this chat had no turn': ({
    room,
    turn,
    step,
    mark,
  }) => {
    room('between')
    step(turn('between', 1, 90, 110, { folder: '/p/mail' }), 'mcp__score__tasks_list', at(100))
    mark('between', 'strangers', at(100))
  },
  'suggestions that were sent to another chat, or that hold nothing from outside': ({ add }) => {
    add('home_suggestions', { ...suggestion, id: 'elsewhere', action: answerIn('r-mail') })
    add('home_suggestions', { ...suggestion, id: 'inside', outside: 0, action: answerIn('r-work') })
    add('home_suggestions', {
      ...suggestion,
      id: 'no',
      state: 'not_now',
      action: answerIn('r-work'),
    })
  },
  'an orchestration that was cleared away before': ({ add }) =>
    add('orc_history', { orchestration_id: 'old', kind: 'pruned', detail: '{}', at: at(-10) }),
  'a second chat with the same mistake': ({ wrong }) => wrong('twin'),
}
const answerIn = (roomId: string) =>
  JSON.stringify({ do: 'answer', roomId, roomName: 'x', text: 'x' })
const suggestion = {
  agent_id: 's',
  at: at(0),
  title: 'x',
  why: 'x',
  source: '{}',
  source_key: 'x',
  pieces: '{}',
  outside: 1,
  state: 'done',
  ended_at: at(1),
}
const provider = {
  id: 'p',
  label: 'p',
  kind: 'openai',
  base_url: 'https://example.com',
  origin: 'https://example.com',
  pricing: 'none',
  created_at: at(0),
  updated_at: at(0),
}
const profile = {
  id: 's',
  name: 's',
  engine: 'score',
  provider_id: 'p',
  model: 'm',
  created_at: at(-100),
}

/** Each of these may have brought words of strangers at that minute. Answers with when the chat was marked by it. */
type Reason = (chats: Chats, minute: number, sqlite: DatabaseSync) => void
const here = (minute: number) => (minute < SECOND ? 'work-1' : 'work-2')
const byTool =
  (tool: string): Reason =>
  ({ step, mark }, minute) => {
    step(here(minute), tool, at(minute))
    mark('work', 'strangers', at(minute, 1))
  }
const inMessage =
  (parts: string): Reason =>
  ({ message, mark }, minute) => {
    message('work', 'm2', parts, { created_at: at(minute) })
    mark('work', 'strangers', at(minute, 1))
  }
/** Another chat worked where this one did; it read its files when its next turn began, or while both worked. */
const beside =
  (folder: string): Reason =>
  ({ room, turn, mark }, minute) => {
    room('other')
    turn('other', 1, minute - 1, minute + 1, { folder })
    mark('other', 'strangers', at(minute - 1))
    if (minute < MARK) mark('work', 'strangers', at(minute))
  }
const task = {
  id: 'st_1',
  n: 1,
  title: 'x',
  status: 'todo',
  created_by: 'a',
  origin: 'agent',
  created_at: at(0),
  updated_at: at(0),
}
export const REASONS: Record<string, Reason> = {
  'a connector': byTool('mcp__gmail__get_thread'),
  'the answer of a server': byTool('McpTaskCheck'),
  'a tool of Score': byTool('mcp__score__knowledge_read'),
  'a tool nobody knows': byTool('SomethingNew'),
  'a message of others': inMessage('[{"kind":"text","text":"x","strangers":true}]'),
  'a shared message': inMessage('[{"kind":"shared"}]'),
  'another job’s summary': inMessage('[{"kind":"ref"}]'),
  'from Telegram': inMessage('[{"kind":"text","text":"","via":"telegram"}]'),
  'a result that came back to the room': inMessage(
    '[{"kind":"notice","code":"work_back","text":"x"}]',
  ),
  'Telegram, by its own list': ({ add, mark }, minute) => {
    add('telegram_asked', {
      message_id: 'm-work',
      telegram_id: 1,
      room_id: 'r-work',
      job_id: 'work',
      at: at(minute),
    })
    mark('work', 'strangers', at(minute))
  },
  'Telegram, when no job was named': ({ add, mark }, minute) => {
    add('telegram_asked', {
      message_id: 'gone',
      telegram_id: 1,
      room_id: 'r-work',
      job_id: null,
      at: at(minute),
    })
    mark('work', 'strangers', at(minute))
  },
  'a suggestion from mail that was sent here': ({ add, mark }, minute) => {
    add('home_suggestions', {
      ...suggestion,
      id: 'mail',
      action: answerIn('r-work'),
      ended_at: at(minute),
    })
    mark('work', 'strangers', at(minute))
  },
  'a step of an orchestration': ({ mark }, minute, sqlite) => {
    sqlite
      .prepare("UPDATE message_runs SET orchestration_attempt_id = 'x' WHERE run_id = ?")
      .run(here(minute))
    mark('work', 'strangers', at(minute))
  },
  'an orchestration that was cleared away since': ({ add, mark }, minute) => {
    add('orc_history', { orchestration_id: 'x', kind: 'pruned', detail: '{}', at: at(minute) })
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'the result of a task that came while it worked': ({ add, mark }, minute) => {
    const input = 'This is what came of the work you gave out. x'
    add('turn_messages', { turn_id: `t-${here(minute)}`, message_id: 'm-work', input })
    mark('work', 'strangers', at(minute))
  },
  'what a repeating job had found long before it was posted': ({ message, mark }, minute) => {
    const by = { author_kind: 'agent', author_agent_id: 'b', created_at: at(-500) }
    message('work', 'routine:x', '[{"kind":"text","text":"x"}]', by)
    mark('work', 'strangers', at(minute))
  },
  'a call of its agent from another chat': ({ room, turn, step, mark }, minute) => {
    room('other')
    step(
      turn('other', 1, minute - 1, minute + 1, { folder: '/p/mail' }),
      'mcp__score__tasks_list',
      at(minute),
    )
    mark('other', 'strangers', at(minute))
    mark('work', 'strangers', at(minute, 1))
  },
  'an agent that wrote from elsewhere': ({ message, mark }, minute) => {
    message('work', 'post', '[{"kind":"text","text":"x"}]', {
      author_kind: 'agent',
      author_agent_id: 'b',
      created_at: at(minute),
    })
    mark('work', 'strangers', at(minute, 1))
  },
  'a pinned message': ({ add, mark }, minute) => {
    add('room_pins', { room_id: 'r-work', message_id: 'm-work', pinned_at: at(minute) })
    mark('work', 'strangers', at(minute))
  },
  'a message that was pinned then': ({ mark }, minute, sqlite) => {
    sqlite
      .prepare('UPDATE message_runs SET admission_input = ? WHERE run_id = ?')
      .run('Decisions pinned in this room:\n- x', here(minute))
    mark('work', 'strangers', at(minute))
  },
  'the result of a task': ({ mark }, minute, sqlite) => {
    sqlite
      .prepare('UPDATE message_runs SET input = ? WHERE run_id = ?')
      .run('This is what came of the work you gave out. x', here(minute))
    mark('work', 'strangers', at(minute))
  },
  'a trigger': ({ mark }, minute, sqlite) => {
    sqlite.exec("UPDATE jobs SET source = '{}' WHERE id = 'work'")
    mark('work', 'strangers', at(minute))
  },
  'a session of Score’s own engine': ({ add, mark }, minute) => {
    add('score_sessions', {
      agent_id: 's',
      session_id: 'x',
      room_id: 'r-work',
      job_id: 'work',
      created_at: at(minute),
    })
    mark('work', 'strangers', at(minute))
  },
  'the work of a task': ({ add, mark }, minute) => {
    add('score_tasks', { ...task, job_id: 'work' })
    mark('work', 'strangers', at(minute))
  },
  'work that it gave out': ({ add, mark }, minute) => {
    add('score_tasks', task)
    add('passed_tasks', {
      task_id: task.id,
      agent_id: 'a',
      room_id: 'r-work',
      job_id: 'work',
      chain_id: 'm-work',
      message_id: 'm-work',
    })
    mark('work', 'strangers', at(minute))
  },
  'another engine': ({ turn, mark }, minute) => {
    turn('work', 3, minute, minute + 1, { runtime: 'hermes' })
    mark('work', 'strangers', at(minute))
  },
  'a marked memory': ({ add, mark }, minute) => {
    add('outside_words', { kind: 'note', id: 'Memory/a/x.md', source: 'strangers', at: at(minute) })
    mark('work', 'strangers', at(minute))
  },
  'another chat in its folder': beside(HERE),
  'another chat in its folder, which only its turns name': (chats, minute, sqlite) => {
    sqlite.exec(
      "UPDATE program_folders SET folder = '/p/else' WHERE job_id = 'work'; DELETE FROM outside_files",
    )
    beside(HERE)(chats, minute, sqlite)
    chats.file('work.ts', at(SECOND, 500))
  },
  'another chat below its folder': beside(`${HERE}/src`),
  'another chat above its folder': beside('/p'),
  'a chat in its folder that was deleted': ({ run, mark }, minute) => {
    run('gone', 'codex', minute - 1, minute + 1)
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'an agent of Score that works there': ({ add, room, turn, step, mark }, minute) => {
    add('model_providers', provider)
    add('agent_profiles', { ...profile, workspace: HERE, updated_at: at(-100) })
    room('other')
    step(
      turn('other', 1, minute - 1, minute + 1, { runtime: 'score', run: { profile: 's' } }),
      'write_file',
      at(minute),
    )
    mark('other', 'strangers', at(minute - 1))
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'an agent of Score that worked there in a chat that was deleted': (
    { add, run, step, mark },
    minute,
  ) => {
    add('model_providers', provider)
    add('agent_profiles', { ...profile, workspace: HERE, updated_at: at(-100) })
    run('gone', 'score', minute - 1, minute + 1, { profile: 's' })
    step('gone', 'write_file', at(minute))
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'an agent of Score whose folder was changed since': ({ add, room, turn, step, mark }, minute) => {
    add('model_providers', provider)
    add('agent_profiles', { ...profile, workspace: '/p/own', updated_at: at(END) })
    room('other')
    step(
      turn('other', 1, minute - 1, minute + 1, { runtime: 'score', run: { profile: 's' } }),
      'terminal',
      at(minute),
    )
    mark('other', 'strangers', at(minute - 1))
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'an agent of Score whose folder was changed while it worked': (
    { add, room, turn, step, mark },
    minute,
  ) => {
    add('model_providers', provider)
    add('agent_profiles', { ...profile, workspace: '/p/own', updated_at: at(-5) })
    room('other')
    step(
      turn('other', 1, -10, minute + 1, { runtime: 'score', run: { profile: 's' } }),
      'terminal',
      at(-8),
    )
    mark('other', 'strangers', at(-9))
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'a marked file that nobody here wrote': ({ file, mark }, minute) => {
    file('mail.txt', at(minute === SECOND + 5 ? END + 5 : -5))
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'a file that a tool of Score wrote': ({ file, mark }, minute) => {
    file('mail.txt', at(minute), { how: 'written' })
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
  'work with mail that may write there now': ({ add, mark }, minute) => {
    add('outside_windows', {
      folder: HERE,
      path: '',
      job_id: 'x',
      source: 'strangers',
      at: at(minute),
    })
    if (minute < MARK) mark('work', 'strangers', at(minute))
  },
}
