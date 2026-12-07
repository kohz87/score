# Fixed bugs 3: non-merge commits 941–1410 (2026-10-11 to 2026-10-18)

EG.3 of the engineering goals (docs/PLAN.md, EG): every bug that was fixed gets a test that would catch it coming back.
Range: `git log main --no-merges --reverse --format='%h %ad %s' --date=short | sed -n '941,1410p'` (470 commits).

**How to read it.** One row per distinct bug. "Test" is either an existing test that already pins it (path), a new
`*.fixed-bugs-3.test.ts` file from this task, or `not testable: <reason>`. Paths of existing tests were checked to exist
on this branch; where a fix commit's test has since moved, the current path is given.

**Totals.** Bugs itemised: 119 rows (rows 1–23 from the first pass; rows 24–118 itemise the former "row 24" block, the 7.7a/b/c
review rounds and audit fixes S4-001…S4-006, S5-001/003/004/006; row 119 is code that was later removed), plus 8 test-only
repairs and the Flow zoom fix listed below the table. Already covered by an existing test: 115 rows (17 of them also got a new
property test). New tests: 22 tests in 12 files, 21 of them verified by reverting (all but the trailing-bytes one). Row 17
(Claude deny rules) had no test of its own and got a new one. Not testable: 3 rows (11, 12, 119), plus the test-only repairs.
Open: 0. Bugs still present: 0.

**What I could not itemise, and why.** About 330 of the 470 commits are feature work, design documents, review reports,
plan/task-log entries, fixture refreshes and visual baselines. Rows 24–118 were itemised from the commit messages (which name
each review finding: W, X, Y, Z, AA–EE, FX–FT, F1–F2, S3/S4/S5) and from the test titles each fix commit added; each title was
looked up in today's tree (the files were split since, so the paths are today's). I read about 20 of those tests in full
(the property and example tests named in new rows, FU #2, FT #1, FY2 #14, receipts, AA3) and matched the rest by title; where one commit
fixed several findings in one behaviour they are one row. Commits whose only content is design text, briefs, task-log
entries or review reports were not counted. Test titles that no longer exist were checked individually: the classic-shell
Pause/Resume retry and "Message waits for rooms" tests of f02f51ed went with the classic shell (032dfb6f), so those two
behaviours are "not testable: code removed" (below the table).

| # | Bug | Commit | Test that pins it |
|---|---|---|---|
| 1 | Theme zip reader (preview) accepted a repeated file name (any letter case, folders included) that the server refuses | cd960e96 | `apps/web/src/themes/customizer/zip.test.ts`; new `zip.fixed-bugs-3.test.ts` |
| 2 | Zip reader accepted bytes after the end record (could hide a second end record) | cd960e96 | `apps/web/src/themes/customizer/zip.test.ts:147`; new `zip.fixed-bugs-3.test.ts` (the check now lives in `@score/contract`, so no revert) |
| 3 | Local zip headers could disagree with the central directory (swapped names, sizes) | cd960e96 | `apps/server/test/themes/zip-agreement.test.ts` |
| 4 | Device look reset did nothing when browser storage throws | 4c328b67 | `apps/web/src/themes/look-store.test.ts`; new `look-store.fixed-bugs-3.test.ts` |
| 5 | Host look reset did not reach devices that kept an override | e9dd9085 | `apps/web/src/themes/use-look.test.tsx`; new `look-store.fixed-bugs-3.test.ts` |
| 6 | Theme etag ignored asset bytes and licence files, and repeated after delete + reinstall | 28867680 | `apps/server/test/themes/store.test.ts`; new `store.fixed-bugs-3.test.ts` |
| 7 | Import `?replace=1` ignored If-Match (no 409 etag_mismatch on a stale etag) | 7e4d7963 | `apps/server/test/themes/routes-import.test.ts`; new `routes-import.fixed-bugs-3.test.ts` |
| 8 | Theme rules could restyle inside protected subtrees (approval text) by tag/attribute/position | 690f9c58 | `apps/web/src/themes/sanitise.test.ts`; new `sanitise.fixed-bugs-3.test.ts` |
| 9 | Agent glyph shapes could be erased or reshaped by a theme | 5acd2c1c | `apps/web/src/styles/protected.test.ts`; e2e `themes-protection.spec.ts` |
| 10 | Task drawer approval, add-coding-agent permission controls and password fields were not protected | 08510759 | `apps/web/src/styles/protected.test.ts` |
| 11 | Needs-you dot vanished when a theme left Now out of its menu | 81beb1ac | not testable: the code (`needsYouPath`, classic shell menu) was removed in 2aa55aa2 |
| 12 | Nav slot overflow of Now; boot-cache look dropped while the theme list loaded | 81beb1ac | not testable: visual / e2e layout |
| 13 | Compaction removed a dispatch witness, so a restart froze with journal_truncated | 967bbb19 | `apps/server/test/orchestration/admission.test.ts:331` |
| 14 | Claude Code / Codex activity after the terminal record did not take authority away | 932c9950 | `apps/server/test/runtimes/coding-drivers-loss.test.ts`; new `coding-drivers.fixed-bugs-3.test.ts` (2 tests) |
| 15 | `mcp_posts` was never pruned | 13c344e9 | `apps/server/test/hub/retention-aux.test.ts`; new `retention-aux.fixed-bugs-3.test.ts` |
| 16 | MCP errors dropped their HttpError details (etag, retryAfterSeconds) | 42a68044 | `apps/server/test/mcp/mcp-tools.test.ts` |
| 17 | Claude deny rules covered only Read and Edit, not Grep, Glob, Write, NotebookEdit | 4dd133da | new `coding-drivers.fixed-bugs-3.test.ts` |
| 18 | Storage inventory missed per-generation coding records | a8766c22 | `apps/server/test/workflows/storage.test.ts` |
| 19 | Equal-looking embedded images could be swapped or dropped when an agent rewrote a note | 7136b3d5 | `apps/server/test/knowledge/audit5-k-images.test.ts`; new `note-images.fixed-bugs-3.test.ts` (2 tests) |
| 20 | A late ingestion recharged a released coding reservation (S5-C01) | 5344cfdf | `apps/server/test/runtimes/coding-socket-budget.test.ts` |
| 21 | Coding event ingest keys of finished runs were never reclaimed (S4-007) | e3cb339e | `apps/server/test/hub/coding-key-retention.test.ts` |
| 22 | Contrast check skipped translucent `color-mix` (computed `color(srgb …/a)` not parsed) | 0e662fef | `apps/web/src/themes/color.test.ts`; new `color.fixed-bugs-3.test.ts` (2 tests) |
| 23 | Replacing an uploaded file at the same path was not seen as a change in the Customizer draft | 0e662fef | `apps/web/src/themes/customizer/draft.test.ts`; new `draft.fixed-bugs-3.test.ts` |
| 24 | Fix batch W3: a completed run whose process group was never proven gone counted as termination evidence | 0339883b | apps/server/test/orchestration/fix-h-recovery.test.ts ("fix-w 3") |
| 25 | X1/N5: an unreadable stat, or a child missing from the listing (fork race), was read as "the group is gone" | 48084389 | apps/server/test/runtimes/coding-proc.test.ts (N5 tests); apps/server/test/runtimes/coding-process-lifecycle.test.ts ("N5: an empty listing never overrides the kernel") |
| 26 | X2/N4: a recorded pid that was reused, or a replacement group that reused the number, vouched for a stranger and was signalled | 48084389 | apps/server/test/runtimes/coding-proc.test.ts (N4 tests) |
| 27 | X3: a pid reused between the scan and the signal was still signalled | 48084389 | apps/server/test/runtimes/coding-proc.test.ts ("X3") |
| 28 | X4: Stop reported `stopped` while a survivor lived, and an `unconfirmed` outcome was acknowledged | 48084389 | apps/server/test/orchestration/stop-recovery.test.ts ("X4"); apps/server/test/runtimes/coding-runtime-process-proof.test.ts ("X4") |
| 29 | Fix batch Y / AA4: the fallback signalled by numeric pid, so a reused pid could be hit (now pidfd-only, unavailable means unobservable) | 55d7bb3b, 90c153fe | apps/server/test/runtimes/coding-pidfd.test.ts; apps/server/test/runtimes/coding-proc.test.ts |
| 30 | Z1: a journal append could leave a short or torn record, or act before the record was on disk | b53ab0ee | apps/server/test/orchestration/journal-durability.test.ts (short write, no progress, fsync failure, torn tail, compaction) |
| 31 | Z2: journal and password-store locks were stale-file locks (stolen, or kept after the holder died); now kernel-held | b53ab0ee | apps/server/test/orchestration/journal-durability.test.ts ("SIGKILL releases"); apps/server/test/security-password-processes.test.ts |
| 32 | Z3: the fallback CLI outlived Score and could get its prompt before the process record existed | b53ab0ee | apps/server/test/runtimes/coding-pdeathsig.test.ts |
| 33 | AA1: a failed journal directory sync was never retried, so a new journal could vanish after a crash | 90c153fe | apps/server/test/orchestration/journal-durability.test.ts ("AA1") |
| 34 | AA2/EE2/EE4: the fallback ran a launcher script, a relative or bare PATH name, or the wrong npm layout instead of the verified native executable | 90c153fe, de438bf1 | apps/server/test/runtimes/coding-native-exec.test.ts |
| 35 | AA3: the execution journal could sit inside the Score home, so a backup or restore rewound its witnesses | 90c153fe | apps/server/test/journal-location.test.ts; new apps/server/test/journal-location.fixed-bugs-3.test.ts (2 tests: below the home refused, prefix-named sibling allowed) |
| 36 | AA5: the OS lock file kept wider permissions than 0600 | 90c153fe | apps/server/test/os-lock-mode.test.ts |
| 37 | EE1: the lock created its directory path before the ancestors were durable | de438bf1 | apps/server/test/os-lock-ancestors.test.ts |
| 38 | EE3: changing the journal root after a restore went unnoticed (no provenance outside the home) | de438bf1 | apps/server/test/journal-location.test.ts ("EE3"); apps/server/test/orchestration/journal.test.ts ("EE3") |
| 39 | S3-001: a Knowledge move could replace an existing destination (non-atomic rename) | 66f1eb77 | apps/server/test/knowledge/audit3-bb-atomic-rename.test.ts |
| 40 | S3-001 review: a dead rename helper failed its replacement's requests | 613feaa5 | apps/server/test/knowledge/audit3-bb-atomic-rename.test.ts ("a helper that dies is replaced") |
| 41 | S3-002: move recovery discarded its plan on a transient error | 66f1eb77 | apps/server/test/knowledge/audit3-bb-recovery-plan.test.ts |
| 42 | S3-003: move recovery rewrote links when the destination was not the moved file | 66f1eb77 | apps/server/test/knowledge/audit3-bb-recovery-proof.test.ts |
| 43 | S3-006 (batch CC): events dropped while a query was idle left the cache trusted until the next snapshot | 789df077 | apps/web/src/data/stream-resilience.test.ts |
| 44 | S3-004 (batch DD): a finished result that could not be saved was lost, or marked interrupted after a restart | ad0e3446 | apps/server/test/runtimes/coding-runtime-launches.test.ts ("S3-004") |
| 45 | S3-005 (DD): members whose first recording failed were never offered again | ad0e3446 | apps/server/test/runtimes/coding-process-lifecycle.test.ts ("S3-005") |
| 46 | v6-5 (DD): after the leader exited, a process reusing the group number was signalled or recorded | ad0e3446 | apps/server/test/runtimes/coding-process-lifecycle.test.ts ("v6-5") |
| 47 | 7.7a FX1 #1: unit cleanup depended on pipe EOF, so survivors holding the pipes kept the run open | e0d46651 | apps/server/test/runtimes/coding-supervisor-stops.test.ts ("review #1") |
| 48 | 7.7a FX1 #8: receipts could be partial or foreign and still count as proof (whole-file write, validating parser) | e0d46651, 0830978d | apps/server/test/runtimes/coding-supervisor-receipts.test.ts; new apps/server/test/runtimes/coding-verdicts.fixed-bugs-3.test.ts (property: missing field, other launch or generation is never present) |
| 49 | 7.7a FX1 #15: partial records and queued entries were not charged to the installation memory budget | e0d46651 | apps/server/test/runtimes/coding-socket-budget.test.ts ("review #15") |
| 50 | 7.7a FX3 #4: a witnessed turn could be sent again (new launch for it) | d29e7f93 | apps/server/test/orchestration/coding-journal-recovery.test.ts ("FX3 #4") |
| 51 | 7.7a FX3 #10: a confirmed copy did not carry the source journal, leaving inherited intents unreconcilable | d29e7f93 | apps/server/test/installation.test.ts ("FX3 #10") |
| 52 | 7.7a FX3 #11: a cutover was accepted after its destination witness was gone | d29e7f93 | apps/server/test/orchestration/journal-migration.test.ts ("FX3 #11") |
| 53 | 7.7a FX3 #12: reconciliation compared the sequence number, not the full state | d29e7f93 | apps/server/test/orchestration/coding-journal-recovery.test.ts ("FX3 #12") |
| 54 | 7.7a FX3 #16: after A to B to A a lost registry was rebuilt with B current | d29e7f93 | apps/server/test/installation.test.ts ("FX3 #16") |
| 55 | 7.7a FX2 #13: a success still pending at restart was promoted instead of interrupted | 781d446d | apps/server/test/runtimes/coding-runtime-launches.test.ts ("review #13") |
| 56 | 7.7a FX2 #3: a malformed Codex agent_message left the authority of the attempt intact | 781d446d | apps/server/test/runtimes/coding-drivers-verdicts.test.ts ("review #3") |
| 57 | 7.7a FX2 #7: a pending terminal record held unredacted free text on disk | 781d446d | apps/server/test/runtimes/coding-runtime-launches.test.ts ("review #7") |
| 58 | 7.7a FX2 #6: a fallback group whose database record was lost was not stopped from its journal identity | 781d446d | apps/server/test/runtimes/coding-units-runtime-fences.test.ts (re-review #6 reconciliation tests) |
| 59 | 7.7a FX4 #5: a fence raised while a unit started did not stop the release; disabled or unresolved backends skipped the barriers | 0830978d | apps/server/test/runtimes/coding-units-runtime-recovery.test.ts; apps/server/test/runtimes/coding-units-runtime-safeguards.test.ts ("#5") |
| 60 | 7.7a FX4 #9: recovery stopped a unit it had not verified | 0830978d | apps/server/test/runtimes/coding-units-runtime-recovery.test.ts ("#9") |
| 61 | 7.7a FX4 #14: the stop cause was saved after the stop frame was sent | 0830978d | apps/server/test/runtimes/coding-units-runtime-stops.test.ts ("#14") |
| 62 | 7.7a FX4 #8 (reader): an empty, truncated, foreign or wrong-kind receipt counted as proof; an unreadable manager identity as a changed incarnation | 0830978d | apps/server/test/runtimes/coding-units-runtime-safeguards.test.ts ("#8 reader") |
| 63 | 7.7a FY1 #3: Codex loss was not sticky: a later turn in the same stream was authoritative again | 5178ee38 | apps/server/test/runtimes/coding-drivers-verdicts.test.ts ("loss is sticky") |
| 64 | 7.7a FY1 #15: retained commentary and remembered call ids grew without limit | 5178ee38 | apps/server/test/runtimes/coding-retained.test.ts ("#15") |
| 65 | 7.7a FY2 #14: a stop cause was not journaled first, and a later cause could win | 01e8a7d3 | apps/server/test/orchestration/coding-journal-stops.test.ts ("FY2 #14") |
| 66 | 7.7a FY2 #8: a waived launch was not settled for good or did not survive compaction | 01e8a7d3 | apps/server/test/orchestration/coding-journal-stops.test.ts ("FY2 #8") |
| 67 | 7.7a FY2 #2/#10: a copy inherited a live source unit or pending admission as work it owned | 01e8a7d3 | apps/server/test/installation.test.ts ("FY2 #2/#10") |
| 68 | 7.7a FZ1 #1: a rejected recognised Codex record did not take the attempt's authority (terminal and later ones too) | b222d55b | apps/server/test/runtimes/coding-drivers-verdicts.test.ts ("#1: any rejected recognised Codex record") |
| 69 | 7.7a FZ1 #18: ids, tool details and candidate replies from the CLIs were unbounded | b222d55b | apps/server/test/runtimes/coding-drivers-verdicts.test.ts ("#18"); apps/server/test/runtimes/coding-retained.test.ts |
| 70 | 7.7a FZ1 #9: a final stdout line without a newline, or an oversize record, was parsed or ignored as if the stream were complete | b222d55b | apps/server/test/runtimes/coding-process-streams.test.ts ("#9") |
| 71 | 7.7a FZ1 #6: a process row the installation does not own was signalled in recovery or by the reaper | 1ebf1ccf | apps/server/test/runtimes/coding-runtime-fallback.test.ts ("#6") |
| 72 | 7.7a FZ2 #10: an ack-end that was queued but never delivered counted as a normal end | 47f9729d | apps/server/test/runtimes/coding-socket-lifecycle.test.ts ("re-review 2 #10") |
| 73 | 7.7a FZ2 #17: Score-side stops were not reported to the hook before the frame went out | 47f9729d | apps/server/test/runtimes/coding-socket-lifecycle.test.ts ("re-review 2 #17") |
| 74 | 7.7a FZ2 #18: a run was charged less than its parser really retained | 47f9729d | apps/server/test/runtimes/coding-socket-budget.test.ts ("re-review 2 #18") |
| 75 | 7.7a FZ2: unconsumed backpressure output was dropped, or the closure not marked ineligible | 47f9729d | apps/server/test/runtimes/coding-supervisor-stops.test.ts ("backpressure") |
| 76 | 7.7a FW #2: the capability marker was not durable before a unit launch, so a restart could fall back; the environment could force the fallback in production | b12adbf9 | apps/server/test/runtimes/coding-units-runtime-fences.test.ts ("FW #2") |
| 77 | 7.7a FW #4: an absent unit counted as a clean exit without the supervisor's final receipt | 0c03183f | apps/server/test/runtimes/coding-units-runtime-supervision.test.ts ("FW #4") |
| 78 | 7.7a FW #5: unknown or rejected driver records (Codex, Claude Code, Antigravity) were not loss | 1bb82138 | apps/server/test/runtimes/coding-drivers-loss.test.ts ("FW #5"); apps/server/test/runtimes/coding-runtime-outcomes.test.ts |
| 79 | 7.7a FW #6: a credential in a CLI field was cut through, leaving its prefix (cap cut, quote, registered key) | cba6fbca, da8dba9e, f468351d | apps/server/test/runtimes/coding-retained.test.ts ("FW #6", "FV #3") |
| 80 | 7.7a FW #7: a pipe destroyed because a descendant held it open counted as a complete stream | a0df988e | apps/server/test/runtimes/coding-process-streams.test.ts ("FW #7") |
| 81 | 7.7a FW #8: the installation budget did not charge translator details or the result awaiting delivery | fdeea66f | apps/server/test/runtimes/coding-units-runtime-supervision.test.ts ("FW #8") |
| 82 | 7.7a FW #9: the projection overwrote an adopted stop cause; foreign or unreadable stop receipts were accepted | 9ec1ad78, 91847ca1 | apps/server/test/runtimes/coding-units-runtime-supervision.test.ts ("FW #9") |
| 83 | 7.7a FV #1: a confirmed copy, a missing or truncated journal read as a fresh start instead of freezing until reset-history | affe181a | apps/server/test/execution-freeze-copy.test.ts; apps/server/test/execution-freeze-journal-fence.test.ts |
| 84 | 7.7a FV #2: a capability marker or final receipt counted without a directory sync | da8dba9e | apps/server/test/runtimes/coding-supervisor-receipts.test.ts ("FV #2"); apps/server/test/runtimes/coding-units-runtime-fences.test.ts ("FV #2") |
| 85 | 7.7a FV #3: unvalidated records were ignorable; an adopted stop cause did not disqualify completion; a refusal behind an unreadable record was retried | f468351d | apps/server/test/runtimes/coding-drivers-loss.test.ts ("FV #3"); apps/server/test/runtimes/coding-runtime-process-proof.test.ts ("FV #3") |
| 86 | 7.7a: Claude Code's `commands_changed` notice was loss, so every real read-only turn failed | c485553a | apps/server/test/runtimes/coding-drivers-verdicts.test.ts ("a real Claude Code read-only turn") |
| 87 | 7.7a FU #1: an absent unit counted as clean under a replaced manager | cd7b3166 | apps/server/test/runtimes/coding-units-runtime-supervision.test.ts ("FU #1") |
| 88 | 7.7a FU #2: any error message mentioning a retry was treated as the harmless retry notice | cd7b3166 | apps/server/test/runtimes/coding-drivers-loss.test.ts ("FU #2"); new apps/server/test/runtimes/coding-verdicts.fixed-bugs-3.test.ts (property: anchored form with 1 <= n <= m only) |
| 89 | 7.7a FU #8: stderr diagnostics and commentary kept by the handlers were not charged to the budget | cd7b3166 | apps/server/test/runtimes/coding-socket-budget.test.ts ("FU #8") |
| 90 | 7.7a FU #3 (3feebfda): a frozen home still sent executions, Stops and chat replies at the outgoing boundaries | 3feebfda | apps/server/test/hermes/live-port-freeze.test.ts; apps/server/test/hermes/live/gateway/recovery-cancellation.test.ts; apps/server/test/http/routing-dispatch.test.ts |
| 91 | 7.7a FU #3-#6 (1f3a326f): a restored older database forgot a freeze the journal remembered; an unreadable journal or a pre-reset backup was not frozen; a copy inherited reset records | 1f3a326f | apps/server/test/execution-freeze-journal-fence.test.ts; apps/server/test/execution-freeze-history-reset.test.ts; apps/server/test/execution-freeze-copy.test.ts |
| 92 | 7.7a FT #1: a second terminal replaced a failed one, or a success followed a failure, and the attempt stayed authoritative | daa79ac1 | apps/server/test/runtimes/coding-drivers-loss.test.ts ("FT #1"); apps/server/test/runtimes/coding-units-runtime-turns.test.ts ("FT #1"); new apps/server/test/runtimes/coding-verdicts.fixed-bugs-3.test.ts (2 property tests) |
| 93 | 7.7a FT #2: a pre-reset backup still holding execution state adopted the reset generation | 7baa143c | apps/server/test/execution-freeze-history-reset.test.ts ("FT #2") |
| 94 | 7.7a FT #3: reset-history did not hold the real home lock for its whole duration | 615a086f | apps/server/test/scripts/score-installation.test.ts |
| 95 | 7.7a FT #4: reset left active replies, live run rows, approvals and approval deliveries alive | a5ca3d83 | apps/server/test/execution-freeze-history-reset.test.ts ("FT #4"); apps/server/test/http/routing-dispatch.test.ts ("FT #4") |
| 96 | 7.7a FT #5: the freeze did not guard bridge leasing, routine and task starts, or live coding Stops | b39c05e3, 92f4eb58 | apps/server/test/hermes/bridge/decisions.test.ts; apps/server/test/hermes/live-port-freeze.test.ts ("FT #5"); apps/server/test/runtimes/coding-socket-lifecycle.test.ts ("FT #5") |
| 97 | 7.7a FT #6: a journal that vanished while running thawed the freeze; a truncated older attempt generation matched by id | b1d1ec7f | apps/server/test/execution-freeze-journal-fence.test.ts ("FT #6") |
| 98 | 7.7a verification: the freeze predicate failed inside a caller transaction; loss was not latched; reset left gateway approvals answerable; frozen runs this Score started could not be stopped | 826669f9 | apps/server/test/execution-freeze-history-reset.test.ts; apps/server/test/execution-freeze-journal-fence.test.ts; apps/server/test/runtimes/coding-units-runtime-supervision.test.ts ("decision 74") |
| 99 | 7.7b-2 #0: beginSend and the release decision used different admission rules | 66bbf5d5 | apps/server/test/orchestration/coding-workers-admission.test.ts |
| 100 | 7.7b-2 #0b / F1 #3: a `go` after the absolute expiry spawned (including after the receipt's fsyncs ran past it) | 81e36393, ab136b95 | apps/server/test/runtimes/coding-supervisor-receipts.test.ts ("7.7b-2 0b", "7.7b-F1 #3") |
| 101 | 7.7b-2 #0c: owed Stops for owned, connected coding runs were not delivered while frozen | 2a232988 | apps/server/test/orchestration/coding-workers-stops.test.ts |
| 102 | 7.7b F1 #1: release read spend from stale facts (committed terminal runs, unaccepted unknown cost) | b24e9bf8 | apps/server/test/orchestration/coding-workers-f1-release-spend.test.ts |
| 103 | 7.7b F1 #2: a Git worktree did not bind the main checkout's CLI project config | 4485816b | apps/server/test/orchestration/coding-workers-f1-worktrees.test.ts |
| 104 | 7.7b F1 #4/#5, F2 #3: a remap was judged against the wrong settings; rejecting a renewed gate left the attempt open; steps lost their own policy mapping | 978e7dfc, e7ca869c | apps/server/test/orchestration/coding-workers-f1-remap.test.ts |
| 105 | 7.7b F1 #6: an interrupted run with no launch request closed as a readiness refusal instead of a restart | 62d7a508 | apps/server/test/orchestration/coding-workers-restart.test.ts ("F1 #6") |
| 106 | 7.7b F1 #7, F2 #4/#5: coding inventory spent the control reserve; limit changes reserved twice | 816cbbc8, 85f7eb62, b213c240 | apps/server/test/orchestration/coding-workers-f1-reserve.test.ts |
| 107 | 7.7b F2 #1: proven-unsent attempts counted as unknown-cost spend | c81d8814, 5b160851 | apps/server/test/orchestration/coding-workers-f1-release-spend.test.ts |
| 108 | 7.7b F2 #2: Git pointers were read through symlinks and hard links, opening a CLI config file | 7f178d5b, 5b160851 | apps/server/test/runtimes/worker-sources.test.ts |
| 109 | S4-001: leaving mid-refresh did not fence buffered events; a failed reopen published success | 5ef28517 | apps/web/src/data/stream-resilience.test.ts ("S4-001") |
| 110 | S4-005: the coding socket kept half-open and rejected peers past the hello deadline | c25cb928 | apps/server/test/runtimes/coding-socket-rejected-hellos.test.ts |
| 111 | S4-006 and S5-006: Check again did not rebind a failed supervisor listener; close() during an in-flight bind left a listener | 018a974b, 9de67d4c | apps/server/test/runtimes/coding-units-runtime-backend.test.ts |
| 112 | S4-C01: concurrent same-turn admission started two runs | a209e1d9 | apps/server/test/runtimes/coding-units-runtime-backend.test.ts ("two concurrent same-turn startRun") |
| 113 | S4-002: the legacy move plan was migrated before the copy was durable | 665cd055 | apps/server/test/knowledge/audit4-b-plan.test.ts |
| 114 | S4-003: notes in Git-ignored paths failed to save or were forced into Git; history status not reported | 6867bbef | apps/server/test/knowledge/audit4-b-ignored.test.ts; apps/web/src/routes/knowledge/knowledge-history.test.tsx |
| 115 | S4 (4a3cdfcb): a share did not own its images, so they vanished with the note | 4a3cdfcb | apps/server/test/http/shares.test.ts; apps/server/test/share-media-migration.test.ts |
| 116 | S5-001: a stale PATCH turned a fresh downgrade back into full permission without a password | a915e79a | apps/server/test/runtimes/coding-runtime-agents.test.ts ("audit5 S5-001") |
| 117 | S5-003/S5-004: no-git or broken repos were reported as versioned; a failed commit was not retried on an unchanged save | 69e10ee1 | apps/server/test/knowledge/audit5-k-history.test.ts; apps/web/src/routes/knowledge/knowledge-history.test.tsx |
| 118 | S5-005: documents, uploads and zip imports ignored the note history policy | f9369a92 | apps/server/test/http/knowledge-audit5-k.test.ts |
| 119 | Copy retirement (FY2 #2, FZ3 #4 #6 #13 #14, FW #1 #3): the automatic retirement of inherited intents | de88dc2e, 6d7385f2, ce045074 | not testable: the code was removed by FV #1 (affe181a); a copy now freezes (rows above) |

Also seen, not counted as product bugs: test-only repairs (stale fixture, flaky wait, hard-coded version, uptime-
dependent lock test, wrong e2e label: c7a89305, 1f69e0c8, 485e0f82, 7d22166b, 9aaa4198, d9cfa4a7, e5347398)
and the Flow wheel-zoom listener (c6baa40e, covered by its e2e). Those are "not testable: test-only" and are not counted in the totals.
Re-checked (were open): the stale drafts in the team editors (8.9 #4, f02f51ed) are pinned by
`apps/web/src/routes/team/CodingAgent-access.test.tsx` ("Cancel drops the drafts and the typed password"); its Pause/Resume
retry and "Message waits for rooms" parts were classic-shell code removed in 032dfb6f, so not testable (code removed). The Customizer
save-while-editing ordering (`afterSave`, 0e662fef) is pinned by `apps/web/src/themes/customizer/draft.test.ts`
("edits made while a save was out stay, and stay unsaved", "a new address is followed even when the draft changed meanwhile"), which I read.

## Verified by reverting
Each production line was put back to its buggy form, the new test run and seen failing, then restored with
`git checkout -- <file>` (`git status` shows no production change).

| Reverted code | New test that failed |
|---|---|
| web `customizer/zip.ts` duplicate-name check removed | `zip.fixed-bugs-3.test.ts` |
| web `look-store.ts` `writeDeviceOverride` no longer sets state first | `look-store.fixed-bugs-3.test.ts` (2 tests) |
| web `look-store.ts` generation change no longer drops the device | `look-store.fixed-bugs-3.test.ts` |
| web `sanitise.ts` guard not appended | `sanitise.fixed-bugs-3.test.ts` |
| web `color.ts` computed colour forms not parsed | `color.fixed-bugs-3.test.ts` |
| web `draft.ts` uploads compared by path only | `draft.fixed-bugs-3.test.ts` |
| server `retention-aux.ts` mcp_posts delete removed | `retention-aux.fixed-bugs-3.test.ts` |
| server `claude-parser.ts` post-result loss check removed | `coding-drivers.fixed-bugs-3.test.ts` |
| server `codex-parser.ts` post-turn loss check removed | `coding-drivers.fixed-bugs-3.test.ts` |
| server `claude-driver.ts` deny tools back to Read, Edit | `coding-drivers.fixed-bugs-3.test.ts` |
| server `store-types.ts` etag without revision | `store.fixed-bugs-3.test.ts` |
| server `http/themes.ts` If-Match check disabled | `routes-import.fixed-bugs-3.test.ts` |
| server `note-images.ts` unnumbered placeholders | `note-images.fixed-bugs-3.test.ts` (2 tests) |
| server `codex-helpers.ts` retry-notice regex unanchored | `coding-verdicts.fixed-bugs-3.test.ts` (retry notice) |
| server `codex-parser.ts` second-terminal check disabled | `coding-verdicts.fixed-bugs-3.test.ts` (2 tests: failed terminal, second terminal) |
| server `supervisor-receipts.mjs` launch/generation checks removed | `coding-verdicts.fixed-bugs-3.test.ts` (receipts) |
| server `journal-location.ts` prefix match without the path separator | `journal-location.fixed-bugs-3.test.ts` (sibling) |
| server `journal-location.ts` the home itself no longer refused | `journal-location.fixed-bugs-3.test.ts` (below the home) |

18 reverts, 21 tests failing in total (every new test except the trailing-bytes one, whose code is in packages/contract). The last 5 reverts are this round's.

## Bugs found still present
None. Every new test passes on today's code.

## Open questions
- None blocking. `packages/contract/test/fast-check-seed.ts` was fixed by the lead (typecheck passes).
- Rows 24–118 are matched to tests by the titles the fix commits added; a later pass could read each body against its finding.
