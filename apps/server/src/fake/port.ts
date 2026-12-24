import { readApprovalRow } from '../domain/approval-store.ts'
import type { ScoreDb } from '../db/index.ts'
import { absentPort } from '../engines/absent-port.ts'
import type { ServerPort } from '../engines/port.ts'
import { isRemovedAgent } from '../engines/engine-of.ts'
import { exampleAgents } from './example-agents.ts'
import { fakeJourneyFacts } from './journey-history.ts'
import { fakeReportHistory } from './report-history.ts'

// Fake mode has no Hermes, made up or not: whatever isn't Score's own is answered by `absentPort`.

/** The runs of the example rooms that wait for a person. No engine plays them, so nobody else could take the answer. */
const EXAMPLE_RUN = /^(seed_run_|run_sample_)/

export function fakePort(db: ScoreDb, frozen: () => string | null): ServerPort {
  // Not the ids it is asked for: the guard before a port leaves out whoever isn't on Hermes, and that is everybody here.
  const team = () =>
    db.read((sqlite) =>
      exampleAgents().flatMap(({ id }) => (isRemovedAgent(sqlite, id) ? [] : [id])),
    )
  return {
    ...absentPort({ mode: 'fake', frozen }),
    // The finished tasks of the example month. The runs and answers of it are rows (`history-seed.ts`); Reports takes finished
    // tasks only from Hermes' board so far, not from Score's own tasks, so these can't be.
    reportFacts: ({ to }) =>
      Promise.resolve({ tasks: fakeReportHistory(to, team()).tasks, spendUsd: {} }),
    journeyFacts({ to }) {
      const ids = team()
      return Promise.resolve(fakeJourneyFacts(to, ids, fakeReportHistory(to, ids).tasks))
    },
    // Without this the first card a person tries would say that Hermes can't be reached.
    deliverDecision({ approvalId }) {
      const row = db.read((sqlite) => readApprovalRow(sqlite, approvalId))
      return Promise.resolve(row?.run_id && EXAMPLE_RUN.test(row.run_id) ? 'applied' : 'failed')
    },
  }
}
