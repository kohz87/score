import type { Job } from '@score/contract'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { linesWords } from '../../../routes/chat/CodeAbout.tsx'
import type { ComposerFooterState } from '../../../routes/chat/composer-types.ts'
import { ContextMeter } from '../../../routes/chat/ContextMeter.tsx'
import { agentDisplayName } from '../../bold-agents.ts'
import { ChevronIcon } from '../../BoldIcons.tsx'
import { programOf } from '../../context/program-of.ts'
import { offersCompact } from '../../direct-only.ts'
import { EffortChoice, type RunEffort, type RunModel } from '../../efforts/EffortControl.tsx'
import { chatEffortOf, useRoomEfforts } from '../../efforts/effort-queries.ts'
import { chatModelOf, useRoomModels } from '../../models/model-queries.ts'
import { topicSessionId } from '../../room/ContextBar.tsx'
import { useAgentModel } from '../../room/agent-model-query.ts'
import { nameOf, written } from '../code-words.ts'
import type { AgentPartProps } from './AgentPart.tsx'
import { partsOf, type Part, type Parts } from './on-screen.ts'
import type { Offered } from './use-asked.ts'

type Props = AgentPartProps & {
  one: Offered
  roomId: string
  chat: Job | undefined
  busy: boolean
  runEffort: RunEffort
  runModel: RunModel
  state: ComposerFooterState
}

/** Fixed words that fit what is chosen. */
function tipsFor({ folder, path, lines }: Parts, mayWrite: boolean): string[] {
  if (lines)
    return [`Explain ${linesWords(lines)}`, mayWrite ? 'Make this simpler' : 'Is this right?']
  if (path !== null)
    return [mayWrite ? 'Add a test for this' : 'Is this right?', 'Explain this file']
  return folder === null ? [] : ['Explain this folder']
}

/** Around the box: what goes along, the model, what the agent may do here, and a few questions to begin with. */
export function AskBar(props: Props) {
  const {
    one,
    asked,
    shown,
    screen,
    roomId,
    chat,
    busy,
    state,
    onSave,
    unsaved,
    writes,
    onWrites,
  } = props
  const { agent, can } = one
  const { head, say } = state
  const choice = useSyncExternalStore(screen.subscribe, screen.get)
  const parts = partsOf(shown, choice)
  const name = agentDisplayName(agent)

  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!writes) return
    // In the next picture: a sheet that opens with it gives the keyboard to its first button.
    const frame = requestAnimationFrame(() => {
      box.current?.closest('.code-agent')?.querySelector('textarea')?.focus()
      onWrites()
    })
    return () => cancelAnimationFrame(frame)
  }, [onWrites, writes])

  // Said by the button under another agent's answer: once, and not again when this is drawn twice.
  const said = useRef<object | null>(null)
  const { passed, taken } = asked
  useEffect(() => {
    if (passed?.agentId !== agent.id || said.current === passed) return
    said.current = passed
    taken()
    say(passed.words)
  })

  return (
    <div className="code-ask-bar" ref={box}>
      {can === 'read' && (
        <p className="code-quiet">
          {name} can read this folder, not change it.{' '}
          <Link className="link" to={`/b/agents/${encodeURIComponent(agent.id)}`}>
            Change under Agents
          </Link>
        </p>
      )}
      {!busy && parts.folder !== null && (
        <div className="code-tips" role="group" aria-label="Ask at once">
          {tipsFor(parts, can === 'write').map((tip) => (
            <button key={tip} type="button" className="code-pill" onClick={() => say(tip)}>
              {tip}
            </button>
          ))}
        </div>
      )}
      {head &&
        createPortal(
          <>
            <Chips
              {...{ parts, shown }}
              onOff={(part) => screen.takeOff(shown, part)}
              onBack={screen.putBack}
            />
            {unsaved && parts.path !== null && (
              <p className="code-chips-note" role="status">
                The agent sees the saved file.{' '}
                {onSave && (
                  <button type="button" className="link" onClick={onSave}>
                    Save
                  </button>
                )}
              </p>
            )}
            <ModelChoice {...props} />
          </>,
          head,
        )}
      <div className="bold-context-bar">
        <ContextMeter
          variant="bar"
          roomId={roomId}
          agentId={agent.id}
          name={name}
          sessionId={topicSessionId(roomId, chat, agent.id)}
          finishedReplies={state.finishedReplies}
          canCompact={offersCompact(agent)}
          program={programOf(agent)}
          confirmSignal={
            state.compactSubject === null || state.compactSubject === agent.id
              ? state.compactSignal
              : undefined
          }
        />
      </div>
    </div>
  )
}

function Chips({
  parts: { folder, path, lines },
  shown,
  onOff,
  onBack,
}: {
  parts: Parts
  shown: Parameters<typeof partsOf>[0]
  onOff: (part: Part) => void
  onBack: () => void
}) {
  const chip = (part: Part, words: string, isName = true) => (
    <li className="code-chip" data-part={part} title={isName ? words : undefined}>
      <span className={isName ? 'code-chip-name' : undefined}>{words}</span>
      <button type="button" aria-label={`Don’t send ${words}`} onClick={() => onOff(part)}>
        ×
      </button>
    </li>
  )
  const gone = folder === null ? shown.name : path === null ? shown.path : null
  const back = gone && written(folder === null ? `${gone}/` : nameOf(gone))
  return (
    <ul className="code-chips" aria-label="Goes along with your message">
      {folder !== null && chip('folder', `${written(folder)}/`)}
      {path !== null && chip('file', written(nameOf(path)))}
      {lines && chip('lines', linesWords(lines), false)}
      {back && (
        <li>
          <button
            type="button"
            className="code-chip-back"
            aria-label={`Send ${back} again`}
            onClick={onBack}
          >
            + {back}
          </button>
        </li>
      )}
    </ul>
  )
}

function ModelChoice({ one: { agent }, roomId, runEffort, runModel }: Props) {
  const model = chatModelOf(useRoomModels(roomId).items, agent.id)
  const effort = chatEffortOf(useRoomEfforts(roomId).items, agent.id)
  const own = useAgentModel(agent.id)
  const words = [model?.label ?? own ?? 'Its own model', effort].filter(Boolean).join(' · ')
  return (
    <div className="code-agent-model">
      <EffortChoice
        {...{ agent, model, runModel, runEffort, current: effort }}
        className="code-agent-pick"
        label={`Model and effort of ${agentDisplayName(agent)} in this chat: ${words}. Change`}
        showWhenOwn
        onBoard
      >
        <span className="code-ell">{words}</span>
        <ChevronIcon />
      </EffortChoice>
    </div>
  )
}
