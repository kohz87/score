# Fixed bugs, commits 1881–2350 (EG.5)

What this is: every distinct bug fix found in the non-merge commits 1881–2350 of `main` (2026-10-25 to 2026-11-02, releases
2.0.0 to 3.15.0; 470 commits), with the test that pins it or the reason none can. How to read it: five slices of 94 commits,
each a table "# | bug | commit | test that pins it, or 'not testable: reason'", then its counts and revert candidates. Row
numbers restart per slice. Slice 3's own counts line says 27 tests; its per-file numbers add up to 22.

Totals (sum of the slices' own counts; "covered" counts are approximate where a slice said "partly"):

| | slice 1 | slice 2 | slice 3 | slice 4 | slice 5 | total |
|---|---|---|---|---|---|---|
| bugs found | 38 | 22 | 30 | 21 | 26 | 137 |
| already covered by an existing test | ~16 | ~13 | 17 | 12 | 7 | ~65 |
| new tests (files) | 26 (11) | 17 (7) | 22 (8) | 24 (8) | 20 (9) | 109 (43) |
| not testable (visual, e2e-only, code since removed) | ~11 | 5 | 4 | 3 | 8 | ~31 |
| open (no test written) | 4 | 0 | 3 | 0 | 2 | 9 |

Could not itemise: most of the 470 commits are features, briefs, releases, TASKLOG and CSS, skipped by subject; the large
e2e-port commits (3.0.0) were read by subject only. Not itemised in detail per slice: see each "Could not itemise" note.

## Bugs found still present
None. All 109 new tests pass on today's code; no production file was changed.

## Verified by reverting
Each production edit was made, the test run alone and seen to fail, then the file restored (`git diff` showed no production change afterwards):

1. `runtimes/coding/help-check.ts`: `mine.every` to `mine.some` → help-check.fixed-bugs-5 fails.
2. `domain/questions.ts`: drop the 16384 length check → questions.fixed-bugs-5 fails.
3. `bold/agent-more/RemembersCard.tsx`: drop the lowercase-length guard → agent-more-memory.fixed-bugs-5 fails.
4. `bold/terminal-shortcut.ts`: drop the repeat/IME guard → terminal-shortcut.fixed-bugs-5 fails (2).
5. `bold/BoldUsageTaskFigure.tsx`: tie marks every maximum day → BoldUsageTaskFigure.fixed-bugs-5 fails (2).
6. `domain/triggers/report-back.ts`: drop the allowlist check → report-back-warning.fixed-bugs-5 fails.
7. `routes/team/use-agent-delete.ts`: exact-case typed match → use-agent-delete.fixed-bugs-5 fails (2).
8. `domain/rooms-write.ts`: `freeRoomName` always returns the base → room-names.fixed-bugs-5 fails (2).
9. `packages/contract/src/coding.ts`: `advisorChoicesFor` uses `>=` → coding-advisor.fixed-bugs-5 fails.
10. `domain/orchestration/checks.ts`: `shownCommand` without redaction → check-command.fixed-bugs-5 fails (2).
11. `runtimes/coding/claude-schemas.ts`: `permission_denied` removed from the ignorable set → coding-drivers-notices.fixed-bugs-5 fails.
12. `http/idempotency.ts`: plain hash instead of the keyed one → settings-receipts.fixed-bugs-5 fails.
13. `domain/orchestration/helpers-auto-votes.ts`: `defang` returns the text unchanged → votes-checks.fixed-bugs-5 fails (2).
14. `domain/orchestration/helpers-config.ts`: `effectiveSize` ignores helper and advisor steps → sizing.fixed-bugs-5 fails.
15. `knowledge/vault-folders.ts`: hidden entries skipped without being reported → knowledge-folders.fixed-bugs-5 fails (2).

Tried and did not bite (the test does not pin that detail; noted, not fixed): the `.slice(-8)` cap on dropped turns in
`domain/exchanges/budget.ts` (exchange-budget.fixed-bugs-5 passes), and the unlock-by-session change in `auth/pairing.ts`.

## Open questions
Bugs with no test because they need a race or injection point (slice 3 rows 3, 7, 21; slice 1: review-comment path redaction,
history-reset staged actions, key for an undefined provider, Clear chat server behaviour; slice 5 rows 9, 16). Edits under
`apps/server/src/hermes/` were not attempted for revert checks (off limits for production edits), so the Hermes-boundary tests
(runs-on, local-providers, translate-approvals, bot-screen, foreign-owned) are not in the reverted list.


---

## Fixed bugs, slice 1 (commits 0c62e5e8 .. 87e07940, 2026-10-25; releases 2.0.0 to 2.2.0)

Of the 94 commits in `.range-1.txt`, most are features, briefs, TASKLOG/PLAN/DECISIONS, releases and CSS/layout. The bugs below
come from the review-fix and fix-round commits. Test paths are relative to the repo root.

| # | bug (one plain line) | commit | test that pins it |
|---|---|---|---|
| 1 | `--privileged=<any value but false/0>` and `--volumes-from` were not counted as handing the host to a Docker agent | 4564a0b1 | apps/server/test/hermes/live/runs-on.test.ts (examples); NEW apps/server/test/hermes/live/runs-on.fixed-bugs-5.test.ts (properties) |
| 2 | Mounts of system paths, the home, its parents and its hidden folders were not counted as giving the host | 4564a0b1 | runs-on.test.ts (examples); NEW runs-on.fixed-bugs-5.test.ts |
| 3 | Mount paths with `..`, `//`, `~`, `$HOME` were checked unnormalized, so a path could slip past the system list | a0f7b0bd | runs-on.test.ts (examples); NEW runs-on.fixed-bugs-5.test.ts |
| 4 | Spend cap did not reserve for queued (pending) turns, so parallel hand-offs all passed the cap | 4564a0b1 | NEW apps/server/test/domain/exchange-budget.fixed-bugs-5.test.ts |
| 5 | Exchange action text was stored unredacted after the turn settled (and, first fix, applied-from-redacted broke routing) | 4564a0b1, a0f7b0bd | NEW apps/server/test/domain/exchange-actions-redaction.fixed-bugs-5.test.ts |
| 6 | Review-comment paths were stored unredacted | 4564a0b1 | not covered (needs the review-comment recorder + a turn harness; same redact() as #5) |
| 7 | A trigger could open unlimited jobs / start unlimited per day; trigger jobs had no default spend cap | 4564a0b1 | apps/server/test/triggers/webhooks-limits.test.ts |
| 8 | Failures on random unknown trigger ids each got a fresh budget (spraying) | 20b29310 | apps/server/test/triggers/webhooks-limits.test.ts ("spraying random trigger ids") |
| 9 | An agent's first one-to-one failed (409) when a room already had the agent's name | 20b29310 | apps/server/test/http/job-life.test.ts; NEW apps/server/test/domain/room-names.fixed-bugs-5.test.ts (freeRoomName property) |
| 10 | Paused exchanges did not keep a job busy; closed jobs took decisions/shares/report-back; deleted jobs re-announced, their reads did not 404 | a0f7b0bd | apps/server/test/http/job-life.test.ts (added in that commit) |
| 11 | A history reset left staged actions of the turns it failed (unredacted, capabilities live) | e32a9bbc | not testable cheaply: needs a history-reset harness with live turns (no test in the commit) |
| 12 | Closed jobs not shown after reload; report-back counted wrongly in the strip; task actions did not wait for Hermes; Undo lost on navigation; restore errors; Stop on delete 409; job.deleted with Workbench/Results open | 31ce5c97 | e2e/bold-needs-you.spec.ts, e2e/bold-room-menu.spec.ts (not testable here: needs e2e); the Undo store: NEW apps/web/src/bold/room/job-undo.fixed-bugs-5.test.ts |
| 13 | A restore in flight cleared a newer delete's Undo (success and failure) | b93c6a86 | NEW apps/web/src/bold/room/job-undo.fixed-bugs-5.test.ts |
| 14 | First need not announced; one-shot params; phone badge disagreed with the strip; screen bar did not wait for delivery; sr-only | 402b882d | e2e/bold-needs-you.spec.ts, e2e/bold-search.spec.ts (not testable here: needs e2e) |
| 15 | The phone badge showed a confident 0 when a source failed; old messages re-announced | 2e45706e | apps/web/src/bold/room/RoomMessageStream.test.tsx (announce); badge not testable: inline in BoldShell.tsx |
| 16 | A removed agent kept leading, stayed in room members, its pending turns stayed pending | 9490704a | apps/server/test/runtimes/coding-team-room.test.ts; NEW apps/server/test/domain/retire-agent-rooms.fixed-bugs-5.test.ts |
| 17 | The team-room lead was dropped while briefly not ready | 0d91d33e | apps/server/test/runtimes/coding-team-room.test.ts |
| 18 | Add agent gave no reason it was off; coding agents were not team-room members | e18bf1d6 | apps/web/src/bold/bold-add-agent.test.ts; apps/server/test/runtimes/coding-team-room.test.ts |
| 19 | A removed agent's name could never be reused; a removal left its pause behind | 7349f4c0, f0a3155b | apps/server/test/http/profiles.test.ts; apps/web/src/bold/bold-add-agent.test.ts; NEW apps/web/src/bold/bold-add-agent.fixed-bugs-5.test.ts (block reasons) |
| 20 | Remove-agent panel bugs (re-preview after refusal, Cancel while pending, Close after failure, phone overflow) | e7156e8d | not testable: needs e2e/visual (e2e/bold-connections-remove.spec.ts) |
| 21 | A stopped agent setup/removal showed a dead button; removal seen only in the list did not leave the page; Pause on a half-made agent | e5aded6c, 51473b3b, 38ff6896 | e2e/bold-stuck-operation.spec.ts (not testable here: needs e2e) |
| 22 | Agent tabs hid the server's 409 reason behind a generic line | e24ed37a | NEW apps/web/src/routes/team/tab-errors.fixed-bugs-5.test.ts |
| 23 | Classic pages inside /b: protected surfaces hidden under failing themes, Rules ink, redirects | e24ed37a, 786e4863, 927d5040, 63ba7d3f | e2e/bold-classic-pages.spec.ts, e2e/bold-settings-looks.spec.ts (not testable: visual/e2e) |
| 24 | Focus not returned after Cancel/remove; channel fields read for non-live rows; local providers carried a signIn on live | dde4d2e5 | not testable here: e2e/UI (focus); signIn on live not itemised further |
| 25 | A provider "key" for a bare override of a hosted provider was written down the local path | f3c37285, c0c404aa | NEW apps/server/test/hermes/live/local-providers.fixed-bugs-5.test.ts (only entries with an address are local); apps/server/test/hermes/live/remove-connections.test.ts |
| 26 | An unreadable providers read looked like "not local" and a key save went down the hosted path | cdbf8d3b | NEW local-providers.fixed-bugs-5.test.ts (null vs empty set); remove-connections.test.ts |
| 27 | `key_env` / `api_key_env` / `key_cmd` did not count as a key set | f3c37285, cdbf8d3b | NEW local-providers.fixed-bugs-5.test.ts (localProviderKeyed) |
| 28 | A key for a provider no profile defines was written anyway (should be 404) | cdbf8d3b | apps/server/test/hermes/http/settings.test.ts / remove-connections.test.ts (not re-verified here) |
| 29 | Elsewhere rows / Library layout, truncated titles, dialogs trapped by a CSS container | 3f88dd22, 60fcd869 | not testable: visual |
| 30 | Retry shown on replies not to the person; Delete chat on non-chats; Clear chat did N room updates; Edit on phone | cae51a2f, 66ea27a0 | apps/server/test/http/ (clear route), e2e/bold-message-actions.spec.ts, e2e/bold-thread.spec.ts (server clear checks not re-derived here) |
| 31 | An edit with a live share link rewound without the dialog; Cancel during a rewind; a lost answer repeated wrongly | 26771844, 57948f1c | e2e (not testable here); apps/web/src/data/shares.ts has no unit test |
| 32 | The composer + menu opened off-screen to the left | ca61dadc | not testable: visual |
| 33 | Approvals broke on Hermes 0.22.5: prompt_id vs request_id, timeout_s expiry, approval.settled unknown, answers needed execution_generation | 6aa5259a | apps/server/test/hermes/live/gateway/translate-control-events.test.ts, .../client.test.ts; NEW apps/server/test/hermes/live/gateway/translate-approvals.fixed-bugs-5.test.ts |
| 34 | A transient failure (timeout, 5xx, 429) reading the run projection sent the answer in the old body, refused for good | 32ad0e65 | apps/server/test/hermes/live/gateway/client.test.ts (added in that commit) |
| 35 | Ctrl/Cmd+` fired on held keys and IME composition, and not from inside the terminal | f5fd20d8 | apps/web/src/bold/terminal-shortcut.test.ts; NEW apps/web/src/bold/terminal-shortcut.fixed-bugs-5.test.ts |
| 36 | Folded finished jobs hid a job that needed the person / failed / was being sought (since removed in 3.22.0) | c9f6ae39, 24ccf75c | not testable: code removed (apps/web/src/bold/room/job-fold.ts no longer exists) |
| 37 | The composer clipped instead of growing; hint not described to screen readers | c9f6ae39 | not testable: visual |
| 38 | Score's own tool server could be removed from Settings | 739b4c87, 2abd63c9 | apps/server/test/hermes/http/settings.test.ts; apps/web/src/bold/BoldTools.test.tsx |

### Counts

- Bugs found: 38 itemised rows (a few rows group same-area fixes).
- Already covered by an existing test: 16 (rows 1-3 partly, 7, 8, 9, 10, 15, 16-19, 25, 33, 34, 35, 38).
- New test files: 11 files, 26 tests (several are properties with 30-120 runs): rows 1-5, 9, 13, 16, 19, 22, 25-27, 33, 35.
- Not testable (visual, e2e-only, code since removed): 11 (12 partly, 14, 20, 21, 23, 24, 29, 32, 36, 37, 31).
- Open (no test, could not itemise or too heavy): 6, 11, 28, 30 (server clear-route behaviour not re-derived).

## What I could not itemise, and why

- 11.12b/11.12c big feature commits (e48e244a, 2586b375, 0c62e5e8) bundle features with "seam" fixes; I took only fixes named in
  the later fix-round and review commits. Individual seams (e.g. "one Escape per layer", "one label per state") are UI behaviour
  with no commit-level detail beyond the subject.
- 2.1.0 (Hermes 0.22.5 recorded, new agents get Tool Search off) is a compatibility feature, not a bug fix.
- 2.2.0 (agents with eyes, ball and flower shapes) is a feature.

### New test files

- apps/server/test/hermes/live/runs-on.fixed-bugs-5.test.ts (7 tests)
- apps/server/test/hermes/live/gateway/translate-approvals.fixed-bugs-5.test.ts (2)
- apps/server/test/hermes/live/local-providers.fixed-bugs-5.test.ts (3)
- apps/server/test/domain/exchange-budget.fixed-bugs-5.test.ts (2)
- apps/server/test/domain/exchange-actions-redaction.fixed-bugs-5.test.ts (1)
- apps/server/test/domain/room-names.fixed-bugs-5.test.ts (2)
- apps/server/test/domain/retire-agent-rooms.fixed-bugs-5.test.ts (1)
- apps/web/src/bold/room/job-undo.fixed-bugs-5.test.ts (3)
- apps/web/src/routes/team/tab-errors.fixed-bugs-5.test.ts (2)
- apps/web/src/bold/bold-add-agent.fixed-bugs-5.test.ts (1)
- apps/web/src/bold/terminal-shortcut.fixed-bugs-5.test.ts (2)

### Revert candidates (production edit that re-introduces the bug, per test file)

1. runs-on.fixed-bugs-5.test.ts: in apps/server/src/hermes/runs-on.ts change `/^--privileged(?!=(false|0)$)/u` to `/^--privileged$/u` (breaks `--privileged=<v>`); or delete the `/^--volumes-from/u` entry.
2. runs-on.fixed-bugs-5.test.ts: in `mountGivesHost`, replace `posix.normalize(expanded)` with `expanded` (the `..`/`//` spellings escape the system list).
3. runs-on.fixed-bugs-5.test.ts: remove `(inHome && clean.slice(homeDir.length + 1).startsWith('.'))` (hidden home folders no longer count).
4. exchange-budget.fixed-bugs-5.test.ts: in apps/server/src/domain/exchanges/budget.ts change `state IN ('pending', 'active')` to `state = 'active'`.
5. exchange-actions-redaction.fixed-bugs-5.test.ts: make `redactSettledActions` in apps/server/src/domain/exchanges/actions.ts a no-op (drop the `update.run(...)` loop).
6. room-names.fixed-bugs-5.test.ts: in apps/server/src/domain/rooms-write.ts / rooms.ts make `freeRoomName` return `base` unconditionally.
7. retire-agent-rooms.fixed-bugs-5.test.ts: in `retireAgentFromRooms` drop the `UPDATE message_runs SET state = 'failed'` statement, or drop the `lead_agent_id = CASE ...` part.
8. job-undo.fixed-bugs-5.test.ts: in apps/web/src/bold/room/job-undo.ts remove the `if (state.job?.id !== job.id) return` guard after the restore (success) or in the catch.
9. local-providers.fixed-bugs-5.test.ts: in apps/server/src/hermes/live/settings-providers.ts `localProviderIds`, drop `&& entry.base_url` from the filter; or return `new Set()` instead of `null` when the read fails; or in agent-tabs-providers.ts `localProviderKeyed` keep only `'api_key'` in the field list.
10. translate-approvals.fixed-bugs-5.test.ts: in apps/server/src/hermes/live/translate.ts use `approval.request_id!` instead of `(approval.request_id ?? approval.prompt_id)!`, or drop the `timeout_s` branch of `expiresAt`.
11. tab-errors.fixed-bugs-5.test.ts: in apps/web/src/routes/team/tab-errors.ts return the generic line for every 409.
12. bold-add-agent.fixed-bugs-5.test.ts: in `addBlockReasons` remove the `reuse.needed && !reuse.confirmed` line.
13. terminal-shortcut.fixed-bugs-5.test.ts: in apps/web/src/bold/terminal-shortcut.ts remove `event.repeat || event.isComposing` from the first guard.

### Bugs possibly still present

None: all 26 new tests pass on today's code. (Two first drafts failed because of my own wrong expectations, not code: the
default approval expiry when neither field is sent, and a seeded room name; both were corrected.)

## Notes

- Hermes-boundary files, production code, contract and migrations were not edited.
- `pnpm lint` passes. `pnpm typecheck`: my files are clean; an error exists in another worker's
  apps/web/src/bold/BoldUsageTaskFigure.fixed-bugs-5.test.tsx (not mine).
- My prettier run (`prettier --write` on the glob `*fixed-bugs-5.test*`) also reformatted other workers' new files; formatting only.

---

## Fixed bugs, slice 2 (2026-10-25 to 2026-10-26: 2.2.0 to 3.2.0, 107 commits)

| # | bug | commit | test |
|---|---|---|---|
| 1 | Multi-select answer over Hermes' 16 384 characters was sent | a47ca596 | NEW apps/server/src/domain/questions.fixed-bugs-5.test.ts |
| 2 | Answers (trimmed) did not match untrimmed/blank agent options | a47ca596 | NEW apps/server/src/domain/questions.options.fixed-bugs-5.test.ts |
| 3 | Questions not closed on every run-end path (status/lost/recovered) | a47ca596 | covered: apps/server/test/http/questions.test.ts |
| 4 | Failed answer delivery to an ended run stranded the question | a47ca596 | covered: apps/server/test/http/questions.test.ts ("a delivery that fails after the run ended") |
| 5 | A late answer response undid a newer question.updated | 28bbad85 | not testable cheaply: hook with query cache (RoomRequests.test.tsx touched, no direct pin) |
| 6 | New question put at the front instead of newest-first, list not capped at 200 | 28bbad85 | NEW apps/web/src/data/question-queries.fixed-bugs-5.test.ts |
| 7 | Deleted-session sweep: one odd id or a sweep over 500 hid the rest; ids counted twice | cc12ba8d | covered (odd id): apps/server/test/hermes/bridge/translate.test.ts; NEW (700 ids, odd types, duplicates) apps/server/test/hermes/bridge/translate.fixed-bugs-5.test.ts |
| 8 | Automatic retry after a deleted session threw in a paused room, undoing successor and notice | 2d99610d | covered: apps/server/test/hermes/http/questions.test.ts |
| 9 | A new reply version's room context included the group's other versions; recovery retry was grouped | 2e22bb03 | covered: apps/server/test/http/try-another.test.ts |
| 10 | Failed reply only detected when it had a single text part; Couldn't-start notice missed | ef39868e | covered (examples): apps/web/src/bold/room/ReplyGroup.test.tsx; NEW property apps/web/src/bold/room/reply-versions.fixed-bugs-5.test.ts |
| 11 | /runs link lost its #hash and threw on a malformed % escape | 75921d08 | covered (examples): apps/web/src/shell/framed-paths.test.tsx; NEW property apps/web/src/shell/framed-paths.fixed-bugs-5.test.tsx |
| 12 | In-place address edit reopened a run the person closed | b6294eae | covered: apps/web/src/bold/BoldShell.test.tsx |
| 13 | Option ranges (steps, estimate, coding steps, quota floor) not checked before Start; empty field read as 0 | 42d4f0d0 | covered: apps/web/src/bold/BoldStartJob.test.tsx |
| 14 | Start a job offered agents being set up, deleted or removed | 6f73f545, 5d4b424a | covered: apps/web/src/bold/BoldStartJob.test.tsx |
| 15 | Memory search highlight drifted where lowercasing changes length ("İ") | e4910957 | NEW apps/web/src/bold/agent-more/agent-more-memory.fixed-bugs-5.test.tsx |
| 16 | Room followed a stream that got shorter / hover rows / reader scrolling up | 73b1510e, b89a7c9f, 5d4b424a | covered: apps/web/src/bold/room/follow-end.test.tsx |
| 17 | Usage table: reviewers n/a, Unknown agent row, custom form not following presets | 0fee877c | covered: apps/web/src/bold/BoldUsage.test.tsx |
| 18 | Swipe/pager/focus details of reply versions | ef39868e | swipeStep covered + NEW property (reply-versions.fixed-bugs-5); rest not testable: DOM/gesture UI, ReplyGroup.test.tsx covers part |
| 19 | Start a job budget/Ask-me/More options not protected; Settings gear, glass over decisions, update banner overlay | 42d4f0d0, fae048c7, 01af321a, f32fc260, b89a7c9f | covered: protected.test.ts / e2e theme specs; not testable here: visual/e2e |
| 20 | Phone roster strip ran off screen; Archived badge wrap; baselines | ab4ed6ad, d5e69786 | not testable: visual |
| 21 | Port fixes: /compress in a one-to-one, routine delete, coding spend markers, unchecked-build notice, refusal wording, settings scroll | aec8f8bb, 78cbf6ae | not testable: needs e2e (fixed inside e2e specs) |
| 22 | Team lead dialog: focus back to menu, false error after save | d7c8b863 | covered: apps/web tests added in that commit; not retested |

### Counts
- Bugs itemised: 22
- Already covered by existing tests: 13 (3, 4, 7 partly, 8, 9, 10 partly, 11 partly, 12, 13, 14, 16, 17, 22)
- New test files: 7 (17 tests): questions answerText (3), questions options (1), bridge sweep (1), question-queries (3), reply-versions (5), framed-paths (3), memory highlight (1), all pass on today's code
- Not testable: 5, 18 (partly), 19 (partly), 20, 21
- Open / possibly still present: none

### Could not itemise
Most of the 107 commits are features, briefs, releases, TASKLOG or baselines and were skipped by subject. Bug fixes buried in the big e2e port commits (aec8f8bb, 78cbf6ae, fae048c7, 2f6bb8f2) were listed only from the commit subjects; their fixes live in e2e specs and UI code and were not diffed.

### Bugs possibly still present
None: all new tests pass.

### Revert candidates
| test file | production edit that reintroduces the bug |
|---|---|
| apps/server/src/domain/questions.fixed-bugs-5.test.ts | questions.ts answerText: delete the `if (text.length > 16384) throw` line |
| apps/server/src/domain/questions.options.fixed-bugs-5.test.ts | questions.ts requestRunQuestion: drop `.trim()` and `.filter(Boolean)` from the options map |
| apps/server/test/hermes/bridge/translate.fixed-bugs-5.test.ts | hermes/bridge/translate.ts DeleteSchema: restore `deleted_ids: z.array(BridgeIdentifierSchema).max(500).nullish()` and `session_id: BridgeIdentifierSchema.nullish()` |
| apps/web/src/data/question-queries.fixed-bugs-5.test.ts | withQuestion: replace the sort/slice with `return [question, ...list]` |
| apps/web/src/bold/room/reply-versions.fixed-bugs-5.test.ts | isFailedReply: require exactly one text part again (`texts.length !== 1`) |
| apps/web/src/shell/framed-paths.fixed-bugs-5.test.tsx | framed-paths.tsx toBoldPath: remove the try/catch and the hash part (`rest.split('#')[0]`) |
| apps/web/src/bold/agent-more/agent-more-memory.fixed-bugs-5.test.tsx | RemembersCard.tsx Highlighted: delete the `lower.length !== text.length` early return |

---

## Fixed bugs, part 3 (slice `.range-3.txt`: 2026-10-26 to 2026-10-27, Release 3.2.0 to 3.7.7)

| # | bug | commit | test that pins it |
|---|---|---|---|
| 1 | Removing an agent whose setup stopped retired it before abandoning the stopped setup | c661a01a | apps/server/test/http/profiles.test.ts (added in that commit) |
| 2 | A late Retry/Confirm save on an abandoned setup went through; a setup whose last step Score lost track of was abandoned instead of confirmed | 36c39b37 | apps/server/test/http/profiles.test.ts |
| 3 | The failure path's save threw an unhandled rejection on an already completed operation | 4f800e9f | not testable: no test in the commit; needs a profile-operation race (open) |
| 4 | Bot Screen polls arriving during the first connect got a 0x0 frame (did not wait for the first frame) | b705fa75 | apps/server/test/hermes/bot-screen.test.ts |
| 5 | A symlinked or foreign-owned bot-desktop folder was followed | b705fa75 | apps/server/test/hermes/bot-screen.test.ts (symlink case) |
| 6 | RFB reader buffered unparsed input without bound | b705fa75 | NEW apps/server/test/desks/view/bot-screen-buffer.fixed-bugs-5.test.ts |
| 7 | A frame asked for after its session was swept threw instead of answering off | 8aab6e2d | not testable: race between status read and sweep, needs an injection point |
| 8 | Bot-screen routes checked the Hermes roster instead of Score's projection | 69ed3913, 0ac78910 | apps/server/test (route test fixed in 0ac78910) |
| 9 | hold() dropped an earlier held turn when a second hold came; a hold without a turn erased the held one | 86bdd2a2, 8942a97d | apps/server/test/domain/exchange-budgets-regressions.test.ts; NEW apps/server/test/domain/exchange-hold.fixed-bugs-5.test.ts (random hold sequences) |
| 10 | Report-back warning: substring/soft-verb/sending/allowlist mistakes (create_comment, update_status, dataset_*, post_pull_request, send_funds, ...) | 86bdd2a2, 8942a97d, 25b4db8a, 37bb0625, 5abd88a8, 23f81a24, 956e205b | apps/server/test/triggers/webhooks-report-back.test.ts (examples); NEW apps/server/test/triggers/report-back-warning.fixed-bugs-5.test.ts (8 properties) |
| 11 | Trigger create was not idempotent | 86bdd2a2 | apps/server/test/triggers/webhooks.test.ts |
| 12 | Elsewhere preview created a room | 86bdd2a2 | apps/server/test/hermes/http/outside-sessions.test.ts, apps/web/src/bold/room/BoldElsewhere.test.tsx |
| 13 | Only joining members must be ready (existing members no longer blocked); no-lead message pointed to Settings | 85d76f51 | apps/server/test/http/team-rooms.test.ts |
| 14 | Removed agents stayed in the dock, side panel and Search Message actions; not-ready agents were offered a one-to-one | 093374f1, fa76ba72 | apps/web/src/bold/BoldShell.test.tsx, bold-search-model.test.ts; NEW apps/web/src/routes/chat/queries.fixed-bugs-5.test.ts (onTeam, canTalkTo) |
| 15 | Message.retryable: hand-off replies showed Retry / Try another | 5f11561c | apps/server/test/http/try-another.test.ts, BoldMessage.test.tsx |
| 16 | Agents reshuffled in the dock and Team on every update | 99e48e67 | apps/web/src/routes/chat/queries.test.ts (example); NEW apps/web/src/routes/chat/queries.fixed-bugs-5.test.ts (order property) |
| 17 | deleteRoom failed with review notes / trigger calls present | a10c53b9 | apps/server/test/http/team-rooms.test.ts |
| 18 | Archived teams could be chosen; calls did not fall back from them | b1bccd04 | apps/server/test/triggers/webhooks.test.ts |
| 19 | deleteRoom left questions and coding pending terminals behind | b1bccd04 | questions: apps/server/test/http/team-rooms.test.ts; pending terminals NEW apps/server/test/http/team-rooms.fixed-bugs-5.test.ts |
| 20 | A room with a question awaiting an answer could be deleted | 5e0f0843 | apps/server/test/http/team-rooms.test.ts |
| 21 | Trigger select / team choice found the first team room by list position, not flag | b1bccd04 | not testable: needs the hook in a rendered component (e2e covered, open) |
| 22 | Remove-agent typed name was case/space sensitive (tablet keyboards) | 1d9da0a4 | apps/web/src/bold/bold-team.test.tsx; NEW apps/web/src/routes/team/use-agent-delete.fixed-bugs-5.test.ts (typedMatches) |
| 23 | stop-work left queued turns hanging / run Hermes lost stayed running | 515dbdd5 | apps/server/test/http/profiles.test.ts, apps/server/test/hermes/live-port-stops.test.ts |
| 24 | A stopped run Hermes no longer has ended as interrupted, not cancelled | d5cc5c41 | apps/server/test/hermes/live-port-stops.test.ts |
| 25 | Stop requests older than an hour were kept (a later Stop counted as a second) | 564346c1 | NEW apps/server/test/hermes/live-port-stops.fixed-bugs-5.test.ts |
| 26 | A delete Hermes did not finish could not be retried on the same folder | 39f47bed | apps/server/test/http/profiles.test.ts |
| 27 | A foreign-owned profile folder blocked removal wrongly (foreign file in own folder; command not quote-safe; example unbounded) | 6450f23c, c7bffadd | apps/server/test/hermes/live/foreign-owned.test.ts; NEW apps/server/test/hermes/live/foreign-owned.fixed-bugs-5.test.ts (properties) |
| 28 | Planner was also a step's agent after the person changed who plans | 6ba40de8 | apps/web/src/bold/BoldStartJob.test.tsx |
| 29 | Coding agents could not be chosen as room lead | 5b7bb8ab | not itemised further: feature-shaped restore, no new test |
| 30 | Test-reliability, theme-guard and tablet/CSS layout fixes (519bbb1b, 2e112015, 15187864, abee2b5a, f61bd362, 1adbcf58, fc5c8adf, 4b021915, 6de71076) | various | not testable: visual / e2e-only |

### Counts
- Bugs found: 30 (rows above; rows 4/5 and 8 grouped from multi-fix subjects)
- Already covered by existing tests: 17
- New tests: 8 files, 27 tests (report-back warning 8, typedMatches 4, hold 1, agents query 3, RFB buffer 1, stop-after-hour 1, foreign-owned 3, team delete 1; plus rows with extended property coverage)
- Not testable: 4 (rows 3, 7, 21, 30 grouped); open: row 3 (unhandled rejection), row 29
- Not itemised: docs/CHANGELOG/TASKLOG/brief/Release/version commits and features (3.3.0 Bot Screen, 3.4.0 team rooms, 3.6.0 trigger team, 3.7.0 tablet view, 3.7.6/3.7.7 CLI version checks) are not bug fixes.

### Bugs possibly still present
None: all new tests pass on today's code.

### Revert candidates
| test file | production edit that re-introduces the bug |
|---|---|
| apps/server/test/triggers/report-back-warning.fixed-bugs-5.test.ts | report-back.ts `reportBackWarning`: drop `parts.some((word) => !ALLOWED.has(word))` from the first `if` (allowlist) |
| same | report-back.ts: in `if (!SOFT.has(word)) return false` branch return `false` instead of requiring `MADE_TO_REPORT.has(last)` (soft verbs always excused) |
| apps/server/test/domain/exchange-hold.fixed-bugs-5.test.ts | domain/exchanges/budget.ts `hold`: change `if (earlier && !replacesHeld)` to `if (earlier && held && !replacesHeld)` ... or remove the `.slice(-8)` / the `new Set` dedupe |
| apps/web/src/routes/team/use-agent-delete.fixed-bugs-5.test.ts | use-agent-delete.ts `typedMatches`: compare `typed === agentId` (drop trim/toLowerCase) |
| apps/web/src/routes/chat/queries.fixed-bugs-5.test.ts | queries.ts agentsQuery reducer: back to `[...data.filter((a) => a.id !== event.data.id), event.data]` |
| same | bold-agents.ts `canTalkTo`: return `true` (or `onTeam`: return `true`) |
| apps/server/test/desks/view/bot-screen-buffer.fixed-bugs-5.test.ts | desks/view/rfb-session.ts `receive`: delete the `available > MAX_SIDE*MAX_SIDE*4 + (1<<20)` block |
| apps/server/test/hermes/live-port-stops.fixed-bugs-5.test.ts | hermes/live/live-port-runs.ts: delete the `for (const [runId, at] of this.stopAsked) ... delete` loop |
| apps/server/test/hermes/live/foreign-owned.fixed-bugs-5.test.ts | profile-management-files.ts `foreignOwnedMessage`: drop `.replace(/'/g, ...)` or the control-char filter / `.slice(0, 120)`; `foreignOwned`: drop `entries.length > 0 &&` |
| apps/server/test/http/team-rooms.fixed-bugs-5.test.ts | domain/room-delete.ts `deleteRoom`: remove `'coding_pending_terminals'` from the per-job delete list |

---

## Fixed bugs, slice 4 (2026-10-27, 3.7.7 to 3.14 UI)

| # | bug | commit | test |
|---|---|---|---|
| 1 | Help check passed a flag when only one of several entries documented it; text under a column-0 section leaked into the last entry | 729a2001 | apps/server/test/runtimes/help-check.fixed-bugs-5.test.ts (also help-check.test.ts) |
| 2 | A tools/list was recorded under a key rotated meanwhile, and for a failed answer | 18ba75ea | covered: apps/server/test/mcp/mcp-tools.test.ts (stale token) |
| 3 | Composer / and @ lists cut to one row by a leftover classic CSS rule | 18ba75ea | not testable: visual (e2e/bold-room-chat.spec.ts pins it) |
| 4 | Reload MCP: queued turns did not block, concurrent reloads on the shared gateway, no timeout | 56af4f52 | covered by the busy-branch tests added in that commit |
| 5 | Team room @/To offered removed agents; first fix dropped their names from history | 8c24cbc8, 5ef517d4 | covered: apps/web/src/bold/room/BoldTeamRoom.test.tsx |
| 6 | Table written without separator row was not shown as a table; the fallback also rewrote indented code, quotes, bullets, inline code, escaped pipes, `---` rules, streaming replies | 34eb3bcc, 6e7c5c14 | apps/web/src/routes/chat/tables.fixed-bugs-5.test.ts (also tables.test.ts) |
| 7 | Markdown note in the run intent not frozen (Hermes fingerprints the body; older start replayed changed) | 6e7c5c14 | covered: run-instructions.test.ts |
| 8 | Deleting a run's room left its team-room job (thread stayed in Threads); migration 0096 | 181fb8ff, 429b7aca | covered in that commit's tests (run-room-delete) |
| 9 | Spend by agent: long amount overflowed card; removed agent with nothing spent listed | 7bf7f87c | not testable: visual (list filter covered in-commit) |
| 10 | Phone menus ran off screen; re-picking the open note did not move focus | 7a01f200, f0e25f9d | apps/web/src/bold/room/menu-placement.fixed-bugs-5.test.ts (also menu-placement.test.ts) |
| 11 | Claude Code 2.1.311 print-mode notices marked steps failed; loss did not name the kind | 8dba4565 | apps/server/test/runtimes/coding-drivers-notices.fixed-bugs-5.test.ts (also coding-drivers-loss.test.ts) |
| 12 | Library table drag/select/resize bugs (stale range, focus, grip click saved, width floors) | 8223efae, 62a49e59, 0c3460ed, a18912f6 | not testable: needs e2e/visual (table-extras.test.ts covers part) |
| 13 | Deleted run room re-blocked work at every start (journal handles of pruned runs) and a duplicate attempt id was not failed closed | f6a3899e, 62a49e59 | covered: apps/server/test/orchestration/run-room-delete.test.ts |
| 14 | Hermes agents showed offline after restart (list before first gateway status), and a failed first read kept every list waiting | a28cf18d, 069db6c2 | covered: apps/server/test/hermes/live/live-port-agents.test.ts |
| 15 | Model change kept an effort the model does not list; custom Hermes effort showed as Default and Default could not unset it; bad stored effort failed the list | 31cd1f77 | apps/server/test/hermes/live/model-settings.fixed-bugs-5.test.ts; store part covered: coding-effort-migration.test.ts; UI part CodingAgent.test.tsx |
| 16 | Terminal ticket naming an agent fell back to a login shell; unavailable agent gave 500 | 9603ccee, c8994975 | covered: apps/server/test/terminal.test.ts |
| 17 | Bad stored speed was not read as none; ttft credited after run end; Claude ttft outside the run; whitespace counted as first token | 0151921d | apps/server/test/domain/run-speed.fixed-bugs-5.test.ts and run-speed-ttft.fixed-bugs-5.test.ts (also run-speed.test.ts) |
| 18 | One-to-one header showed a screen link for coding agents | 48bde504 | covered in-commit (web test) |
| 19 | Oracle command shown/stored unredacted and uncapped (token reached page, history, lead) | 3580eeca | apps/server/test/orchestration/check-command.fixed-bugs-5.test.ts |
| 20 | Oracle: unconfirmed steps did not make a pass stale; abandoned-before-check counted; exit verdict changed by late deadline/Stop; pid reuse signalled | 3580eeca, 38d2d1bd | covered: orchestration/checks.test.ts, runtimes/spawn-check.test.ts |
| 21 | Oracle UI: Run check did not wait for pending run, folder hidden when folded, waived note unprotected | 38d2d1bd | covered: CheckCard.test.tsx, protected.test.ts |

Counts: bugs found 21; already covered 12 (2, 4, 5, 7, 8, 13, 14, 16, 18, 20, 21 and the store/UI part of 15); new tests 8 files, 24 tests (rows 1, 6, 10, 11, 15, 17, 19); not testable 3 (3, 9, 12); open 0.

Not itemised: commits for features, release/CHANGELOG/TASKLOG, and design/brief commits (3.9.0, 3.11.0 base, 3.12.0 speed base, 3.13/3.14 server) were skipped by subject. Rows 4, 8, 18, 20, 21 were judged covered from the commit stat (tests added in the same commit), not re-read.

### New test files
- apps/server/test/runtimes/help-check.fixed-bugs-5.test.ts
- apps/server/test/domain/run-speed.fixed-bugs-5.test.ts
- apps/server/test/domain/run-speed-ttft.fixed-bugs-5.test.ts
- apps/server/test/runtimes/coding-drivers-notices.fixed-bugs-5.test.ts
- apps/server/test/hermes/live/model-settings.fixed-bugs-5.test.ts
- apps/server/test/orchestration/check-command.fixed-bugs-5.test.ts
- apps/web/src/bold/room/menu-placement.fixed-bugs-5.test.ts
- apps/web/src/routes/chat/tables.fixed-bugs-5.test.ts

### Bugs possibly still present
None: all new tests pass on today's code.

### Revert candidates
1. help-check.fixed-bugs-5: in apps/server/src/runtimes/coding/help-check.ts `helpMismatch`, change `!mine.every(...)` to `!mine.some(...)`.
2. help-check.fixed-bugs-5: in `entries`, drop the column-0 reset (`else if (/^\S/.test(line)) open = false`).
3. run-speed.fixed-bugs-5: in apps/server/src/domain/run-speed.ts `deriveSpeed`, change `ttft >= 0 ? ttft : null` to `ttft`.
4. run-speed.fixed-bugs-5: change `span >= MIN_SPAN_MS` to `span > 0`.
5. run-speed-ttft.fixed-bugs-5: in `applyCliTtft` delete the `if (!Number.isNaN(end) && first > end) return` line.
6. run-speed-ttft.fixed-bugs-5: remove the `!Number.isFinite(ttftMs) || ttftMs < 0` guard.
7. coding-drivers-notices.fixed-bugs-5: in apps/server/src/runtimes/coding/claude-schemas.ts's IGNORABLE_SYSTEM remove `'permission_denied'`.
8. model-settings.fixed-bugs-5: in apps/server/src/hermes/live/model-settings.ts `effortOf`, restore `typeof value === 'string' && value.trim() ? value.trim() : null` (drops non-strings).
9. model-settings.fixed-bugs-5: in `planWrites`, restore `if (prior.effort !== null)` for the unset on `effort === null`.
10. check-command.fixed-bugs-5: in apps/server/src/domain/orchestration/checks.ts `shownCommand`, cut first and redact after (`redact(joinCommand(argv).slice(0, maxChars))`) or drop `redact`.
11. menu-placement.fixed-bugs-5: in apps/web/src/bold/room/menu-placement.ts `menuBox`, return `left: anchor.right - width - anchor.left` (no clamp).
12. tables.fixed-bugs-5: in apps/web/src/routes/chat/tables.ts `cells`, remove `|\s*(>|[-*+]\s)` from the not-a-row regex, or `/`|\\\|/.test(line)`; or drop the `fence` tracking.

---

## Fixed bugs, slice 5 (commits aa894a13 .. 730ad7eb, 2026-10-27 .. 2026-11-02)

Most commits in this slice are features (helpers, votes, security unlock, Hermes updates, folders), releases, briefs, TASKLOG
and CSS. The table lists the corrective changes found in the commit messages and diffs (mostly the "review" commits).
Test paths are relative to the repo root; `new` = added by this worker (EG.5).

| # | bug | commit | test that pins it |
|---|---|---|---|
| 1 | An answer naming several numbers was guessed as a choice (vote reading) | aa894a13 / 71a1c3ae | apps/server/test/orchestration/helpers.test.ts (readChoice); new: apps/server/test/orchestration/votes-checks.fixed-bugs-5.test.ts (property) |
| 2 | An option like "Python 3" was read as the number 3, not as the exact option text | 71a1c3ae | helpers.test.ts; new: votes-checks.fixed-bugs-5.test.ts (properties: exact option wins, digit options) |
| 3 | Text quoted in a vote or audit prompt could close or open the quote markers (`<<<` / `>>>`) | 36e09b82 | new: votes-checks.fixed-bugs-5.test.ts (defang properties and wrapped-quote test) |
| 4 | The advisor's briefing printed the check command unredacted and uncapped | 71a1c3ae | new: votes-checks.fixed-bugs-5.test.ts (shownCommand redaction and cap) |
| 5 | Check runs were unbounded (now capped at 30, `check_limit`) | 71a1c3ae | apps/server/test/orchestration/checks.test.ts (check_limit) |
| 6 | Coding reserves were sized by the lead's steps alone, not with helpers and advisor | 71a1c3ae / 31912c40 | new: apps/server/test/orchestration/sizing.fixed-bugs-5.test.ts (effectiveSize property) |
| 7 | A vote no voter could answer held the step forever (paused voters) | 36e09b82 | new: apps/server/test/orchestration/auto-votes.fixed-bugs-5.test.ts |
| 8 | Results: editor frames were used only when no file part existed (files lost / double counted) | 36e09b82 | new: apps/server/test/domain/job-results.fixed-bugs-5.test.ts (also diffCounts property) |
| 9 | Both "no" answers of a step vote did not count together; a stopped step's vote stayed open; held steps were voted; person's stop waived while another stopped step still ran | 36e09b82 | not covered: needs the orchestration harness with several steps and a stop sequence (heavy); partly exercised by auto-helpers.test.ts |
| 10 | The tool check passed a pre-3.13 tool list lacking orch.check / orch.vote | 0627dbbc | apps/server/test/hermes/orchestration/lead.test.ts ("stale" list case) |
| 11 | Start a job cut a long prompt silently at 4,000 characters; limit counted in code points, not UTF-16 units | 0627dbbc / 19b6ad25 | apps/web/src/bold/BoldStartJob.test.tsx (3.13.2 cases cover the box); not testable cheaply: UTF-16 counting is inline in the component |
| 12 | Full-access coding agents' preflight refusal showed "could not be read" instead of the reason | 0627dbbc | apps/web/src/bold/BoldStartJob.test.tsx (added in that commit) |
| 13 | Usage chart highlighted two busiest days on a tie | 930280d7 | new: apps/web/src/bold/BoldUsageTaskFigure.fixed-bugs-5.test.tsx |
| 14 | Replay-time tests depended on the machine's time zone | bc4a9b77 | not testable: test-only fix |
| 15 | An advisor outside the allowed set / unknown stored value broke the coding agent list; an advisor must rank above the model | 74fda27e / 52ff65ea | new: packages/contract/test/coding-advisor.fixed-bugs-5.test.ts |
| 16 | A consult cut off with its run stayed "live"; hidden nodes got map lines; labels unreadable (3.14.1 review) | 2f79a8e3 / 0a605819 / 7f390f38 | existing: apps/server/test/orchestration/advisor-on-call.test.ts (server side); map drawing not testable: visual |
| 17 | An unlock by an unpaired caller was accepted | 2d2605a8 | new: apps/server/test/pairing-unlock.fixed-bugs-5.test.ts (service level; the route check is `unlock()===undefined`) |
| 18 | Unlock countdown used the browser's clock, fired twice, focus moved wrongly (3.14.2 review) | 9995e67c / dc7c3a83 | not testable here: web timing and focus; existing security-section tests |
| 19 | The accept route stored a plain sha256 of a body that may carry the security password | e75f33a8 | new: apps/server/test/hermes/http/settings-receipts.fixed-bugs-5.test.ts |
| 20 | Hidden files and links inside a folder were silently ignored by folder move/delete (now reported, never followed) | 2f0304da | delete + link: apps/server/test/http/knowledge-files.test.ts; new: apps/server/test/http/knowledge-folders.fixed-bugs-5.test.ts (move, hidden file on delete) |
| 21 | Update job: two quick starts both ran; a run from before a restart was forgotten; a check that did not run read as "nothing newer"; a throwing check during restart not retried | b214b83b / b073314b | apps/server/test/hermes/live/updates.test.ts (one test each) |
| 22 | Update outcome put a backup name containing shell characters into a copyable command | e15866ad | not testable: inline in BoldHermesUpdates.tsx (a regex in a template string); needs the whole update flow rendered |
| 23 | Update card wording: "the test passed" shown when none did; vanished test agent not falling back; progress announced every poll | e15866ad / 162ef2be | not testable: wording / a11y behaviour in a component |
| 24 | Settings checkboxes, security section theme and layout, 3.14.3 contrast (visual bugs) | 3d0b0a45 / 55b871d8 / c08fa980 | not testable: visual |
| 25 | Graph tab's Job map choice lost after visiting the Log tab; Results e2e date-dependent | e82085cf / 4ecd0266 | not testable: needs e2e |
| 26 | Phone log, step chips, Stop controls awaiting the wrong request, stuck card clock (3.14 / 3.15 UI review fixes) | c63a5aaf / 3ac87e58 / 626c3a9d / 791dd5ea | not testable: heavy UI timing; mutation-per-call behaviour needs the full screen |

Counts: bugs found 26 (rows 9, 16, 18, 22-26 each bundle several small review items); already covered by an existing test 7
(1, 2, 5, 10, 12, 20 partly, 21); new tests 9 files / 20 tests (rows 1-4, 6-8, 13, 15, 17, 19, 20); not testable 8
(11 partly, 14, 18, 22, 23, 24, 25, 26); open 2 (row 9 not pinned, row 16 map drawing).

Could not itemise: the large feature commits (aa894a13, 358931b1, 8f9423cf, 387820b9, f3fdc2a7, 9a06a3d5, 759a3db9,
c81db4eb) are feature work; only their review commits were mined for fixes. Many review commits bundle 5 to 10 UI
wording / focus items; those are grouped in rows 9, 18, 23 and 26.

### Revert candidates (production edit that re-introduces the bug, to check that the test bites)

| test file | edit |
|---|---|
| apps/server/test/orchestration/votes-checks.fixed-bugs-5.test.ts (exact option) | helpers-votes.ts `readChoice`: move the `exact` lookup after the number branch |
| same (several digits) | helpers-votes.ts `readChoice`: remove the `(text.match(/\d/g) ?? []).length === 1` condition |
| same (defang) | helpers-auto-votes.ts `defang`: return `text` unchanged |
| same (shownCommand) | checks.ts `shownCommand`: drop `redact(...)` (use `joinCommand(argv)`) |
| apps/server/test/orchestration/sizing.fixed-bugs-5.test.ts | helpers-config.ts `effectiveSize`: return `{ steps: o.max_steps, concurrent: o.max_concurrent_steps }` |
| apps/server/test/orchestration/auto-votes.fixed-bugs-5.test.ts | helpers-auto-votes.ts `autoVoteStep`: remove the `!canAnswer ||` term |
| apps/server/test/domain/job-results.fixed-bugs-5.test.ts | results.ts `jobResults`: wrap the editor-frame block back in `if (files.size === 0)` |
| apps/web/src/bold/BoldUsageTaskFigure.fixed-bugs-5.test.tsx | BoldUsageTaskFigure.tsx: `const busiest = max > 0 && total === max` |
| packages/contract/test/coding-advisor.fixed-bugs-5.test.ts | coding.ts `advisorChoicesFor`: use `>=` instead of `>` |
| apps/server/test/pairing-unlock.fixed-bugs-5.test.ts | pairing.ts `unlock`: use `this.sessionHash(cookie)` instead of `pairedSession` (unpaired cookie accepted) |
| apps/server/test/hermes/http/settings-receipts.fixed-bugs-5.test.ts | idempotency.ts: always `createHash('sha256')` (ignore `secretBody`), or remove `keyReceipts` from the accept route in http/settings.ts |
| apps/server/test/http/knowledge-folders.fixed-bugs-5.test.ts | vault-folders.ts `folderContents`: `continue` on names starting with "." (skip, do not report) |

### Bugs possibly still present

None: every new test passes on today's code.
