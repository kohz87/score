import type { AgentSummary } from '@score/contract'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { carriedForm } from '../task-start/repeat-link.ts'
import { ApiError } from '../../data/api.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { agentsQuery, roomsQuery } from '../../routes/chat/queries.ts'
import { agentDisplayName, onTeam } from '../bold-agents.ts'
import { Sheet } from '../BoldTasksSheet.tsx'
import { boldAddAgentLink } from '../bold-links.ts'
import { agentCan } from '../agent-page/engine-sections.ts'
import { RepeatingList } from './RepeatingList.tsx'
import { RepeatingPanel } from './RepeatingPanel.tsx'
import { WorkflowsHeader } from '../workflows/WorkflowsHeader.tsx'
import {
  RECIPES_FILTER,
  agentCounts,
  filterRows,
  jobRow,
  recipeRow,
  type Row,
  type RowFilter,
} from './repeating-rows.ts'
import { useRecipeSchedules, useRepeatingActions, useRepeatingJobs } from './repeating-queries.ts'
import './bold-repeating.css'

// Workflows › Scheduled (TR.2, decisions 183 and 190): one list of every schedule: the jobs Score keeps, the ones
// still in Hermes, and the workflows'. RT.U1-10: laid out as docs/design/v2/prototype `scheduled`.

const PHONE = '(max-width: 600px)'
const WIDE = '(min-width: 1280px)'

/** The server's sentence when it refuses, else that it didn't work. */
const refusal = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status === 409 && error.message ? error.message : fallback

/** `null` is the "New schedule" panel; a row is the job being edited. */
type Open = { job: NonNullable<Row['job']> | null } | null

export function BoldRepeatingPage() {
  const phone = useMediaQuery(PHONE)
  const wide = useMediaQuery(WIDE)
  const jobs = useRepeatingJobs()
  const schedules = useRecipeSchedules()
  const agentsState = useStreamQuery(agentsQuery)
  const roomsState = useStreamQuery(roomsQuery)
  const actions = useRepeatingActions()
  // The agent page's Assigned links: ?agent={id} filters to that agent, ?new=1&agent={id} opens the new-job panel with
  // that agent assigned.
  const [params] = useSearchParams()
  // "Repeat it…" of a task brings its words along.
  const { state } = useLocation()
  const [carried] = useState(() => carriedForm(state))
  const wanted = params.get('agent')
  const [filter, setFilter] = useState<RowFilter>(wanted)
  const [open, setOpen] = useState<Open>(null)
  const [wantsNew, setWantsNew] = useState(params.get('new') === '1')
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const agents = useMemo(() => (agentsState.data ?? []).filter(onTeam), [agentsState.data])
  const workers = useMemo(() => agents.filter((agent) => agentCan(agent, 'schedules')), [agents])
  const rooms = useMemo(() => roomsState.data?.rooms ?? [], [roomsState.data])
  const directs = useMemo(() => roomsState.data?.directs ?? [], [roomsState.data])
  const directIds = useMemo(() => new Set(directs.map((room) => room.id)), [directs])
  // Said by the list itself: the server left the jobs' texts out.
  const readOnly = jobs.data?.needsPairing === true
  const rows = useMemo(
    () => [
      ...(jobs.data?.items ?? []).map((job) => jobRow(job, agents, directIds, now, readOnly)),
      ...(schedules.data?.items ?? []).map((item) => recipeRow(item, now)),
    ],
    [jobs.data, schedules.data, agents, directIds, now, readOnly],
  )
  const active =
    filter !== null && (filter === RECIPES_FILTER || rows.some((row) => row.agentId === filter))
      ? filter
      : null
  const shown = filterRows(rows, active)
  const byId = (id: string) => agents.find((agent: AgentSummary) => agent.id === id)
  const recipeCount = rows.filter((row) => row.kind === 'recipe').length
  const options = [
    { id: '', label: `Everyone · ${rows.length}` },
    ...agentCounts(rows).map(([id, count]) => {
      const agent = byId(id)
      return {
        id,
        label: `${agent ? agentDisplayName(agent) : id} · ${count}`,
      }
    }),
    ...(recipeCount > 0 ? [{ id: RECIPES_FILTER, label: `Workflows · ${recipeCount}` }] : []),
  ]
  const unreadable = jobs.data?.unreadable ?? []
  const loading = (jobs.isPending || schedules.isPending) && rows.length === 0
  const failed = jobs.isError && !jobs.data
  const [notice, setNotice] = useState<string | null>(null)

  const run = (row: Row) => {
    setNotice(null)
    const started =
      row.kind === 'recipe'
        ? actions.runRecipe.mutateAsync(row.id)
        : actions.run.mutateAsync(row.id)
    started.then(
      () => setNotice(`Started ${row.title}.`),
      (error: unknown) => setNotice(refusal(error, `Couldn’t start ${row.title}. Try again.`)),
    )
  }
  const busy = actions.run.isPending || actions.runRecipe.isPending || actions.patch.isPending
  // Only an agent's job pauses and resumes in one step; a workflow's resume goes through its Repeats editor (decision 183).
  const toggle = (row: Row) => {
    setNotice(null)
    actions.patch.mutateAsync({ id: row.id, body: { enabled: !row.enabled } }).then(
      () => setNotice(`${row.title} is ${row.enabled ? 'paused' : 'on'}.`),
      (error: unknown) => setNotice(refusal(error, `Couldn’t change ${row.title}. Try again.`)),
    )
  }
  const preferred = [wanted, active].find((id) => id && workers.some((a) => a.id === id))
  const firstAgentId = preferred ?? workers[0]?.id ?? ''
  const close = () => {
    setOpen(null)
    setWantsNew(false)
  }
  // The link's panel opens once the agents are known, so the form starts with the right one.
  const opened: Open = open ?? (wantsNew && !readOnly && workers.length > 0 ? { job: null } : null)
  const label = opened?.job ? `Edit ${opened.job.title}` : 'New schedule'
  const panel = opened && (
    <RepeatingPanel
      key={opened.job?.id ?? 'new'}
      job={opened.job}
      liveJobs={jobs.data?.items}
      agents={workers}
      rooms={rooms}
      directs={directs}
      firstAgentId={firstAgentId}
      first={wantsNew ? carried : undefined}
      now={now}
      onClose={close}
    />
  )
  // Nothing on the page but the panel counts as something: the button goes to the head then.
  const empty = !loading && !failed && rows.length === 0 && !(opened && wide)
  // At the head of the list; in the middle of the page when there is no schedule. Nowhere until that is known.
  const newSchedule = (
    <button
      type="button"
      className="btn primary"
      aria-label="New schedule"
      disabled={workers.length === 0 || readOnly}
      onClick={() => {
        setWantsNew(false)
        setOpen({ job: null })
      }}
    >
      + New schedule
    </button>
  )
  const list = {
    rows: shown,
    agents,
    now,
    busy,
    readOnly,
    onRun: run,
    onToggle: toggle,
    onEdit: (row: Row) => {
      setWantsNew(false)
      setOpen({ job: row.job })
    },
  }

  return (
    <div className="bold-page bold-rj bold-wfp-page" data-ui-page="workflows">
      <WorkflowsHeader />
      <div className="bold-wfp-view bold-wfp-stack">
        <div className="bold-wfp-lede-row">
          <p>
            Prompts and workflows that run on their own. A run can land in a chat; what needs you
            waits under the bell.
          </p>
          {options.length > 2 && (
            <label className="bold-rj-filter">
              <span>Assigned to</span>
              <select
                value={active ?? ''}
                onChange={(event) => setFilter(event.target.value || null)}
              >
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!loading && !empty && newSchedule}
        </div>
        {loading && <p role="status">Reading schedules…</p>}
        {failed && <p role="alert">Couldn’t read the schedules. Try again in a moment.</p>}
        {unreadable.length > 0 && (
          <p role="alert" className="bold-rj-unreadable">
            Couldn’t read the jobs of{' '}
            {unreadable
              .map((id) => {
                const agent = byId(id)
                return agent ? agentDisplayName(agent) : id
              })
              .join(', ')}
            . They are missing from this list.{' '}
            <button type="button" className="btn sm ghost" onClick={() => void jobs.refetch()}>
              Try again
            </button>
          </p>
        )}
        {readOnly && (
          <p className="bold-rj-unreadable">
            Pair this browser with Score to see what each job does, and to run or change it.{' '}
            <a className="link" href="/pair">
              Open the pairing page
            </a>
          </p>
        )}
        {schedules.isError && <p role="alert">Couldn’t read the workflow schedules.</p>}
        {notice && <p role="status">{notice}</p>}
        {empty && (
          <div className="page-empty">
            {agentsState.data && workers.length === 0 ? (
              <>
                <p>No schedules yet. An agent runs them.</p>
                <Link className="btn primary" to={boldAddAgentLink()}>
                  Add your first agent
                </Link>
              </>
            ) : (
              <>
                <p>No schedules yet. Add one, and it runs on its schedule.</p>
                {newSchedule}
              </>
            )}
          </div>
        )}
        {(rows.length > 0 || (opened && wide)) && (
          <div className={`bold-rj-layout${opened && wide ? ' has-panel' : ''}`}>
            <div className="bold-rj-main">{rows.length > 0 && <RepeatingList {...list} />}</div>
            {opened && wide && (
              <aside className="bold-rj-aside" aria-label={label}>
                {panel}
              </aside>
            )}
          </div>
        )}
        {rows.length > 0 && (
          <p className="bold-rj-footnote">
            A Hermes agent’s job runs even when Score is closed, if it is marked Hermes here. Score
            starts the other agents’ jobs and the workflows, and every new one, so it has to be
            running at that time; a run it missed shows here as missed, with Run now.
          </p>
        )}
        {opened && !wide && (
          <Sheet side={!phone} onClose={close} label={label} className="bold-rj-sheet">
            {panel}
          </Sheet>
        )}
      </div>
    </div>
  )
}
