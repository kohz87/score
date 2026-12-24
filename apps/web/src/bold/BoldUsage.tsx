import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useStreamQuery } from '../data/query-client.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import { formatDuration, formatPercent } from '../routes/reports/reports-format.ts'
import { JourneyChart } from '../routes/reports/JourneyChart.tsx'
import {
  customRangeError,
  reportCsvHref,
  reportRanges,
  useJourney,
  useReports,
  type ReportSpec,
} from '../routes/reports/reports-queries.ts'
import { AgentMoreMenu } from './agent-page/AgentMoreMenu.tsx'
import { ByAgentTable } from './BoldUsageAgentTable.tsx'
import { ByAppTable } from './BoldUsageAppTable.tsx'
import { CodingAgentsCard } from './BoldUsageCodingAgents.tsx'
import { CustomRangeForm } from './BoldUsageCustomRangeForm.tsx'
import { DaySpendFigure } from './BoldUsageDaySpend.tsx'
import { Headline } from './BoldUsageHeadline.tsx'
import { ModelSpendFigure } from './BoldUsageModelSpend.tsx'
import { SpendFigure } from './BoldUsageSpendFigure.tsx'
import { SpeedByAgent } from './BoldUsageSpeedTable.tsx'
import { TaskFigure } from './BoldUsageTaskFigure.tsx'
import { customLabel, rangeFrom, spendGap, type Range } from './bold-usage-model.ts'
import { useMoney } from './use-bold-usage-money.ts'

export function BoldUsage() {
  const money = useMoney()
  const [params, setParams] = useSearchParams()
  const custom = params.get('range') === 'custom'
  const urlFrom = params.get('from') ?? ''
  const urlTo = params.get('to') ?? ''
  const range = rangeFrom(params)
  const spec = useMemo<ReportSpec>(() => {
    // A shared link with a bad custom range falls back to the default instead of erroring.
    if (custom && customRangeError(urlFrom, urlTo) === null)
      return { range: 'custom', from: urlFrom, to: urlTo }
    return { range }
  }, [custom, urlFrom, urlTo, range])
  const [customOpen, setCustomOpen] = useState(custom)
  const reports = useReports(spec)
  const journeyOn = params.get('tab') === 'journey'
  const journey = useJourney(spec, journeyOn)
  const agents = useStreamQuery(agentsQuery).data ?? []
  const report = reports.data
  const stale = reports.isPlaceholderData

  function setTab(tab: 'overview' | 'journey') {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current)
        if (tab === 'journey') copy.set('tab', 'journey')
        else copy.delete('tab')
        return copy
      },
      { replace: true },
    )
  }

  function setRange(next: Range) {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current)
        copy.set('range', next)
        copy.delete('from')
        copy.delete('to')
        return copy
      },
      { replace: true },
    )
  }

  function setCustom(from: string, to: string) {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current)
        copy.set('range', 'custom')
        copy.set('from', from)
        copy.set('to', to)
        return copy
      },
      { replace: true },
    )
  }

  // Reports gives waiting-on-you as per-agent shares, not a total duration. Its approvals block exposes only the
  // median wait for a decision by you, so the headline names that figure rather than inventing a total.
  const waiting = formatDuration(report?.approvals.medianWaitSec ?? null)
  const answered = report ? report.approvals.approved + report.approvals.denied : 0

  return (
    <div className="usage">
      <div className="row wrap usage-head">
        <h1 className="grow">Reports</h1>
        {journeyOn && (
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={false} onClick={() => setTab('overview')}>
              Overview
            </button>
            <button type="button" className="on" aria-pressed>
              Journey
            </button>
          </div>
        )}
        <div className="seg" role="group" aria-label="Range">
          {reportRanges.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={spec.range === id ? 'on' : undefined}
              aria-pressed={spec.range === id}
              onClick={() => setRange(id)}
            >
              {label}
              {spec.range === id && reports.isFetching && (
                <span className="usage-spinner" aria-hidden="true" />
              )}
            </button>
          ))}
          {spec.range === 'custom' && (
            <button
              type="button"
              className="on"
              aria-pressed
              aria-expanded={customOpen}
              aria-controls="usage-custom-form"
              onClick={() => setCustomOpen((shown) => !shown)}
            >
              {customLabel(spec.from, spec.to)}
              {reports.isFetching && <span className="usage-spinner" aria-hidden="true" />}
            </button>
          )}
        </div>
        <AgentMoreMenu>
          {(close) => (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCustomOpen(true)
                  close()
                }}
              >
                Custom range…
              </button>
              {!journeyOn && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setTab('journey')
                      close()
                    }}
                  >
                    Journey
                  </button>
                  <a role="menuitem" href={reportCsvHref(spec)} download onClick={close}>
                    Download CSV
                  </a>
                </>
              )}
            </>
          )}
        </AgentMoreMenu>
      </div>

      {customOpen && (
        <CustomRangeForm
          key={spec.range === 'custom' ? `${spec.from}/${spec.to}` : spec.range}
          spec={spec}
          onApply={setCustom}
        />
      )}

      {journeyOn && (
        <section
          className={`card usage-figure usage-journey${journey.isPlaceholderData ? ' usage-body--stale' : ''}`}
          aria-labelledby="usage-journey-title"
          aria-busy={journey.isFetching}
        >
          <h3 id="usage-journey-title">Journey: tasks, notes, skills and memory over time</h3>
          {journey.data ? (
            <JourneyChart journey={journey.data} agents={agents} />
          ) : journey.isError ? (
            <p role="alert" className="usage-error">
              Couldn’t load the journey.{' '}
              <button type="button" className="link" onClick={() => void journey.refetch()}>
                Try again
              </button>
            </p>
          ) : (
            <p role="status" className="usage-loading">
              Loading the journey…
            </p>
          )}
        </section>
      )}
      {reports.isError && !journeyOn && (
        <p role="alert" className="usage-error">
          Couldn’t load reports.{' '}
          <button type="button" className="link" onClick={() => void reports.refetch()}>
            Try again
          </button>
        </p>
      )}
      {!report && !reports.isError && !journeyOn && (
        <>
          <p role="status" className="usage-loading">
            Loading…
          </p>
          <ByAgentTable report={undefined} agents={agents} money={money} />
        </>
      )}
      {report && !journeyOn && (
        <div
          className={`usage-body${stale ? ' usage-body--stale' : ''}`}
          aria-busy={reports.isFetching}
        >
          <section className="grid4 usage-stats" aria-label="Usage in numbers">
            <Headline
              stat="jobs-done"
              label="Jobs done"
              value={report.totals.tasksFinished.toString()}
              detail="finished in this range"
            />
            <Headline
              stat="first-pass"
              label="Approved first time"
              value={formatPercent(report.totals.firstPassRate)}
              detail="no send-back from reviewer"
            />
            <Headline
              stat="waiting-on-you"
              label="Median wait for you"
              value={waiting}
              detail={`${answered} ${answered === 1 ? 'approval' : 'approvals'} answered`}
            />
            <Headline
              stat="spend"
              label="Billed"
              value={money(report.totals.spendUsd)}
              detail={spendGap(report.byAgent, report.byApp) || 'to your API keys'}
            />
          </section>

          {report.codingAgents && (
            <CodingAgentsCard coding={report.codingAgents} agents={agents} money={money} />
          )}

          <div className="grid2 usage-charts">
            <DaySpendFigure report={report} money={money} />
            <SpendFigure report={report} agents={agents} money={money} />
            {report.byModel && <ModelSpendFigure models={report.byModel} money={money} />}
            <TaskFigure report={report} agents={agents} />
          </div>

          <ByAgentTable report={report} agents={agents} money={money} />

          {report.byApp && <ByAppTable apps={report.byApp} money={money} />}

          <SpeedByAgent report={report} agents={agents} />

          <p className="usage-note small muted">
            Approvals you answered: {answered} in this range.{' '}
            <Link className="link" to="/b/settings/rules">
              Review rules
            </Link>
          </p>

          {report.unattributed && (
            <p className="usage-note small muted">
              Unknown agent: {report.unattributed.runs}{' '}
              {report.unattributed.runs === 1 ? 'run' : 'runs'} with no known agent,
              {report.unattributed.workingSec === 0
                ? ' no confirmed working time.'
                : ` ${formatDuration(report.unattributed.workingSec)} of confirmed working time.`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
