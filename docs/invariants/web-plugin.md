# Implicit invariants: apps/web and hermes-plugin (EG.8)

Owner, 2026-12-07: "find all implicit invariants, formally prove them or find counterexamples" (docs/PLAN.md, EG).
This table lists the rules the web app and the Hermes plugin assume without stating them, how each was checked, and
what it found. Statuses are exactly one of PROVEN (exhaustive | types | database | static check), PROPERTY-TESTED
(fast-check or a seeded loop found no counterexample: **not a proof**), COUNTEREXAMPLE (FIXED with a test, or OPEN with
why). Nothing here is called proven unless it is checked for a whole finite domain or by a check that reads every
relevant source file. fast-check runs use the package's fixed seed (20261207); plugin loops use `random.Random(20261207)`.

Paths: web tests are `apps/web/src/…`, the static checks are `scripts/web-plugin-invariants.test.mjs` (run by
`pnpm check` step `test:structure`), plugin tests are `hermes-plugin/tests/…` (step `test:plugin`).

| # | Invariant, in plain words | Where | Status | Evidence |
|---|---|---|---|---|
| **Stream registry and client** | | | | |
| 1 | Applying the same stream event twice (or one the snapshot already holds) changes nothing | `data/resync.ts` | PROPERTY-TESTED | `data/resync.invariants.test.ts` ("applying the same event twice") |
| 2 | An event at or below the snapshot's seq is ignored, for every seq 1..12 against every snapshot 0..12 | `data/resync.ts` | PROVEN (exhaustive) | `resync.invariants.test.ts` ("at or below the snapshot seq") |
| 3 | A resumed stream reaches the same state: snapshot at k plus replayed events 1..n equals the fold of 1..n, for every k ≤ n ≤ 8 | `data/resync.ts` | PROVEN (exhaustive) | `resync.invariants.test.ts` ("a resumed stream reaches the same state") |
| 4 | Events buffered while a snapshot is in flight give the same cache in any arrival order | `data/resync.ts` | PROPERTY-TESTED | `resync.invariants.test.ts` ("any arrival order") |
| 5 | The cached seq never decreases while events arrive in order | `data/resync.ts` | PROPERTY-TESTED | `resync.invariants.test.ts` ("asOfSeq only grows") |
| 6 | The order of events does not matter once the cache is settled | `data/resync.ts` | COUNTEREXAMPLE (OPEN) | Input: settled at seq 3, then seq 5, then seq 4: event 4 is dropped for good (`resync.invariants.test.ts`, "COUNTEREXAMPLE (OPEN)"). The registry relies on the server delivering in seq order; the buffered path (the buffered-arrival row above) sorts, the settled path does not. Not reachable while the server stays ordered; a fix (re-sort or refetch on a gap) is a data-layer behaviour change, left to the lead. |
| 7 | The stream client's resume cursor is the highest seq ever received, whatever order or repeats | `data/stream.ts` | PROPERTY-TESTED | `data/stream.invariants.test.ts` |
| 8 | A frame whose durable id differs from its seq is never delivered, for every id 0..20 | `data/stream.ts` | PROVEN (exhaustive) | `stream.invariants.test.ts` |
| 9 | The reconnect delay stays within 0.8x–1.2x of a doubling backoff capped at 10 s, for any jitter | `data/stream.ts` | PROPERTY-TESTED | `stream.invariants.test.ts` |
| 10 | The real chat reducers (`room.upserted`, `room.deleted`, `room-project.upserted`, `agent.updated`, `approval.requested/updated`) applied twice equal applied once; rooms and directs stay sorted by name with each id once; approvals newest first, one per id | `routes/chat/queries.ts` | PROPERTY-TESTED | `routes/chat/queries.invariants.test.ts` |
| 11 | `reduceMessages`: created, deleted, updated, completed and typing events applied twice equal applied once; `message.created` leaves one copy of its id in front; an event for another room changes nothing | `routes/chat/queries.ts` | PROPERTY-TESTED | same file. `message.delta` appends, so it is not idempotent on its own and relies on the registry's seq guard (a characterisation test records this; not a defect while the guard holds). The reducers in `team-queries.ts` and `task-queries.ts` are not covered. |
| **Formatters** | | | | |
| 12 | A byte count (2 copies: `knowledge-files.ts`, `knowledge-images.ts`; the third, `attachments.ts` `formatSize`, was removed by EG.9) always has the shape `N B`, `N KB` or `N.N MB`, for every size 0..3000 | `routes/chat`, `routes/knowledge` | PROVEN (exhaustive) | `routes/chat/format.invariants.test.ts` |
| 13 | The byte unit never gets smaller as the size grows, checked for every size across both unit boundaries | same | PROVEN (exhaustive) | same file |
| 14 | The number before "KB" stays below 1024 | same | COUNTEREXAMPLE → FIXED | Input: 1 048 064 … 1 048 575 bytes printed "1024 KB" (instead of "1.0 MB"). Fixed in the three copies (`bytes < 1023.5 * 1024`); test checks every size 1 KiB..1 MiB. |
| 15 | The displayed byte value is non-decreasing | same | PROPERTY-TESTED | same file |
| 16 | The three byte formatters give the same text for every size from 0 to 2 097 152 (both unit boundaries) | same | PROVEN (exhaustive) | `routes/chat/format.invariants.test.ts` |
| 17 | `formatElapsed` has the shape `N s`, `N min` or `N min N s` with seconds < 60, for every 250 ms from 0 to 2 h (every 30-second bucket, which is all the function distinguishes) | `routes/chat/stall.ts` | PROVEN (exhaustive) | same file |
| 18 | `formatTtft` never prints "1000 ms" | `routes/chat/speed-format.ts` | COUNTEREXAMPLE → FIXED | Input: 999.5 ms … 999.99 ms printed "1000 ms". Fixed (`Math.round(ms) < 1000`); test sweeps 999..1000 in 0.01 steps and every whole ms to 3 s. |
| 19 | `formatRate` shows one decimal below 10 and none from 10 | `speed-format.ts` | PROPERTY-TESTED | `format.invariants.test.ts` (note: 9.96 prints "10.0", still matches the shape) |
| 20 | `formatDuration` never shows "60 sec" | `routes/reports/reports-format.ts` | COUNTEREXAMPLE → FIXED | Input: 59.5 … 59.99 s printed "60 sec" while 60 s is "1 min". Fixed (`Math.round(sec) < 60`); test in `reports/reports-format.invariants.test.ts`. |
| 21 | `formatDuration` has one of three shapes for every half second from 0 to 20 000 s | same | PROVEN (exhaustive) | `reports-format.invariants.test.ts` |
| 22 | `formatPercent` is within half a point of the rate, for every thousandth | same | PROVEN (exhaustive) | `reports-format.invariants.test.ts` |
| 23 | `parse(formatMoney(x))` equals the converted amount to the cent (USD and a 0.92 rate) | `data/currency.ts` | PROPERTY-TESTED | `reports-format.invariants.test.ts` |
| 24 | Converting at rate 1 is the identity on every whole cent 0..200.00 | `data/currency.ts` | PROVEN (exhaustive) | same file |
| 25 | An amount that rounds to zero never prints as "-$0.00" | `data/currency.ts` | COUNTEREXAMPLE → FIXED | Input: `formatMoney(-0.001)` printed "-$0.00". Fixed (`+ 0` in `convertUsd`); test in the same file. |
| 26 | `newId` is a version-4, variant-1 UUID for every value of the version byte and the variant byte (256 × 256) | `data/ids.ts` | PROVEN (exhaustive) | `data/ids.invariants.test.ts` (the other 14 bytes are not varied: the masks only touch bytes 6 and 8) |
| 27 | `timeAgo` has one of four shapes and never reads "60 min ago" or "24 h ago", for every whole second of age from 0 to 3 days | `routes/knowledge/knowledge-paths.ts` | PROVEN (exhaustive) | `knowledge-paths.invariants.test.ts` |
| 28 | `timeAgo` never decreases as the age grows | same | PROPERTY-TESTED | same file |
| 29 | `specDays` covers exactly 1, 7 and 30 days ending today for every day 2024-01-01..2028-12-31; a custom range is returned as given and an inverted one refused for every pair in a 40-day window | `routes/reports/reports-queries.ts` | PROVEN (exhaustive) | `routes/reports/reports-queries.invariants.test.ts` |
| 30 | `viewerToday` is the calendar date in the viewer's zone, for every hour of a day in UTC, Asia/Singapore and America/Los_Angeles (the test sets `TZ` at run time and first checks the runtime honours it; `vite.config.ts` otherwise pins UTC) | same | PROVEN (exhaustive) | same file (exhaustive over those hours and those three zones only) |
| **Sorting** | | | | |
| 31 | `sortImportedMessages` returns a permutation, leaves its input untouched, is idempotent, and does not depend on input order | `data/outside-job.ts` | PROPERTY-TESTED | `data/outside-job.invariants.test.ts` |
| 32 | Neighbours are ordered by time, then by the trailing number as a number | same | PROPERTY-TESTED | same file |
| 33 | `orderNodes` is a permutation, puts every edge forward and equals a lowest-stored-index-first Kahn reference for every graph on 0..4 nodes (4166 graphs; with a cycle, every node still appears once) | `bold/recipe-analysis.ts` | PROVEN (exhaustive) | `bold/recipe-analysis.invariants.test.ts` |
| **Agent identity and protected surfaces** | | | | |
| 34 | Every one of the 22 stored shape names, bare and tile, draws at least one body element, sets `--glyph-color` and wears `data-protected` (the colour is one of 7 samples) | `components/AgentGlyph.tsx` | PROVEN (exhaustive) | `components/AgentGlyph.invariants.test.tsx` |
| 35 | A glyph is either an image named after the agent or hidden from assistive tech, never both or neither | same | PROVEN (exhaustive) | same file (22 names × 2) |
| 36 | Two stored shapes get the same spoken name exactly when they are drawn alike | `components/agent-shapes.ts` | PROVEN (exhaustive) | same file (22 × 22) |
| 37 | `agentTint` is a valid hex that is never darker than its colour in any channel (500 random colours; plus a ramp of 1024); it rejects non-hex | `AgentGlyph.tsx` | PROPERTY-TESTED | same file |
| 38 | Every `data-protected` kind written in the web code has a rule in `protected.css` | `styles/protected.css` | PROVEN (static check) | same (reads every `.ts`/`.tsx`; `styles/protected.test.ts` already asserts this for `.tsx`, this adds `.ts`) |
| 39 | Every kind `protected.css` styles is used by some source (no dead rule) | same | PROVEN (static check) | same |
| 40 | `protected.css` is one `@layer score-protected` block | same | PROVEN (static check) | same |
| 41 | Every CSS rule that makes something fixed or sticky names a class in `KNOWN_OVERLAYS` or the backdrops | `themes/guard-overlays.ts` | PROVEN (static check) | same (every `.css` under `apps/web/src`; same exemptions as `guard.measure.test.ts`) |
| 42 | Every class in `KNOWN_OVERLAYS` is used somewhere | same | COUNTEREXAMPLE → FIXED | Input: `.bold-tb-scrim` named in no stylesheet or component. Removed from the list; the static check now holds. |
| 43 | No component sets `position: 'fixed'` or `'sticky'` in an inline style (which the class-based overlay list cannot see) | `apps/web/src` | PROVEN (static check) | `scripts/web-plugin-invariants.test.mjs` |
| **Bold shell scope** | | | | |
| 44 | Every rule in `bold/tokens.css` is scoped to `[data-ui='bold']` | `bold/tokens.css` | PROVEN (static check) | same |
| 45 | Bold tokens (`--bold-*`) never leak outside `[data-ui='bold']` | `bold/bold-shape.css`, `themes/engine.ts` | COUNTEREXAMPLE (OPEN) | Input: four rules `:root[data-look='custom'][data-radius or data-density=…]` declare `--bold-r` / `--bold-d` outside the bold scope, and `themes/engine.ts` (line 149) writes `--bold-r` as an inline style on the root. Both are inert (nothing outside `src/bold/` reads a `--bold-*` variable, next row) and only apply under a custom look; moving them is a theme-engine change, left to the lead. |
| 46 | `--bold-*` is read only by `src/bold/` stylesheets, and declared outside `[data-ui='bold']` only in `bold-shape.css` (CSS) and `themes/engine.ts` (TS), so a new leak is noticed | all web CSS | PROVEN (static check) | same |
| **Web code conventions** | | | | |
| 47 | No default exports in the web code | `apps/web/src` | PROVEN (static check) | same |
| 48 | No remote fonts (Google Fonts or any `url(http…)`) in any stylesheet, component or `index.html` | `apps/web` | PROVEN (static check) | same |
| 49 | The web code never imports the server | `apps/web/src` | COUNTEREXAMPLE (OPEN) | Input: `bold/recipe-model-helpers.ts` imports `apps/server/src/domain/workflows/definition.ts` (the web bundle contains server code). The fix is to move `validateDefinition` into `packages/contract` (the lead's). The check pins this one file, so a second offender fails. |
| 50 | The web code never names a Hermes credential file (`auth.json`, `~/.hermes/.env`) | `apps/web/src` | PROVEN (static check) | same (display text such as `~/.hermes/backups` is allowed) |
| 51 | No web source file is over 450 lines unless listed in `size-exceptions.json` | `apps/web/src` | PROVEN (static check) | same (also enforced by ESLint and `structure-check.mjs`) |
| **Plugin and Hermes boundary** | | | | |
| 52 | Only `hermes_private.py` imports anything but the standard library or the package; only it calls `import_module`/`__import__` | `score_bridge/*.py` | PROVEN (static check) | `tests/test_invariants_boundary.py` (AST of every file) and the source scan in `web-plugin-invariants.test.mjs` |
| 53 | No plugin source names `auth.json` or `~/.hermes/.env` (except the redactor that hides them) | `score_bridge/*.py` | PROVEN (static check) | `test_invariants_boundary.py` |
| 54 | No plugin source runs a shell string; every `sqlite3.connect` is `mode=ro` | `score_bridge/*.py` | PROVEN (static check) | `test_invariants_boundary.py` |
| 55 | Every hook the plugin registers is a name the server's bridge translation knows | `__init__.py` ↔ `apps/server/src/hermes/bridge` | PROVEN (static check) | `web-plugin-invariants.test.mjs` (names only; the envelope is checked in the rows below) |
| 56 | `local_redact` is idempotent | `redact.py` | PROPERTY-TESTED | `tests/test_invariants_redact.py` (≈ 340 strings, seeded) |
| 57 | Every known secret shape (7 patterns × 5 surrounding contexts, a list I chose) is removed by `local_redact` and by `scrub` | `redact.py` | PROPERTY-TESTED | `test_invariants_redact.py`: those strings only; says nothing about other secret shapes |
| 58 | `credential_key` accepts every name in its list (11 names) in 7 case/separator variants | `redact.py` | PROPERTY-TESTED | same file: the names are the code's own list, the variants are samples |
| 59 | `scrub` output is strict JSON (no NaN/inf), within the payload cap, drops `_private` keys; credential-named keys are replaced for any value type | `redact.py` | PROPERTY-TESTED | same file (60 random nested values, seeded) |
| 60 | A secret cut by the raw tail window never survives, and the tail is ≤ 16 384 characters; the cut slides across every character of one secret shape | `redact.py` | PROPERTY-TESTED | same file |
| 61 | A gap event is valid exactly when `0 < first ≤ last` and `dropped = last − first + 1`, for every first, last in −1..7 and dropped in −1..9 | `spool_format.py` | PROVEN (exhaustive) | same file |
| 62 | `encode` writes exactly one strict-JSON ASCII line and refuses NaN/inf | `spool_format.py` | PROPERTY-TESTED | same file |
| 63 | Every event the plugin builds (one per registered hook, plus gap events) parses with the contract's `BridgeEventSchema`; the plugin's gap rule and the server's `GapPayloadSchema` agree for every first, last in −1..7 and dropped in −1..9 | `hermes-plugin/tests/fixtures/invariant-bridge-events.json` ↔ `packages/contract/src/bridge.ts`, `apps/server/src/hermes/bridge/translate-schemas.ts` | PROVEN (exhaustive) | `scripts/web-plugin-invariants.test.mjs` parses the fixture; `tests/test_invariants_spool_format.py` asserts the plugin builds exactly that fixture. Envelope only: the contract types `payload` as a free record, and the server's per-hook payload schemas are not exercised with plugin-built payloads (open question). |
| 64 | A secret with a letter or underscore glued before its prefix is redacted | `redact.py`, `redact.ts` | FIXED for full-length keys (owner, 2026-12-08); short ones OPEN by design | A full-length key glued to text (`sk-` + 32 or more characters holding a 16+ run of letters and digits with a digit, `ghp_` + 36, `github_pat_` + 60) is redacted in both redactors: `tests/test_invariants_redact_glued.py`, `apps/server/test/redact.invariants.test.ts`. Short strings such as `xsk-abcdefgh12345678` still pass, so that words like `task-12345678` and `risk-assessment-…` are never redacted; the strict xfails in `tests/test_invariants_redact.py` keep that visible. |
| 65 | An opaque 40-character token with no `key`/`token`/`secret`/`password` label is redacted: `abcdefghijklmnopqrstuvwxyz0123456789ABCD`, `id=abcdefghijklmnopqrstuvwxyz0123456789ABCD` | `redact.py` | COUNTEREXAMPLE (OPEN) | Both come back unchanged: the 32+ character rule needs a label. May be intended (a hash or id would be over-redacted): the lead's decision. Strict xfail tests record it. |

Rows removed from an earlier draft because they were a handful of scripted cases and not a property or a proof (the
tests stay, as plain unit tests, with no status claimed): event types outside a definition never reach the reducer,
each subscriber gets each frame once, "token" is plural except for 1, `digest` is deterministic hex, `snapshot` handles
cycles and foreign objects, spool counter/timestamp validation examples, and a restatement of the tail-cut row.
"Exhaustive" below always means every value of a range or list named in the row; the row says which.

## Counts by status

- COUNTEREXAMPLE FIXED: 5 (rows 14, 18, 20, 25, 42)
- COUNTEREXAMPLE OPEN: 5 (rows 6, 45, 49, 64, 65)
- PROPERTY-TESTED: 20 (rows 1, 4, 5, 7, 9, 10, 11, 15, 19, 23, 28, 31, 32, 37, 56, 57, 58, 59, 60, 62)
- PROVEN (exhaustive): 20 (rows 2, 3, 8, 12, 13, 16, 17, 21, 22, 24, 26, 27, 29, 30, 33, 34, 35, 36, 61, 63)
- PROVEN (static check): 15 (rows 38, 39, 40, 41, 43, 44, 46, 47, 48, 50, 51, 52, 53, 54, 55)

Total 65 rows. PROVEN (types) and PROVEN (database): none claimed (nothing in this batch was a type or SQLite-constraint matter).

## Counterexamples and what happened

| Input | Result | Outcome |
|---|---|---|
| 1 048 064 … 1 048 575 bytes | "1024 KB" in `knowledge-files.ts`, `knowledge-images.ts` (and the since-removed `attachments.ts` copy) | FIXED (`bytes < 1023.5 * 1024`), `routes/chat/format.invariants.test.ts` |
| `formatTtft(999.5 … 999.99)` | "1000 ms" | FIXED (`Math.round(ms) < 1000`), same test file |
| `formatDuration(59.5 … 59.99)` | "60 sec" | FIXED (`Math.round(sec) < 60`), `routes/reports/reports-format.invariants.test.ts` |
| `formatMoney(-0.001)` | "-$0.00" | FIXED (`+ 0` in `convertUsd`), same test file |
| `.bold-tb-scrim` in `KNOWN_OVERLAYS` | named by no stylesheet or component (no `…-scrim` template builds it either) | FIXED (entry removed from `themes/guard-overlays.ts`), `scripts/web-plugin-invariants.test.mjs` |
| settled cache: seq 5 then seq 4 | event 4 dropped | OPEN: the registry assumes the server delivers in order; a data-layer behaviour change |
| `--bold-r` / `--bold-d` declared on `:root[data-look='custom']` and written by `themes/engine.ts` | outside `[data-ui='bold']`, but inert | OPEN: theme engine, the lead's |
| `bold/recipe-model-helpers.ts` imports `apps/server/src/…` | server code in the web bundle | OPEN: belongs in `packages/contract` (the lead's) |
| `x_sk-abcdefgh12345678`, `xsk-…`, `my_ghp_…` | not redacted | FIXED for full-length keys (2026-12-08); short glued strings stay as they are by design; strict xfail tests |
| an unlabelled 40-character token | not redacted | OPEN: possibly intended; strict xfail tests |

Also noticed, not claimed as an invariant (a heuristic parse, so no test): about 40 elements carry `data-protected` but
none of their static class names is in `protectedClasses` (for example `bold-recipes-gate`, `start-confirm`,
`bold-search-dialog`, the Coding cards on Team). The attribute alone keeps them in `protected.css`'s layer, but the
theme sanitiser drops theme rules by class name, so a rule naming one of those classes is not dropped. Whether the
class list is meant to cover them is a question for the lead (`themes/protected-surfaces.ts` is security).

## Not covered

- Plugin hook payloads against the server's per-hook payload schemas (only the envelope and the gap payload are checked).
- Inline plural pairs (`n === 1 ? 'job' : 'jobs'`, about 70): not tested one by one.
- The reducers of `team-queries.ts` and `task-queries.ts`, and the query caches outside the stream registry.
- Local-time rendering helpers (`toLocaleTimeString` and similar): they show the viewer's zone by design, so UTC
  invariants do not apply; only the day arithmetic of Reports is checked.
- AgentGlyph reaching the pixels (the existing glyph tests and screenshot specs).
