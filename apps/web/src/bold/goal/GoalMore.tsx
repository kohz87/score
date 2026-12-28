import {
  GOAL_LINES_MAX,
  GOAL_LINE_MAX,
  isPhone,
  type GoalLine,
  type GoalView,
} from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { newId } from '../../data/ids.ts'
import { GoalCommandsWindow } from '../long-work/GoalCommands.tsx'
import { useGoalCommands } from '../long-work/goal-commands-queries.ts'
import { listOf } from './goal-form-model.ts'
import { Fold, Tick } from './goal-parts.tsx'
import type { GoalForm } from './use-goal-form.ts'

const LIMIT = 'If a plan’s limit is used up'

/** What a goal can do without. While it runs, a phone changes only its end and what happens at a limit. */
export function GoalMore({ form, goal, only }: { form: GoalForm; goal: GoalView; only: boolean }) {
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const { orders } = form.filled
  const { offers } = goal
  if (only && !offers.limit) return null
  const count = orders.doneWhen.filter(({ words }) => words.trim()).length
  const lines = `${count} ${count === 1 ? 'line' : 'lines'}`
  const { look, packages } = orders.askFirst
  const change = (next: Partial<typeof orders>) =>
    form.write((filled) => ({ ...filled, orders: { ...filled.orders, ...next } }))
  const fold = (key: string) => ({
    open: open === key,
    onToggle: () => setOpen(open === key ? null : key),
  })
  return (
    <div className="goal-folds">
      <Fold
        label="More"
        summary={only ? LIMIT : count ? `Done when: ${lines}` : 'Done when, ask me first'}
        open={more}
        onToggle={() => setMore(!more)}
      >
        {!only && (
          <>
            <Fold label="Done when" summary={count ? lines : 'Not written down'} {...fold('done')}>
              <DoneWhen form={form} goal={goal} />
            </Fold>
            <Fold
              label="Ask me first about"
              summary={
                look && packages
                  ? 'Changes to the look, new packages'
                  : look
                    ? 'Changes to the look'
                    : packages
                      ? 'New packages'
                      : 'Nothing extra'
              }
              {...fold('ask')}
            >
              <div className="goal-ticks">
                <Tick on={look} onChange={(on) => change({ askFirst: { look: on, packages } })}>
                  Changes to the look
                </Tick>
                <Tick on={packages} onChange={(on) => change({ askFirst: { look, packages: on } })}>
                  New packages
                </Tick>
              </div>
            </Fold>
            <Fold label="Own sub-agents" summary="As set on the agent’s page" {...fold('own')}>
              <p className="goal-quiet">
                An agent can split its part among sub-agents of its own. They have no more access
                than it has.
              </p>
            </Fold>
          </>
        )}
        {offers.limit && (
          <Fold
            label={LIMIT}
            summary={orders.goOnAfterReset ? 'Go on once it resets' : 'Keep the work and wait for me'} // prettier-ignore
            {...fold('limit')}
          >
            <Tick on={orders.goOnAfterReset} onChange={(on) => change({ goOnAfterReset: on })}>
              Go on once it resets
            </Tick>
          </Fold>
        )}
      </Fold>
    </div>
  )
}

function DoneWhen({ form, goal }: { form: GoalForm; goal: GoalView }) {
  const { orders } = form.filled
  const { commandsIn } = goal.offers
  // Read when the window opened: then it is newer than the card.
  const listed = useGoalCommands(orders.starts, false).read.data
  const commands =
    listed && commandsIn !== null
      ? listed.commands
          .filter(({ folder, runs }) => folder === commandsIn && runs === 'check')
          .map(({ command }) => command)
      : goal.offers.commands
  const [choosing, setChoosing] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // Where the keyboard goes after a line came or went.
  const [focus, setFocus] = useState<string | null>(null)
  useEffect(() => {
    if (focus === null) return
    root.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(focus)}"]`)?.focus()
  }, [focus])
  const alone = listOf(orders, goal.offers).length === 1
  const free = commands.filter(
    (command) => !orders.doneWhen.some(({ kind, words }) => kind === 'command' && words === command), // prettier-ignore
  )
  const change = (next: (lines: GoalLine[]) => GoalLine[]) =>
    form.write((filled) => ({
      ...filled,
      orders: { ...filled.orders, doneWhen: next(filled.orders.doneWhen) },
    }))
  const say = (id: string, words: string) =>
    change((lines) => lines.map((line) => (line.id === id ? { ...line, words } : line)))
  const add = (kind: GoalLine['kind'], words: string) => {
    const id = newId()
    change((lines) => [...lines, { id, kind, words }])
    setFocus(id)
  }
  const full = orders.doneWhen.length >= GOAL_LINES_MAX
  return (
    <div ref={root}>
      <ul className="goal-lines">
        {orders.doneWhen.map((line) => (
          <li key={line.id}>
            {line.kind === 'command' ? (
              <select
                className="goal-field goal-mono"
                data-line={line.id}
                aria-label="A command"
                value={line.words}
                onChange={(event) => say(line.id, event.target.value)}
              >
                {[...new Set([line.words, ...free])].map((command) => (
                  <option key={command}>{command}</option>
                ))}
              </select>
            ) : (
              <textarea
                className="goal-field"
                rows={1}
                data-line={line.id}
                maxLength={GOAL_LINE_MAX}
                aria-label="Something to be seen"
                placeholder="What has to be seen"
                value={line.words}
                onChange={(event) => say(line.id, event.target.value.replace(/\n/g, ' '))}
              />
            )}
            <span className="goal-quiet">
              {line.kind === 'command'
                ? 'Score runs it'
                : alone
                  ? 'It says so itself'
                  : 'Another agent looks'}
            </span>
            <button
              type="button"
              className="goal-x"
              aria-label="Remove this line"
              onClick={() => {
                change((lines) => lines.filter(({ id }) => id !== line.id))
                setFocus('add')
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="goal-adds">
        {free[0] !== undefined && !full && (
          <button type="button" className="goal-link" onClick={() => add('command', free[0]!)}>
            Pick a command
          </button>
        )}
        {commandsIn !== null && !full && (
          <button
            type="button"
            className="goal-link"
            aria-haspopup="dialog"
            onClick={() => setChoosing(true)}
          >
            {free[0] === undefined ? 'Add a command' : 'Add another command'}
          </button>
        )}
        <button
          type="button"
          className="goal-link"
          data-line="add"
          disabled={full}
          onClick={() => add('see', '')}
        >
          Add something to see
        </button>
      </div>
      {choosing && commandsIn !== null && (
        <GoalCommandsWindow
          agentId={orders.starts}
          folder={commandsIn}
          phone={isPhone(navigator.userAgent)}
          onAdded={(command) => {
            if (!orders.doneWhen.some(({ kind, words }) => kind === 'command' && words === command))
              add('command', command)
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </div>
  )
}
