import type { BackToHermes as BackToHermesFacts, EngineChanged } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { ApiError } from '../../data/api.ts'
import { enginePreviewQuery } from '../agent-page/engine-change-queries.ts'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { HermesCommands } from './HermesCommands.tsx'
import { listed, PART_NAME } from './move-model.ts'
import { blockersNow, returnToHermes, useReadAgain } from './move-queries.ts'
import { BlockerList } from './MoveFirst.tsx'
import { focusBack, MoveFrame } from './MoveFrame.tsx'
import './move.css'

const GONE = 'This agent can’t go back to Hermes any more.'

/** On the page of an agent that was moved: the way back, for as long as the server has one. */
export function BackToHermes({
  agentId,
  name,
  asks,
}: {
  agentId: string
  name: string
  /** Not for an agent that is on Hermes. */
  asks: boolean
}) {
  const read = enginePreviewQuery(agentId, 'hermes')
  // Only the server knows whether a move is still open. "No" is an answer, and is asked once per page.
  const offered = useQuery({
    queryKey: ['hermes-back', agentId],
    queryFn: async (context) => {
      try {
        await read.queryFn(context)
        return true
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) return false
        throw error
      }
    },
    enabled: asks,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const [open, setOpen] = useState(false)
  if (!open && asks && offered.isError)
    return (
      <p role="alert" className="small">
        Couldn’t check whether this agent can go back to Hermes.{' '}
        <button type="button" className="link" onClick={() => void offered.refetch()}>
          Try again
        </button>
      </p>
    )
  if (!open && !(asks && offered.data)) return null
  return (
    <section className="bold-move-back" aria-labelledby="agent-back-title">
      <div>
        <h2 id="agent-back-title">Moved from Hermes</h2>
        <p className="muted">Hermes still has all of it. You can go back for now.</p>
      </div>
      <button type="button" id="agent-back-open" className="btn" onClick={() => setOpen(true)}>
        Back to Hermes
      </button>
      {open && (
        <BackDialog
          agentId={agentId}
          name={name}
          onClose={() => {
            setOpen(false)
            focusBack('agent-back-open', 'agent-title')
          }}
        />
      )}
    </section>
  )
}

function BackDialog({
  agentId,
  name,
  onClose,
}: {
  agentId: string
  name: string
  onClose: () => void
}) {
  const client = useQueryClient()
  const readAgain = useReadAgain(agentId)
  const preview = useQuery(enginePreviewQuery(agentId, 'hermes'))
  const form = useSecretForm(GONE)
  const { busy } = form
  const [refused, setRefused] = useState<ReturnType<typeof blockersNow>>(null)
  const [done, setDone] = useState<EngineChanged | null>(null)
  const blockers = refused ?? preview.data?.blockers ?? []
  const free = preview.isSuccess && !preview.isFetching && blockers.length === 0

  function back(event: FormEvent) {
    event.preventDefault()
    if (!free || busy || form.password === '') return
    void form.send(
      () => returnToHermes(client, agentId, form.password),
      (changed) => {
        setDone(changed)
        readAgain()
      },
      (error) => setRefused(blockersNow(error)),
    )
  }
  if (done)
    return (
      <MoveFrame
        key="done"
        title={`${name} runs on Hermes again`}
        onClose={onClose}
        foot={
          <button type="button" className="btn primary" autoFocus onClick={onClose}>
            Done
          </button>
        }
      >
        <BackDone back={done.back} />
      </MoveFrame>
    )
  const facts = preview.data?.back
  return (
    <form autoComplete="off" onSubmit={back}>
      <MoveFrame
        title={`Take ${name} back to Hermes`}
        onClose={busy ? undefined : onClose}
        foot={
          <>
            <button
              type="button"
              className="btn ghost bold-move-cancel"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={!free || busy || form.password === ''}
            >
              {busy ? 'Going back…' : 'Back to Hermes'}
            </button>
          </>
        }
      >
        <p>
          Its chats stay in Score. From the next message Hermes answers in them, with the texts,
          notes and skills it has.
        </p>
        <div className="bold-move-reset" data-protected="block">
          <h4>What Hermes doesn’t know</h4>
          <ul>
            <li>
              What was said and done here since the move{facts && `: ${turnsOf(facts.turns)}`}.
            </li>
            {facts && facts.texts.length > 0 && <li>{oldTexts(facts.texts)}</li>}
            <li>Texts, notes and skills you changed in Score. They stay stored here.</li>
          </ul>
          <h4>What is turned off in Score</h4>
          <ul>
            <li>
              Its repeating jobs that came along
              {facts &&
                (facts.jobsOff.length > 0
                  ? `. On now: ${facts.jobsOff.join(', ')}`
                  : '. None of them is on')}
              .
            </li>
            <li>The network, and everything you allowed.</li>
          </ul>
          {facts && facts.openTasks.length > 0 && <OpenTasks tasks={facts.openTasks} />}
        </div>
        <p>Score shows you afterwards how to turn its jobs and gateway in Hermes on again.</p>
        {preview.isFetching && <p role="status">Checking whether something is in the way…</p>}
        {preview.isError && !preview.isFetching && (
          <LoadProblem error={preview.error} what="what this would change" gone={GONE} />
        )}
        <SettingRefusal problem={form.problem} />
        {blockers.length > 0 && (
          <section className="bold-move-block">
            <h4>In the way</h4>
            <BlockerList blockers={blockers} agentId={agentId} />
            <button
              type="button"
              className="btn"
              disabled={preview.isFetching}
              onClick={() => {
                setRefused(null)
                form.setProblem(null)
                void preview.refetch()
              }}
            >
              Look again
            </button>
          </section>
        )}
        <p role="note">
          In Hermes an agent can run commands as your own account on this computer, so this needs
          your password.
        </p>
        <PasswordField {...form.field} />
      </MoveFrame>
    </form>
  )
}

const turnsOf = (turns: number) => (turns === 1 ? '1 turn' : `${turns} turns`)
const oldTexts = (texts: BackToHermesFacts['texts']) =>
  `Hermes still has the old ${listed(texts.map((part) => PART_NAME[part].toLowerCase()))}.`

/** Their originals show in Hermes again. */
function OpenTasks({ tasks }: { tasks: BackToHermesFacts['openTasks'] }) {
  return (
    <>
      <h4>Copied tasks that aren’t done</h4>
      <p>They stay in Score, and Hermes has them too. Do each in one place only.</p>
      <ul>
        {tasks.map(({ id, key, title, agentId }) => (
          <li key={id}>
            {key}, {title}: {agentId === null ? 'nobody’s yet' : `given to ${agentId}`}
          </li>
        ))}
      </ul>
    </>
  )
}

function BackDone({ back }: { back: EngineChanged['back'] }) {
  if (!back) return <p>Turn on its jobs and gateway in Hermes if they were on before.</p>
  const { turns, texts, jobsOff, openTasks, commands } = back
  return (
    <>
      <div className="bold-move-reset" data-protected="block">
        <ul>
          <li>
            {turns === 0
              ? 'It did nothing in Score since the move, so Hermes has missed nothing.'
              : `Hermes doesn’t know the last ${turns === 1 ? 'turn' : `${turns} turns`} it made in Score.`}
          </li>
          {texts.length > 0 && <li>{oldTexts(texts)}</li>}
          {jobsOff.length > 0 && <li>Turned off in Score: {jobsOff.join(', ')}.</li>}
        </ul>
        {openTasks.length > 0 && <OpenTasks tasks={openTasks} />}
      </div>
      {commands.length > 0 && (
        <section className="bold-move-block" aria-labelledby="back-commands">
          <h4 id="back-commands">Now, in Hermes</h4>
          <p>Copy these before you close this. Score doesn’t run them.</p>
          <HermesCommands commands={commands} />
        </section>
      )}
    </>
  )
}
