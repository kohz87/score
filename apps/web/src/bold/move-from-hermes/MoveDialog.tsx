import {
  ModelChoiceSchema,
  type CopyBlocker,
  type HermesCopyPreview,
  type HermesCopyTarget,
  type ModelChoice,
} from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { newId } from '../../data/ids.ts'
import { SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import {
  anyChange,
  carriedOver,
  changesBetween,
  fittingTarget,
  keyOf,
  NO_CHANGES,
  NO_CHOICES,
  PART_NAME,
  picksModel,
  requestOf,
  TARGET_NAME,
  tooMany,
  type Changes,
  type Choices,
} from './move-model.ts'
import {
  blockersNow,
  copyChanged,
  copyPreviewQuery,
  moveAgent,
  moveStateQuery,
  useMoveState,
} from './move-queries.ts'
import { MoveFirst } from './MoveFirst.tsx'
import { MoveFrame } from './MoveFrame.tsx'
import { MoveDone, MoveLast } from './MoveLast.tsx'
import { MoveParts } from './MoveParts.tsx'
import { MoveWhere } from './MoveWhere.tsx'

const GONE = 'This agent can’t be moved on this Score.'
const STEPS = [
  { title: 'Where to', line: 'Choose what runs it from now on.' },
  { title: 'What comes along', line: 'Look at what stays behind, and untick what you don’t want.' },
  { title: 'First, in Hermes', line: 'So that nothing runs in both places.' },
  { title: 'Move', line: 'Read it once more. Then it is one step.' },
] as const
const NO_MODEL: ModelChoice = { providerId: '', model: '' }

/** "Move to Score": where to, what comes along, what to do in Hermes, and the move. */
export function MoveDialog({
  agentId,
  name,
  onClose,
}: {
  agentId: string
  name: string
  onClose: () => void
}) {
  const client = useQueryClient()
  const state = useMoveState(agentId)
  // Sent from this dialog: its steps stay, for a refusal goes back to them with every tick.
  const [mine, setMine] = useState(false)
  if (state === null || (state === 'moving' && mine))
    return <MoveSteps agentId={agentId} name={name} onClose={onClose} onSending={setMine} />
  if (state === 'moving')
    return (
      <MoveFrame
        title={`Moving ${name}`}
        onClose={onClose}
        foot={
          <button type="button" className="btn" autoFocus onClick={onClose}>
            Close
          </button>
        }
      >
        <p role="status">{name} is being moved. You can close this: the move goes on.</p>
      </MoveFrame>
    )
  const close = () => {
    client.setQueryData(moveStateQuery(agentId).queryKey, null)
    onClose()
  }
  return (
    <MoveFrame
      key="done"
      title={`${name} now runs on ${TARGET_NAME[state.to]}`}
      onClose={close}
      foot={
        <button type="button" className="btn primary" autoFocus onClick={close}>
          Done
        </button>
      }
    >
      <MoveDone name={name} moved={state} />
    </MoveFrame>
  )
}

function MoveSteps({
  agentId,
  name,
  onClose,
  onSending,
}: {
  agentId: string
  name: string
  onClose: () => void
  onSending: (sending: boolean) => void
}) {
  const client = useQueryClient()
  const [opened] = useState(newId)
  const [step, setStep] = useState(0)
  const [chosen, setChosen] = useState<HermesCopyTarget | null>(null)
  // What is on the screen for each target. Its digest goes with the move, never that of an answer nobody saw.
  const [shown, setShown] = useState<Partial<Record<HermesCopyTarget, HermesCopyPreview>>>({})
  const [changes, setChanges] = useState<Changes>(NO_CHANGES)
  const [choices, setChoices] = useState<Choices>(NO_CHOICES)
  const [picked, setPicked] = useState<ModelChoice | null>(null)
  /** From a refusal: newer than the preview, until the next reading. */
  const [blocked, setBlocked] = useState<CopyBlocker[] | null>(null)
  const form = useSecretForm(GONE)

  const any = shown.score ?? shown.codex ?? null
  const to = chosen ?? (any ? fittingTarget(any) : 'score')
  const query = useQuery(copyPreviewQuery(agentId, to, opened))
  const before = shown[to]
  if (query.data && query.data !== before) {
    setShown({ ...shown, [to]: query.data })
    if (before) {
      const found = changesBetween(before, query.data)
      setChanges(found)
      setChoices(carriedOver(choices, query.data, found))
      // What stays or changes is seen before it can be agreed to.
      if (anyChange(found) && step > 1) setStep(1)
    }
  }
  const read = before ?? null
  const preview = read && blocked ? { ...read, blockers: blocked } : read
  const look = () => {
    setBlocked(null)
    void query.refetch()
  }

  const heading = useRef<HTMLHeadingElement>(null)
  const last = useRef(step)
  useEffect(() => {
    if (last.current !== step) heading.current?.focus()
    last.current = step
  }, [step])

  const model = picked ?? preview?.model.suggested ?? NO_MODEL
  const choice = ModelChoiceSchema.safeParse({ ...model, model: model.model.trim() })
  const reading = query.isFetching
  const over = preview && tooMany(preview, choices)
  const waits = !preview || reading || query.isError || form.busy
  const ready =
    !waits &&
    (step === 0
      ? !picksModel(to) || choice.success
      : step === 1
        ? !over
        : step === 2
          ? preview.blockers.length === 0
          : picksModel(to) || form.password !== '')

  function go(next: number) {
    form.setProblem(null)
    // The marks were for this look at the parts.
    if (step === 1 && next === 2) setChanges(NO_CHANGES)
    setStep(next)
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    if (step < STEPS.length - 1) return go(step + 1)
    onSending(true)
    void form.send(
      () =>
        moveAgent(
          client,
          agentId,
          requestOf(preview, choices, choice.data ?? null, form.password),
          preview.first,
        ),
      () => {},
      (error) => {
        onSending(false)
        const now = blockersNow(error)
        if (now) {
          setBlocked(now)
          setStep(2)
          return { text: 'Something came in the way. It wasn’t moved.' }
        }
        if (copyChanged(error)) {
          setStep(1)
          look()
        }
        return null
      },
    )
  }

  const { title, line } = STEPS[step]!
  return (
    <form autoComplete="off" onSubmit={submit}>
      <MoveFrame
        title={`Move ${name} to ${TARGET_NAME[to]}`}
        onClose={onClose}
        foot={
          <>
            <button type="button" className="btn ghost bold-move-cancel" onClick={onClose}>
              {form.busy ? 'Close' : 'Cancel'}
            </button>
            {step > 0 && (
              <button
                type="button"
                className="btn"
                disabled={form.busy}
                onClick={() => go(step - 1)}
              >
                Back
              </button>
            )}
            <button type="submit" className="btn primary" disabled={!ready}>
              {step < STEPS.length - 1
                ? 'Next'
                : form.busy
                  ? 'Moving…'
                  : `Move ${name} to ${TARGET_NAME[to]}`}
            </button>
          </>
        }
      >
        <div className="bold-move-step">
          <span className="small muted">
            Step {step + 1} of {STEPS.length}
          </span>
          <h3 ref={heading} tabIndex={-1}>
            {title}
          </h3>
          <p className="muted">{line}</p>
        </div>
        <SettingRefusal problem={form.problem} />
        {reading && (
          <p role="status">
            Reading its texts, notes, skills, jobs and tasks in Hermes. This can take ten seconds.
          </p>
        )}
        {query.isError && !reading && (
          <div className="bold-move-block">
            <LoadProblem error={query.error} what="what would be copied" gone={GONE} />
            <button type="button" className="btn" onClick={look}>
              Try again
            </button>
          </div>
        )}
        {step === 0 && (
          <MoveWhere
            to={to}
            preview={any}
            model={model}
            onTarget={(target) => {
              setChosen(target)
              setBlocked(null)
              setChanges(NO_CHANGES)
            }}
            onModel={setPicked}
          />
        )}
        {step === 1 && preview && (
          <>
            {over && (
              <p role="alert">Untick some {PART_NAME[over].toLowerCase()}: 1,000 is the most.</p>
            )}
            <MoveParts
              preview={preview}
              choices={choices}
              changes={changes}
              onTick={(part, id, on) =>
                setChoices({ ...choices, ticks: new Map(choices.ticks).set(keyOf(part, id), on) })
              }
              onKeep={(part, keep) =>
                setChoices({
                  ...choices,
                  keep: [...choices.keep.filter((one) => one !== part), ...(keep ? [part] : [])],
                })
              }
            />
          </>
        )}
        {step === 2 && preview && <MoveFirst preview={preview} reading={reading} onLook={look} />}
        {step === 3 && preview && (
          <MoveLast name={name} preview={preview} choices={choices} model={model} form={form} />
        )}
      </MoveFrame>
    </form>
  )
}
