# Invariants: Score's own runtime (v2)

Rules the v2 code relies on (decision 194). Those of 3.x are in `server-contract.md` and `web-plugin.md`. Status is exactly
one of PROVEN (exhaustive), PROVEN (types), PROVEN (database), PROVEN (static check), PROPERTY-TESTED,
COUNTEREXAMPLE (FIXED) or COUNTEREXAMPLE (OPEN). Evidence names at least one existing file in backticks.

| # | Invariant | Where | Status | Evidence |
|---|---|---|---|---|
| R1 | Nothing in `runtimes/` imports from `hermes/` except the names on a list that only shrinks (today one: `HermesPort` in the coding Proxy) | `scripts/engine-boundary.mjs` | PROVEN (static check) | `scripts/engine-boundary.mjs`, `scripts/engine-boundary.test.mjs` |
| R2 | `domain/engine/` never reaches `hermes/`, directly or through any file it imports | `apps/server/src/domain/engine/run-records.ts` | PROVEN (static check) | `scripts/engine-boundary.mjs`, `scripts/engine-boundary.test.mjs` |
| R3 | The agent-id pattern that reads run rows (contract) and the one the Hermes adapter builds paths from accept the same ids | `apps/server/src/hermes/live/paths.ts` | PROPERTY-TESTED | `apps/server/test/domain/run-records.invariants.test.ts` |
