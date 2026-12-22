# RT.R2-7 - One spend function for reports, and the source of a cost

Read `RT.R2-0-overview.md` first, then RT-runtime 6.1 from "Reports use one function". **Goal:** Reports never show a known part of a cost as the whole, for any engine, and `score` is a cost source.
**Review: full** (money). Starts after task 1, needs nothing of tasks 2-6. Beside 8, 9, 11. Paths are under `apps/server/src/`.

## What is wrong today (row R2.5)
`codingSpendInWindow` gives the sum of the runs that have an amount as the agent's cost, also when other runs of the agent have none; and `http/reports.ts` adds 0 to the team's total for an agent whose cost is unknown. The page
names only agents whose runs **all** lack an amount.

## Part A: new files (Haiku)
`domain/run-spend.ts`:
```ts
export interface RunSpend {
  agentId: string
  runtime: Runtime            // of the agent's newest run in the window
  knownUsd: number            // the sum of the runs with an amount; 0 without any
  unknownRuns: number         // runs without an amount, still open ones left out
  basis: CostKind             // unknown: no run has an amount and there is an unknown one; estimated: any run is; else reported
}
export function runSpendInWindow(sqlite: DatabaseSync, from: number, to: number): RunSpend[]
```
- One query over `runs` for every runtime **except** Hermes: Hermes spend keeps coming from its sessions (`profileSpendInWindow`), because a Hermes run's own amount is only part of its session's. That exception is one named constant with its reason.
  Design 6.1 says "one function for every engine"; `mergeSpend` below is that function, with two sources.
- A run has an amount when `cost_usd` is not NULL and `cost_kind` is not `unknown`. An open run (not one of `terminalStatuses`) counts with its amount and never as unknown.
- An agent that changed its engine keeps both: runs are grouped by agent, not by agent and runtime.
- `mergeSpend(hermes: Record<string, number | null>, own: RunSpend[], agentIds: string[]): Record<string, { knownUsd: number; unknownRuns: number; basis; runtime? }>`: Hermes `null` becomes `knownUsd: 0, unknownRuns: 1` with basis `unknown`
  (Hermes gives no number of runs; say so in a comment). An agent without runs is 0 and known.

## Part B: edits (Sonnet)
1. `http/reports.ts`: use the two functions; remove the coding-only merging and the lookup of coding agents for spend. The lookup for **removed** coding agents (their runs leave the numbers) stays, or moves to `engines/`; the count in
   `scripts/engine-comparisons.test.mjs` goes down with it: report the new number, the lead changes that file.
2. `domain/reports-compute.ts` and `domain/reports-types.ts`: `facts.spendUsd` becomes the merged record.
   - `byAgent[].spendUsd` is `knownUsd`, or null when nothing is known and something is unknown; `spendUnknownRuns` is the number, left out when 0.
   - `totals.spendUsd` is the sum of what is known, null only when no agent has a known amount and one is unknown; `totals.spendUnknownRuns` is the sum. The rule "one unknown component makes the total unknown" is replaced by the
     number beside it: that is the point of the change, so change its test in `reports-metrics.test.ts` to expect the known sum **and** the number, and list it in the report as a change of behaviour the design asks for.
   - `spendExcluded` and `spendEstimated` stay, with today's meaning, until the screens of task 13 use the number.
3. `domain/reports-csv.ts`: one more column at the end, "Runs without a known cost". The other columns keep their places.
4. `domain/coding-spend.ts` is removed when nothing imports it: list the proof. Its tests move to the new function, none is dropped.
5. `domain/orchestration/budget.ts`: `costSourceOf` returns `attempt.runtime` for every kind. `attempt-rows.ts` already stores the lead's as Hermes, so today's answers stay the same; show it with a test over all kinds.
6. `domain/orchestration/views.ts` and `domain/workflows/views-summary.ts`: the filter that lets only `hermes`, `claude-code` and `codex` through as a cost source would **drop `score` without a word**. Use `CostSourceSchema.safeParse`
   instead, which also lowers the counted list of engine names.
7. Search `cost_usd`, `cost_kind` and `spend_usd` in `apps/server/src` for other sums, and list each with "right" or "wrong and why". Fix only what this brief names.

`domain/exchanges/budget.ts` is not changed here: `jobLimitFor` counts queued and waiting runs as unknown cost (row R2.2), and that is a change of behaviour for Hermes jobs which the lead decides on its own.

## Tests
- **Property (13 #19, the report part):** random runs over agents, runtimes, states, cost kinds and amounts, compared with a slow model in the test: known sum, number, basis; no agent's number hides an unknown run; a total is never
  above or below the sum of its rows.
- Examples: $0.02 and nine runs without a cost; an agent without runs; an agent whose runs changed from Codex to Score; a removed agent; a run still open; a run ending exactly at the window's edge.
- Orchestration: `unknownCostSources` over all kinds and runtimes; a view with a `score` source keeps it.
- CSV: the old columns byte for byte, the new one last, for a fixed report.
- `reports.test.ts`, `reports-*.test.ts`, `spend*.test.ts`, `kanban-attempts-consumers-reports.test.ts` and `journey.test.ts` pass. The web still parses the answer: the new fields are optional.
- Report the time of `GET /api/reports` on made-up data with 20,000 runs, before and after.

## Invariants
13 #19 (report part, PROPERTY-TESTED). Row R2.5 becomes COUNTEREXAMPLE (FIXED) with the property test. `R2-7a`: every cost source the contract knows passes through the views (PROVEN (exhaustive)).

## Bugs that could come back
Unknown cost shown as 0 (`fixed-bugs-1` #42); spend spoiled by sessions outside the report's window (`fixed-bugs-1` #71); a release that read spend from stale facts (`fixed-bugs-3` #102).

## Out of scope
Prices, the cost of one call, spend caps, the Reports screen (task 13).

**Done when** no report shows a part of a cost without the number of runs that are missing.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

