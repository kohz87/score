import {
  endedSignIns,
  orchestrationNeedEntries,
  reportBackWaiting,
  waitingPrograms,
  workflowNeedEntries,
  type ConnectorProgram,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { readApart, rowsOf } from '../db/row-by-row.ts'
import { withoutKnownSecrets } from '../redact.ts'
import { signInView } from './connector-sign-in/view.ts'
import { listMcpServerRows } from './mcp-servers/store.ts'
import { readGlobal } from './orchestration/fence-read.ts'
import { OrchRowSchema } from './orchestration/store.ts'
import { summaryOf } from './orchestration/views.ts'
import { nameOf } from './plain-names.ts'
import { reportBackOf } from './triggers/report-back.ts'
import { lineOf, saidOf, waitingRows } from './what-waits.ts'
import { workflowSummaryOf } from './workflows/views-summary.ts'

// What waits for the person besides approvals, questions and tasks, and is answered on Score's pages alone: all that their bell counts,
// by the same rules (`waits.ts` of the contract), for the bell and the notifications of the app (decision 234).

export interface NeedElsewhere {
  /** The same for the same wait, however often it is read. */
  id: string
  from: 'pause' | 'code' | 'goal' | 'run' | 'report' | 'connector' | 'fence'
  /** What it belongs to: an exchange, an ask, a goal, a run, a job or a connector. */
  of: string
  roomId: string | null
  /** What is so, in one sentence without its stop. */
  title: string
  /** The same with its chat. */
  text: string
  /** What to do and where, when it isn't simply in the bell of Score's pages. */
  where?: string
  /** The title when the person hides details, where the other one names something. */
  plain?: string
}
/** The program of a connector, as Score's pages see it. */
export type ProgramView = (sqlite: DatabaseSync, id: string) => ConnectorProgram | null

const said = (sqlite: DatabaseSync, title: string, roomId: string | null) =>
  lineOf(sqlite, { what: 'pause', agent_id: null, room_id: roomId, title: null }, title)

const pausesAndCode = (sqlite: DatabaseSync): NeedElsewhere[] => {
  const closed = sqlite.prepare("SELECT 1 FROM jobs WHERE id = ? AND state = 'closed'")
  return waitingRows(sqlite, '').flatMap((row) => {
    if (row.what !== 'pause' && row.what !== 'code' && row.what !== 'goal') return []
    // A closed job asks for nothing.
    if (row.job_id !== null && closed.get(row.job_id)) return []
    const title = saidOf(row.what, nameOf(sqlite, row.agent_id))
    const at = { id: row.origin, from: row.what, of: row.id, roomId: row.room_id }
    return [{ ...at, title, text: lineOf(sqlite, row) }]
  })
}

/** Those that could still ask: a run that ended keeps only what may still be running of it. */
const RUNS = `SELECT * FROM orchestrations o WHERE o.status IN ('running', 'paused', 'stopping', 'finishing')
  OR EXISTS (SELECT 1 FROM orc_attempts a WHERE a.orchestration_id = o.id AND a.state IN ('unknown', 'send_started', 'running'))
  OR EXISTS (SELECT 1 FROM orc_gates g WHERE g.orchestration_id = o.id AND g.status = 'open')
  OR EXISTS (SELECT 1 FROM orc_inquiries i WHERE i.orchestration_id = o.id AND i.status = 'open')
  ORDER BY o.created_at DESC, o.id`

/** Of a run that can't be read: its gates and what it is paused for or stuck on, as they stand in the database. */
const rowsOfRun = (sqlite: DatabaseSync, run: string): { id: string; title: string }[] =>
  waitingRows(sqlite, '').flatMap(({ what, origin }) =>
    (what === 'gate' || what === 'stopped' || what === 'stuck') &&
    origin.startsWith(`${what}:${run}:`)
      ? [{ id: origin, title: saidOf(what, '') }]
      : [],
  )

/** The gates and the pauses are called as their notices always were (`what-waits.ts`). */
function entriesOf(sqlite: DatabaseSync, row: Record<string, unknown>) {
  const id = row['id'] as string
  const read = readApart(() => {
    const run = OrchRowSchema.parse(row)
    return run.planner === 'workflow'
      ? workflowNeedEntries(workflowSummaryOf(sqlite, run))
      : orchestrationNeedEntries(summaryOf(sqlite, run))
  })
  // One run that can't be read must not take everything else that waits out of the bell; its gates can't be answered.
  if (!read.ok || row['pause_reason'] === 'unreadable') return rowsOfRun(sqlite, id)
  return read.value.map(({ key, item }) => {
    if (item.kind === 'gate') {
      const of = 'gateKind' in item && item.gateKind === 'node' ? 'node' : 'step'
      return { id: `gate:${id}:${of}:${item.gateId}`, title: saidOf('gate', '') }
    }
    if (item.kind === 'paused' || item.kind === 'budget')
      return { id: `stopped:${id}:${item.reason}`, title: saidOf('stopped', '') }
    if (item.kind === 'stuck')
      return { id: `stuck:${id}:${item.since}`, title: saidOf('stuck', '') }
    const title = item.kind === 'inquiry' ? 'A workflow asks you something' : 'A workflow waits for you' // prettier-ignore
    return { id: `run:${id}:${key}`.slice(0, 256), title }
  })
}
const runs = (sqlite: DatabaseSync): NeedElsewhere[] =>
  rowsOf(sqlite.prepare(RUNS)).flatMap((run) => {
    const [of, roomId] = [run['id'] as string, run['room_id'] as string]
    return entriesOf(sqlite, run).map(({ id, title }) => ({
      ...{ id, from: 'run' as const, of, roomId },
      ...{ title, text: said(sqlite, title, roomId) },
    }))
  })

const JobRow = z.object({ id: z.string(), room_id: z.string() })
const REPORTS = `SELECT id, room_id FROM jobs WHERE deleted_at IS NULL AND state != 'closed' AND source IS NOT NULL
  AND json_extract(source, '$.triggerId') IS NOT NULL ORDER BY updated_at DESC, id`
const reports = (sqlite: DatabaseSync): NeedElsewhere[] => {
  const jobs = z
    .array(JobRow)
    .parse(sqlite.prepare(REPORTS).all())
    .map((job) => ({ ...job, state: 'open' as const, reportBack: reportBackOf(sqlite, job.id) }))
  return reportBackWaiting(jobs).map(({ id, room_id: roomId, reportBack }) => {
    const title =
      reportBack?.state === 'needs_ok'
        ? 'A result waits for your OK to be sent back'
        : 'Nobody confirmed that a result was sent back'
    return {
      ...{ id: `report:${id}:${reportBack?.at ?? ''}`, from: 'report' as const, of: id, roomId },
      ...{ title, text: said(sqlite, title, roomId) },
    }
  })
}

const connectors = (sqlite: DatabaseSync, programOf: ProgramView): NeedElsewhere[] => {
  const all = listMcpServerRows(sqlite).map(({ id, label }) => {
    const [signIn, program] = [signInView(sqlite, id), programOf(sqlite, id)]
    return { id, label: withoutKnownSecrets(label), ...(signIn && { signIn }), ...(program && { program }) } // prettier-ignore
  })
  const common = { from: 'connector' as const, roomId: null, plain: 'A connector waits for you' }
  return [
    ...endedSignIns(all).map(({ group, id, names, since }) => {
      const title = `Sign in again to ${names.join(' and ')}`
      return {
        ...{ ...common, id: `sign-in:${group}:${since}`, of: id, title, text: `${title}.` },
        where:
          'The service no longer takes the sign-in, so its tools do nothing. Sign in again in Score, under Connectors.',
      }
    }),
    ...waitingPrograms(all).map(({ id, name, since }) => {
      const title = `${name} waits for your approval`
      return {
        ...{ ...common, id: `program:${id}:${since}`, of: id, title, text: `${title}.` },
        where:
          'It is a program on the computer Score runs on. Look at what it would run and approve it in Score, under Connectors.',
      }
    }),
  ]
}

const fence = (sqlite: DatabaseSync): NeedElsewhere[] => {
  const { fenced, since } = readGlobal(sqlite)
  if (fenced !== 1) return []
  const title = 'Starting work is blocked until you review the runs it stopped'
  return [
    {
      ...{ id: `fence:${since ?? ''}`, from: 'fence', of: 'global', roomId: null },
      ...{ title, text: `${title}.` },
      where: 'Review the runs in Score, under Settings › System.',
    },
  ]
}

/** `only`: from these alone, for an event that is about nothing else. */
export function needsElsewhere(
  sqlite: DatabaseSync,
  programOf: ProgramView,
  only?: readonly NeedElsewhere['from'][],
): NeedElsewhere[] {
  const wants = (...from: NeedElsewhere['from'][]) =>
    !only || from.some((one) => only.includes(one))
  return [
    ...(wants('fence') ? fence(sqlite) : []),
    ...(wants('pause', 'code', 'goal') ? pausesAndCode(sqlite) : []),
    ...(wants('run') ? runs(sqlite) : []),
    ...(wants('report') ? reports(sqlite) : []),
    ...(wants('connector') ? connectors(sqlite, programOf) : []),
  ]
}
