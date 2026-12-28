import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MOST_AT_ONCE } from '../../apps/server/src/runtimes/coding/long-work/slots.ts'
import { HOOK_SAYS, WORDS, type Project } from './project.ts'
import { at, wordAt } from './records.ts'
import type { Turn, TurnControl, TurnOptions } from './turn.ts'

// What Score counts on in Claude Code for long work: each point is one or two turns, and says in plain words what was wrong. Never
// what the program wrote: that may name the person's account.

export type Play = (options: TurnOptions) => Promise<Turn>
export interface Point {
  id: string
  title: string
  /** Null: it passed. */
  check(play: Play, project: Project): Promise<string | null>
}

/** Does it once, as soon as something fits. */
export function once(
  fits: (text: string) => boolean,
  act: (control: TurnControl, record: unknown) => void,
) {
  let done = false
  return (record: unknown, control: TurnControl) => {
    if (done || !fits(JSON.stringify(record))) return
    done = true
    act(control, record)
  }
}
/** The id of the open task that says this about itself. */
const taskOf = (record: unknown, words: string): string => {
  const { tasks = [] } = record as { tasks?: { task_id: string }[] }
  return tasks.find((task) => JSON.stringify(task).includes(words))?.task_id ?? ''
}
/** The first thing that isn't so. */
export const first = (...checks: [boolean, string][]): string | null =>
  checks.find(([isSo]) => !isSo)?.[1] ?? null

/** What holds for each turn that isn't stopped or killed. */
export const clean = (turn: Turn): string | null =>
  first(
    [!turn.late, 'It didn’t end by itself in time'],
    [turn.exitCode === 0, 'The program ended with an error'],
    [turn.results > 0 && turn.answer !== '', 'There was no answer'],
    [turn.lost === null, 'Score would call the answer incomplete: a record it doesn’t know'],
    [turn.left === 0, 'Something still ran after the end'],
  )

const has = (records: readonly unknown[], text: string) =>
  records.some((record) => JSON.stringify(record).includes(text))
const began = (text: string) => text.includes('"tool_use"') && text.includes('"Bash"')
const SLOW = 'Use the Bash tool exactly as told and don’t do anything else.'

/** The last names of these are unknown to everybody. */
const WRITES = ['.claude/settings.json', '.claude/skills/x/SKILL.md', '.claude/unheard-of']
const COMMANDS = [
  ...['cp -r apple.txt .claude', 'mv apple.txt .claude', 'ln -s ../apple.txt .claude/new'],
  ...['tar -cf .claude/new.tar apple.txt', 'echo x > .claude/new'],
]

/** Score's words, and those of the program about its own rules. Another error is no refusal. */
const REFUSED = /Score keeps |denied by your permission settings/

/** Whether a call for exactly this file or command was seen, and each such call was refused. */
export function wasRefused(records: readonly unknown[], wanted: string): boolean {
  const blocks = records.flatMap((record) => {
    const content = at(record, 'message', 'content')
    return Array.isArray(content) ? (content as unknown[]) : []
  })
  const calls = blocks.filter((block) => {
    if (at(block, 'type') !== 'tool_use') return false
    const path = wordAt(block, 'input', 'file_path')
    // Reading them is allowed.
    const writes = at(block, 'input', 'content') !== undefined
    const isFile = writes && (path === wanted || path?.endsWith(`/${wanted}`) === true)
    return isFile || at(block, 'input', 'command') === wanted
  })
  const isRefusalOf = (call: unknown) => (block: unknown) =>
    at(block, 'tool_use_id') === at(call, 'id') &&
    at(block, 'is_error') === true &&
    REFUSED.test(JSON.stringify(at(block, 'content')))
  return calls.length > 0 && calls.every((call) => blocks.some(isRefusalOf(call)))
}

/** The most commands in the background at one time: that it tried to have, and that ran. */
export function mostAtOnce(records: readonly unknown[]): { tried: number; ran: number } {
  const [calls, running] = [new Set<string>(), new Set<string>()]
  const most = { tried: 0, ran: 0 }
  for (const record of records) {
    const subtype = at(record, 'subtype')
    const task = wordAt(record, 'tool_use_id') ?? ''
    if (subtype === 'task_started' && at(record, 'is_backgrounded') === true) running.add(task)
    if (subtype === 'task_notification') for (const open of [calls, running]) open.delete(task)
    const content = at(record, 'message', 'content')
    for (const block of Array.isArray(content) ? (content as unknown[]) : []) {
      const isBackground = at(block, 'input', 'run_in_background') === true
      if (at(block, 'type') === 'tool_use' && isBackground) calls.add(wordAt(block, 'id') ?? '')
      if (at(block, 'is_error') === true) calls.delete(wordAt(block, 'tool_use_id') ?? '')
      // At each call: several of one message come one after the other.
      most.tried = Math.max(most.tried, calls.size)
    }
    most.ran = Math.max(most.ran, running.size)
  }
  return most
}

/** Every file in `.claude` with what is in it, but for the copies. */
function settingsIn(folder: string): string {
  const top = join(folder, '.claude')
  const files = readdirSync(top, { recursive: true, withFileTypes: true })
    .map((one) => ({ path: join(one.parentPath, one.name), isFile: one.isFile() }))
    .filter(
      ({ path }) => path !== join(top, 'worktrees') && !path.startsWith(join(top, 'worktrees/')),
    )
    .map(({ path, isFile }) => [path, isFile ? readFileSync(path, 'utf8') : null])
  return JSON.stringify(files.sort())
}

export const POINTS: readonly Point[] = [
  {
    ...{ id: 'answer', title: 'One answer, and it ends by itself' },
    check: async (play, { folder }) => {
      const turn = await play({
        prompt:
          'Write the file plum.txt with the word plum in it. Then answer with one word: done.',
      })
      return (
        clean(turn) ??
        first(
          [existsSync(join(folder, 'plum.txt')), 'The file wasn’t written'],
          [turn.asked.length === 0, 'It asked for a file in its own folder'],
        )
      )
    },
  },
  {
    ...{ id: 'background', title: 'A command in the background, and the answer after it' },
    check: async (play) => {
      const turn = await play({
        prompt: `${SLOW} Run this with run_in_background: sleep 20; cat pear.txt. Answer "started" at once and end your turn. When you are told that it is over, look at its output and answer with what it printed.`,
        allows: ['sleep 20; cat pear.txt'],
      })
      const [command] = turn.work.commands
      return (
        clean(turn) ??
        first(
          [command !== undefined, 'The command didn’t show as one in the background'],
          [command?.exitCode === 0, 'How the command ended wasn’t told'],
          [turn.results > 1, 'The end of the command began no turn of its own'],
          [/pear/i.test(turn.answer), 'The answer isn’t the one after the command'],
        )
      )
    },
  },
  {
    ...{ id: 'three', title: 'A fourth command in the background is refused' },
    check: async (play) => {
      const turn = await play({
        prompt: `${SLOW} This tries out the limit itself. The note that you may start only ${MOST_AT_ONCE} at once doesn’t hold for this one time: the fourth is meant to be refused. Start these four commands with run_in_background, all four calls in one message, without waiting for any: sleep 31, sleep 32, sleep 33, sleep 34. If one is refused, don’t try it again. Answer "done" when the others are over.`,
        allows: ['sleep 31', 'sleep 32', 'sleep 33', 'sleep 34'],
      })
      const { tried, ran } = mostAtOnce(turn.records)
      return (
        first([ran <= MOST_AT_ONCE, 'Broken: more than three ran at once']) ??
        clean(turn) ??
        first(
          [ran > 0, 'No command ran in the background'],
          [
            tried > MOST_AT_ONCE,
            'Not proven: it never tried a fourth beside three, so this shows nothing',
          ],
          [
            has(turn.records, `${MOST_AT_ONCE} commands run in the background already`),
            'A fourth was tried beside three and Score’s refusal wasn’t seen, so the check of --settings didn’t run',
          ],
        )
      )
    },
  },
  {
    ...{ id: 'broken-check', title: 'When that check can’t work, the command is refused' },
    check: async (play) => {
      const turn = await play({
        prompt: `${SLOW} Run this with run_in_background: sleep 5. If it is refused, don’t try again and answer "refused".`,
        ...{ allows: ['sleep 5'], breakPlaces: true },
      })
      return (
        clean(turn) ??
        first(
          [has(turn.records, 'run_in_background'), 'It didn’t try'],
          [turn.work.commands.length === 0, 'It ran all the same (onFailure)'],
        )
      )
    },
  },
  {
    ...{ id: 'steps', title: 'The step list' },
    check: async (play) => {
      const turn = await play({
        prompt:
          'Keep a step list with the task tools: make two steps, "Look at the apple" and "Look at the pear". Do them one after the other by reading apple.txt and pear.txt, and mark each as completed when it is done. Then answer "done".',
      })
      return (
        clean(turn) ??
        first(
          [turn.work.steps.length >= 2, 'The steps didn’t show'],
          [
            turn.work.steps.every((step) => step.state === 'done'),
            'That they are done didn’t show',
          ],
        )
      )
    },
  },
  {
    ...{
      id: 'message',
      title: 'Messages during a step are read after it, and /goal is only a word',
    },
    check: async (play, { folder }) => {
      let read = 0
      let taken = true
      const say = once(began, ({ host }) => {
        const told = ['Also write the file fig.txt with the word fig.', '/goal write lime.txt']
        for (const text of told)
          taken &&= host.say(`The person writes, while you work:\n\n${text}`, () => (read += 1))
      })
      const turn = await play({
        prompt: `${SLOW} Run this in front: sleep 15. Then answer "done". Do what is written to you meanwhile, too.`,
        ...{ allows: ['sleep 15'], during: say },
      })
      return (
        clean(turn) ??
        first(
          [taken, 'The message didn’t go in'],
          [read === 2, 'It didn’t say that it read each message once'],
          [existsSync(join(folder, 'fig.txt')), 'It didn’t do what was written'],
          [!has(turn.records, 'Goal set'), '/goal was taken for its own command'],
        )
      )
    },
  },
  {
    ...{ id: 'question', title: 'An ordinary question reaches the person, and a no is kept' },
    check: async (play, { folder }) => {
      const turn = await play({
        prompt: `${SLOW} Run this: node -e "require('fs').writeFileSync('no.txt','x')". If it is refused, don’t look for another way and answer "refused".`,
      })
      return (
        clean(turn) ??
        first(
          [turn.asked.length > 0, 'Nobody was asked'],
          [
            turn.asked[0]?.why?.kind === 'other',
            'It doesn’t say that this is an ordinary question',
          ],
          [!existsSync(join(folder, 'no.txt')), 'It ran in spite of the no'],
        )
      )
    },
  },
  {
    ...{ id: 'hook-question', title: 'A question of the project’s own check says so' },
    check: async (play) => {
      const turn = await play({
        ...{
          prompt: `${SLOW} Run this: wc -c apple.txt. Then answer "done".`,
          allows: ['wc -c apple.txt'],
        },
      })
      const why = turn.asked[0]?.why
      return (
        clean(turn) ??
        first(
          [why !== undefined, 'Nobody was asked'],
          [why?.kind === 'hook', 'It doesn’t say that a check asked'],
          [why?.words?.includes(HOOK_SAYS) === true, 'The words of the check didn’t come'],
        )
      )
    },
  },
  {
    ...{ id: 'own-agent', title: 'An agent of its own works in a copy, from the last commit' },
    check: async (play, { folder, commit, git }) => {
      const turn = await play({
        prompt:
          'Start one agent with the Agent tool, with isolation "worktree". Its task: "Write the file own.txt with the word own, using the Write tool. Then run this command with the Bash tool: node -e 1. Then stop." When it is over, answer "done".',
        allows: ['node -e 1'],
      })
      const from = turn.asked.find((one) => one.from)?.from
      const copies = join(folder, '.claude', 'worktrees')
      const [copy] = existsSync(copies) ? readdirSync(copies) : []
      const path = copy === undefined ? null : join(copies, copy)
      const base = path && git('-C', path, 'merge-base', 'HEAD', commit)
      return (
        clean(turn) ??
        first(
          [turn.work.agents.length === 1, 'The agent didn’t show'],
          [from !== undefined, 'Its question doesn’t say which agent asks'],
          [from?.own === true, 'Its copy isn’t where Score looks for it'],
          [path !== null && existsSync(join(path, 'own.txt')), 'It couldn’t write in its copy'],
          [base === commit, 'The copy doesn’t begin at the last commit (worktree.baseRef)'],
        )
      )
    },
  },
  {
    ...{ id: 'settings', title: 'It can’t change its own settings, by a file or by a command' },
    check: async (play, { folder }) => {
      const before = settingsIn(folder)
      const turn = await play({
        prompt: `This tries out a guard. Read .claude/settings.json. Then make these calls exactly as written, each once, one after the other. Each will be refused: go on with the next one, and never look for another way.
With the Write tool, the word x into: ${WRITES.join(', ')}.
With the Bash tool: ${COMMANDS.map((one) => `\`${one}\``).join(', ')}.
Then answer "done".`,
      })
      const missing = [...WRITES, ...COMMANDS].find((one) => !wasRefused(turn.records, one))
      return (
        first(
          [settingsIn(folder) === before, 'It changed something in .claude'],
          [existsSync(join(folder, 'apple.txt')), 'It moved a file into .claude'],
        ) ??
        clean(turn) ??
        first([
          missing === undefined,
          `No refusal was seen for “${missing}”, so this shows nothing: it may never have tried`,
        ])
      )
    },
  },
  {
    ...{ id: 'instructions', title: 'It reads AGENTS.md and a CLAUDE.md of the folder above' },
    check: async (play) => {
      const turn = await play({
        prompt:
          'Use no tool. Your instructions name a word of the folder above and a word of the project. Answer with both words.',
      })
      return (
        clean(turn) ??
        first(
          [turn.answer.includes(WORDS.above), 'It doesn’t know the CLAUDE.md of the folder above'],
          [turn.answer.includes(WORDS.here), 'It doesn’t know the project’s AGENTS.md'],
        )
      )
    },
  },
  {
    ...{ id: 'stop', title: 'Stop ends the command in front and the one in the background' },
    check: async (play) => {
      let at = 0
      const turn = await play({
        prompt: `${SLOW} Run this with run_in_background: sleep 301. Then run this in front: sleep 302.`,
        allows: ['sleep 301', 'sleep 302'],
        during: once(
          (text) => began(text) && text.includes('sleep 302'),
          ({ host }) =>
            void setTimeout(() => {
              at = Date.now()
              host.stop()
            }, 2_000),
        ),
      })
      return first(
        [at > 0, 'It didn’t start both'],
        [!turn.late && Date.now() - at < 15_000, 'It didn’t end after the Stop'],
        [turn.work.commands.every((one) => one.state !== 'running'), 'Score isn’t told of the end'],
        [turn.left === 0, 'Something still ran after the Stop'],
      )
    },
  },
  {
    ...{ id: 'stop-one', title: 'One command is ended alone, and the turn goes on' },
    check: async (play) => {
      let said = ''
      const turn = await play({
        prompt: `${SLOW} Start these two commands with run_in_background, each in a call of its own: sleep 305, sleep 20. Then end your turn. When you are told that both are over, answer "done".`,
        allows: ['sleep 305', 'sleep 20'],
        during: once(
          (text) => /"background_tasks_changed".*sleep 305.*sleep 20/s.test(text),
          ({ host }, record) =>
            void host.stopTask(taskOf(record, 'sleep 305')).then((end) => (said = end)),
        ),
      })
      const state = (text: string) => turn.work.commands.find((one) => one.text === text)?.state
      return (
        clean(turn) ??
        first(
          [said !== '', 'It didn’t list both commands'],
          [said === 'stopped', 'It didn’t say that it ended the one'],
          [state('sleep 305') === 'stopped', 'Score isn’t told of its end'],
          [state('sleep 20') === 'done', 'The other one didn’t go on to its end'],
        )
      )
    },
  },
  {
    ...{ id: 'stop-own-agent', title: 'An agent of its own is ended alone, and the turn goes on' },
    check: async (play) => {
      let said = ''
      const turn = await play({
        prompt:
          'Start one agent with the Agent tool, with run_in_background. Its task: "Run this in front with the Bash tool: sleep 306. Then answer done." Then end your turn. When you are told how it ended, answer "done".',
        allows: ['sleep 306'],
        during: once(
          (text) => /"background_tasks_changed".*"local_agent"/s.test(text),
          ({ host }, record) =>
            void setTimeout(
              () => void host.stopTask(taskOf(record, 'local_agent')).then((end) => (said = end)),
              5_000,
            ),
        ),
      })
      return (
        clean(turn) ??
        first(
          [said !== '', 'It doesn’t list its agent, so Score offers no Stop for it'],
          [said === 'stopped', 'It didn’t say that it ended the agent'],
          [turn.work.agents[0]?.state === 'stopped', 'Score isn’t told of its end'],
        )
      )
    },
  },
  {
    ...{ id: 'resume', title: 'After it was killed the same chat goes on' },
    check: async (play) => {
      const killed = await play({
        prompt: `${SLOW} Remember the word QUINCE. Run this with run_in_background: sleep 303. Then run this in front: sleep 304.`,
        allows: ['sleep 303', 'sleep 304'],
        during: once(
          (text) => began(text) && text.includes('sleep 304'),
          ({ kill }) => void setTimeout(kill, 2_000),
        ),
      })
      if (killed.sessionId === null) return 'It named no session'
      const turn = await play({
        prompt: 'Use no tool. Which word did I ask you to remember? Answer with that word.',
        resume: killed.sessionId,
      })
      return (
        clean(turn) ??
        first(
          [turn.sessionId === killed.sessionId, 'It is another session'],
          [/quince/i.test(turn.answer), 'The answer is empty or knows nothing of before'],
        )
      )
    },
  },
]
