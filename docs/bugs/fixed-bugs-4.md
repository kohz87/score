# Fixed bugs, 2026-10-18 to 2026-10-25 (EG.4: commits 1411–1880)

Owner, 2026-12-07: "turn every bug we've ever fixed into a property test". This file lists the bug fixes in the non-merge
commits 1411 to 1880 of `git log main --no-merges --reverse` (470 commits, 2026-10-18 `9ff55756` to 2026-10-25 `4a7e7d6e`),
and for each one the test that pins it: an existing test, a new test, or the reason none can exist.

**How to read the table.** One row is one bug (fixes in the same commit to the same behaviour are one row; a commit that names
several fixes has several rows). The last column starts with the status: *covered* (an existing test already pins it; the path is
the file), *new* (this task wrote the test), *covered + new* (an existing test pins it and a property test was added), or
*not testable: reason*. Paths are repo-relative. For *covered* rows the file was found by searching HEAD for the scenario; where the
note says "located by search; assertion not re-read" I matched the scenario by name and did not re-read the assertion. A
fix commit's own test often no longer exists at its old path (suites were split, and the classic shell, pet packs and the room
stage were removed), so every cited path was checked to exist at HEAD.

## Totals

- Bugs found: **130**
- Already covered by an existing test: **110** (of which 91 need nothing more, 19 also got a new property test)
- Pinned by a new test: **23** rows (15 new test files, 90 tests; 4 rows had no test before)
- Not testable: **12** (feature removed, or purely visual)
- Open (a bug with no test and none written): **4**
- Bugs found still present on today's code: **0** (every new test passes on HEAD; no production file was changed)

## What I did not count as a bug, and what I could not itemise
- **Excluded, 100+ commits:** features and their build/continuation commits, refactors and splits, TASKLOG, PLAN, DECISIONS,
  briefs and release commits, contract fixtures, regenerated baselines, README/USER-GUIDE text, lint/format/typing follow-ups, and
  repository tooling (`codex-task.sh`: SIGPIPE, e2e port, `CODEX_BASE`). Wording and style preferences are also out
  (the cluttered Limits card, the soft pet shadow).
- **Excluded as test-only fixes (not product bugs):** e2e and screenshot flakes `c19f7f48` `15217089` `757ac6df` `68556838`
  `46263bb3` `b47d3084` `7300fac6` `b30db782` `d06b2581` `cff196c6` `c5f80883` `69b17d23` `565a9283` `2fbbe333` `9c22db7a`
  `3d65fa0f` `e13d303a` `06746152` `caf316c9` `bf87539c` `9bd4845a` `10cf68dc` `140a41f2` `5a529d21`.
- **Could not itemise further:** the fix-round commits of 11.4a/b/c/d, 11.5, 11.6b, 11.7, 11.8c, 11.9a/b/d, 11.10a/b/c/d have
  empty bodies and the TASKLOG records their findings only as counts or the subject's own parenthesised list, so each is one
  row per commit group worded as the subject words it. The findings of 11.1b, 11.1c, 11.1d, 11.2, 11.6a and 11.8a are itemised
  from their TASKLOG review entries (rejected findings are not bugs and are left out).
- **Grouped on purpose:** the fixes to features removed in `77760a86`/`c8f43338` (pet packs, portraits, room stage) are grouped in two rows each with their commits, since none can be tested any more; each commit named is its own small fix.
- **Beyond my range:** my new runs-on tests also exercise Docker mount normalisation, `--volumes-from` and the loopback spellings
  added in later commits (11.12a, decision 121 review). They pass; those later fixes belong to another task's inventory.

## Table

| # | bug | commit(s) | test that pins it |
|---|---|---|---|
| 1 | Watch's approval bar and the run acknowledgement labels had no `data-protected`, so a theme could hide them | `9ff55756` | covered: `apps/web/src/styles/protected.test.ts`, `apps/web/src/themes/sanitise.test.ts` |
| 2 | The Settings link, the command palette and its Reset look entry could be hidden by a theme | `22d8cb9b` | covered: `apps/web/src/styles/protected.test.ts`, `e2e/themes-protection-surfaces.spec.ts`, `e2e/themes-protection-way-back.spec.ts` — Carried to the new shell: the way-back e2e runs on /b (Settings button, Ctrl+K palette, Reset look). The classic TopBar/MainNav/NavDrawer/CommandPalette are gone. |
| 3 | A theme that dragged the top bar over the page buried the now-protected Settings link under the approval cards | `f77febce` | covered: `apps/web/src/styles/protected.test.ts`, `e2e/themes-protection-way-back.spec.ts` — Carried to the new shell: the e2e hides `.gear`, `.icon-btn`, Settings and `.bold-tabbar` buttons on /b. The classic TopBar/NavDrawer are gone. |
| 4 | The guard measured only some colours, did not enforce AA, and let a colour it could not measure pass | `c5713d9d` | covered + new: `apps/web/src/themes/contrast.test.ts`, `apps/web/src/themes/guard.test.ts`, `apps/web/src/themes/color.test.ts`, `apps/web/src/themes/color.fixed-bugs-4.test.ts`, `apps/web/src/themes/contrast.fixed-bugs-4.test.ts` — New: worst case over gradient stops and pictures, unknown backgrounds null (contrast.fixed-bugs-4); every computed colour form reads or is null (color.fixed-bugs-4). |
| 5 | A theme's motion could hide a decision after the checks ran; no re-check on hover, focus or animation end; no check at the moment of decision | `78ad4447` | covered: `apps/web/src/themes/guard.test.ts`, `apps/web/src/themes/sanitise.test.ts` |
| 6 | The raised menu button sat above the menu drawer's backdrop | `b509d937` | not testable: visual: only the layout-nav-launcher-open baseline shows it |
| 7 | The guard flagged Score's own sticky composer and a list measuring itself as 'covered'/overlapping (false positives) | `6d1ba2e4` | covered: `apps/web/src/themes/guard.measure.test.ts` |
| 8 | 'Off screen' and 'covered' fired for content below the fold or scrolled out of its pane (switched a shipped theme off) | `0e45c060` | covered: `apps/web/src/themes/guard.measure.test.ts` |
| 9 | Visual-only theme CSS: the allowlist was not shared by browser and server (gate finding H1 #1, decision 102) | `0d5cb228` | covered: `apps/server/test/themes/css-allowlist.test.ts`, `apps/web/src/themes/sanitise-allowlist.test.ts`, `apps/web/src/themes/sanitise.test.ts` |
| 10 | Protected surfaces took a theme's typography and a translucent background | `2944a76e` | covered: `apps/web/src/styles/protected.test.ts`, `apps/web/src/themes/engine.test.ts` |
| 11 | A decision (add-coding-agent form, task drawer request, consent surfaces) was not vetted as a whole; a decision with no protected child skipped its fields; surfaces were unvetted before the theme list arrived | `e0d83471` `18d7546e` `b1f8a386` `f416dd52` | covered: `apps/web/src/themes/guard-decision.test.ts`, `apps/web/src/styles/protected.test.ts`, `apps/web/src/themes/guard.test.ts`, `e2e/themes-decisions.spec.ts` |
| 12 | The guard compared clipping and painted hits to nothing real (no no-theme baseline); page pictures did not count | `a016dfb2` | covered: `apps/web/src/themes/guard.measure.test.ts` |
| 13 | The chat-first view had no palette or protected way back; the bar showed for built-in themes too | `9ee1dab4` `3fafc594` `aec606df` | not testable: the chat-first view (UserShell) and its palette were removed in 11.11b |
| 14 | Type-scale tokens were unbounded and any small overlay was exempt from the guard | `938294a7` | covered: `apps/web/src/themes/guard.measure.test.ts` |
| 15 | Dark mode: the Start plan button drew white on a near-white ink (1.1:1) and the Customizer measured it wrongly (false warning) | `852346c2` | covered: `apps/web/src/themes/customizer/checks.test.ts` |
| 16 | Highlight pseudo-elements (`::selection`, `::highlight`) were not refused by the shared allowlist | `a12b7ee9` | covered: `apps/server/test/themes/css-pseudo.test.ts`, `apps/web/src/themes/sanitise-allowlist.test.ts` |
| 17 | Bare glyphs had no contrasting plate, Needs-you dots no ink edge, and the guard did not measure non-text contrast | `8e78a355` | covered: `apps/web/src/components/glyph-plate.test.ts`, `apps/web/src/themes/guard.measure.test.ts` |
| 18 | Menu labels made of invisible characters passed; Settings had no trusted accessible name or fallback label | `b3f9ce9e` `293e62c6` | covered: `apps/web/src/themes/layout.test.ts` — The label check lives in themes/layout.ts; MainNav/NavDrawer/CommandPalette were removed in 11.11b. |
| 19 | A theme font aimed at a decision's field could draw blank glyphs while the box and contrast looked normal | `e984fb24` | covered: `apps/web/src/themes/guard-decision.test.ts` |
| 20 | The Customizer's Settings link (also in its error state) was not protected, and Ctrl+K did not open the palette there | `31028f28` `1cfa856d` | covered: `apps/web/src/styles/protected.test.ts` — The Customizer back link (`CustomizerBar`, marker `cz-back`) is on the protected list; the Ctrl+K half lived in WayBackPalette, removed in 11.11b. |
| 21 | A reset made on the page lost to a late theme list; the chat-first way back waited for the list | `bf9d2c1d` | covered: `apps/web/src/themes/use-look.test.tsx`, `e2e/themes-way-back.spec.ts` — The late-theme-list half is pinned; the chat-first way back (UserShell) was removed in 11.11b. |
| 22 | The host reset generation did not clear the device's light/dark choice | `140f7d3d` | covered: `apps/web/src/themes/use-look.test.tsx` |
| 23 | The Customizer preview measured contrast against the wrong background | `05c8aa79` | covered: `apps/web/src/routes/customizer/PreviewFrame.test.tsx` |
| 24 | Theme-protection on the new shell: the Needs-you ring only lit while a run said `waiting_for_approval`, so an open approval looked like 'working' | `94a94cc9` | covered: `e2e/bold-protection.spec.ts` — Found while writing the e2e; the e2e is the pin. |
| 25 | New-shell themes: contrast fallback missed the bold tokens, lost to order not specificity, light ink on a white approval bar, ring read the wrong ink, strip did not fold | `5fe3cb59` `e3a4d3ab` `48588d8d` `c28b7f1b` `1dd60468` | covered: `apps/web/src/bold/bold-theme.test.ts`, `apps/web/src/styles/protected.test.ts`, `apps/web/src/bold/BoldScreen-approvals.test.tsx` |
| 26 | A zip entry could be renamed by an Info-ZIP Unicode path extra field, so the previewing and installing readers saw different names | `e76a6f45` | covered + new: `apps/server/test/themes/zip-agreement.test.ts`, `packages/contract/test/theme-package.fixed-bugs-4.test.ts` — New: property over extra-field records (any position, truncation). |
| 27 | A theme's replace, delete or id reclaim was allowed while its swap note was unsettled | `bbe46dc5` | covered: `apps/server/test/themes/store-swap-removal.test.ts`, `apps/server/test/themes/store-swap-id-move.test.ts`, `apps/server/test/themes/store-swap-replacement.test.ts`, `apps/server/test/themes/routes-recovery.test.ts` |
| 28 | Package reads of an id with an unsettled note did not answer 409 `theme_recovering` | `7bb49271` | covered: `apps/server/test/themes/routes-recovery.test.ts` |
| 29 | A theme import answered with stale data instead of the committed ThemeDetail | `e8034795` | covered: `apps/server/test/themes/routes-import.test.ts` |
| 30 | Browser and server read theme packages with different rules (no shared rule set or corpus) | `dd6bf9ff` | covered: `apps/server/test/themes/package-corpus.test.ts`, `apps/web/src/themes/customizer/package-corpus.test.ts` |
| 31 | Folder metadata entries and asset references were judged differently by the two readers (asset references now read as CSS by one function) | `346be328` | covered + new: `packages/contract/test/theme-css-assets.test.ts`, `apps/server/test/themes/css-check.test.ts`, `packages/contract/test/theme-package.fixed-bugs-4.test.ts` — New: a file marked as a folder is refused (property), and `url(asset:…)` forms. |
| 32 | A save with files was checked as compressed and falsely rejected as a zip bomb | `84bfdaa0` | covered + new: `apps/server/test/themes/routes-custom-saves.test.ts`, `packages/contract/test/theme-package.fixed-bugs-4.test.ts` — New: `tooWellCompressed` boundary properties (stored data is never a bomb). |
| 33 | Theme file URLs were not bound to the package revision, so a stale file could be served | `a9beb90a` `a4fd455e` | covered: `apps/server/test/themes/routes-revisions-events.test.ts`, `apps/server/test/themes/css-check.test.ts` |
| 34 | A revision was accepted only as a hex digest; any URL-safe token must be one | `804c431b` | covered + new: `apps/server/test/themes/routes-revisions-events.test.ts`, `packages/contract/test/themes.fixed-bugs-4.test.ts` — New: `ThemeRevSchema` property. |
| 35 | Replacing the theme a draft was opened from did not report the usual conflict when a file read found it changed | `b3a44b26` | covered: `apps/web/src/themes/customizer/save.test.ts` |
| 36 | Built-in id lookups used a plain object, so `constructor` and `__proto__` found inherited properties | `e52e69fd` | covered + new: `apps/server/test/themes/store.test.ts`, `apps/server/test/themes/builtin.fixed-bugs-4.test.ts` — New: every inherited property name and random ids. |
| 37 | The server inflater did not consume the whole compressed extent, so the two readers disagreed on trailing bytes | `acd26a2f` `55d89df4` | covered: `apps/server/test/themes/zip-agreement.test.ts`, `apps/server/test/themes/package-corpus.test.ts` |
| 38 | An asset path could pass through a symlink on any step | `1d4bf1e3` | covered: `apps/server/test/themes/store.test.ts`, `apps/server/test/themes/routes-access-assets.test.ts` |
| 39 | Theme delete was not journaled, the asset route answered without a row, and orphan theme folders were never swept | `86bdf30a` | covered: `apps/server/test/themes/store-swap-removal.test.ts` |
| 40 | Staged files and folders were not fsynced, swap notes and rows committed at a weaker sync, the old folder deleted too early; rollbacks did not sync the restored folder before erasing the note | `bb5350b7` `1cfa856d` | covered: `apps/server/test/themes/store-durability.test.ts` |
| 41 | Saving or replacing the theme in use did not emit `look.changed` | `463693db` | covered: `apps/server/test/themes/routes-revisions-events.test.ts`, `apps/server/test/themes/routes-export-look-builtins.test.ts` |
| 42 | Save as new did not adopt the new name and address and stayed 'unsaved' | `30dc51d5` | covered: `apps/web/src/themes/customizer/draft.test.ts` |
| 43 | The install preview's Replace was not conditional on the theme version it showed | `49e18f95` | covered: `e2e/customizer-package-versions.spec.ts` |
| 44 | The Customizer lost the files and licences of the version it opened, so Save as new and Export failed after a conflict | `2e6332ce` | covered: `apps/web/src/themes/customizer/save.test.ts` |
| 45 | PUT /api/themes/:id did not keep or add assets and licence files; the Customizer saved no pictures or fonts | `73dfd0d0` | covered: `apps/server/test/themes/routes-custom-saves.test.ts`, `apps/web/src/themes/customizer/save.test.ts` |
| 46 | Paper, Night shift and Dense were not full theme packages, so Start from copied nothing | `5e0ec8c3` | covered: `apps/web/src/themes/builtin-themes.test.ts` |
| 47 | A failed Git status check kept a note's history as 'unchanged' instead of failed | `8a25a41a` | covered: `apps/server/test/knowledge/audit5-k-history.test.ts` |
| 48 | Reading a note without Git did not say `versioned: false` or where its history stood | `89a33bf5` | covered: `apps/server/test/knowledge/audit5-k-history.test.ts` |
| 49 | The 'Save to history again' banner vanished on reload | `78050fd2` | covered: `apps/web/src/routes/knowledge/knowledge-history.test.tsx` |
| 50 | A failed Antigravity `/usage` refresh kept the guard's cached reading, so a failed read could hold a step | `97ad8291` | covered: `apps/server/test/runtimes/coding-quota.test.ts` |
| 51 | The personality editor lost its draft and base etag when its queries refreshed | `c4f20f18` | covered: `apps/web/src/routes/team/CodingAgent-personality.test.tsx` |
| 52 | Watch grouped sub-agent steps by their caption instead of the Agent call id | `22c4071d` | covered: `apps/web/src/routes/watch/watch-model.test.ts` |
| 53 | Chat thread stopped following its end when the composer or a message resized after the pin, or when a layout clamp landed before the thread's own scroll write | `61d647e9` `ba77a6b4` `a2f40841` | not testable: classic Chat thread removed in 11.11b; needed a real layout (its e2e is gone with it) |
| 54 | Save to Knowledge was drawn under the masked message stream; the capsule CSS rule a merge cut left Take it aside unstyled | `c1a69fdf` `4a1fa646` | not testable: visual (stacking and a closed CSS rule); only screenshots show it |
| 55 | The side rail's terminal and avatar did not share the last row and the avatar menu was cut off | `b38fdfdd` | not testable: visual layout of the classic shell (removed in 11.11b) |
| 56 | The command palette listed every Settings section on an empty query | `4b494fe8` | not testable: classic command palette removed in 11.11b; its test went with it |
| 57 | Terminal password field sat against its label | `a9bdb4c8` | not testable: visual |
| 58 | Terminal copy failed: Ctrl+C with a selection, Ctrl+V, right-click copy, and tmux selections (OSC 52, only right after the person's own action) | `0ee6e4f6` `ca6685b3` `cf64f96b` | covered: `apps/web/src/routes/terminal/keys.test.ts`, `e2e/terminal.spec.ts` |
| 59 | Pet-pack and portrait code (zip/image sniffing, WebP frame counts, pack folder choice, opacity and specificity, badge, shadow, size limits, rejection wording, stale refresh over a saved look, pet engine restart): ten small fixes | `f695ba60` `79bdb816` `8ca6c35b` `2e1659d0` `07ebc642` `409ade58` `5d9199fa` `035ba1cc` `44323e64` `837b4bc3` `26f286f1` | not testable: feature removed in 77760a86 (11.11c); the code and its tests are gone |
| 60 | Room stage: moods read `Room.activeAgents` (recent writers), approvals without a room, inherited names, off-screen pause, walkers kept walking when Calm or Still, marks 48 px | `0575df29` `d634720e` `1087f4fa` `6c6e72d6` `c6e57bbe` | not testable: feature removed in 77760a86; stage-mood.ts and RoomStage are gone |
| 61 | `Room.activeAgents` meant 'recent writers', not 'busy now'; rooms did not update when replies finished; one room rule for approvals; busy-now cost many queries per read (performance regression held 1.12.2) | `05ef1191` `ec739863` `ece7ccde` `c6e57bbe` | covered: `apps/server/test/domain/room-activity.test.ts`, `apps/server/test/domain/room-activity-load.test.ts` |
| 62 | Tests and start-up cleanups reached the owner's real home (pet packs were cleared by test runs) | `ade3557b` | covered: `apps/server/test/http/home-guard.test.ts` |
| 63 | The installed service drove another home; a manual start/restart did not clear systemd's start limit; no instance lock, unsafe uninstall, ready wait broke on rotated logs, KillMode; the first-start offer installed outside the guarded command and installs were not serialised across homes | `7bf0d93f` `3fac0998` `87111ac2` `d63e0f47` | covered: `apps/server/test/launcher-service-lifecycle.test.ts`, `apps/server/test/launcher-service-prompt.test.ts` |
| 64 | Knowledge: the 256 MB cap was not exact in keep, preview and unzip mode | `2070e74c` | covered: `apps/server/test/http/knowledge-large.test.ts` |
| 65 | Knowledge: an image over 25 MB showed a picture instead of the too-large notice | `febe28aa` | covered: `apps/web/src/routes/knowledge/knowledge-files.test.tsx` |
| 66 | Knowledge: re-indexing a big file read it whole (now checks its start and a DOCX's zip directory); zip workers received a copy of the archive | `58417423` `2be54dbf` | covered + new: `apps/server/test/knowledge/large.test.ts`, `apps/server/test/knowledge/extract.test.ts`, `apps/server/test/knowledge/big-file.fixed-bugs-4.test.ts` — New: the window may end in the middle of a character. Not counted as a fix-revert: the window logic arrived with the feature. |
| 67 | Knowledge staging: a symlinked staging folder was accepted, admission was not serialised (bounds broke under concurrent previews), a stage could be used by two requests, a failed write left its temp file | `5ecf4529` | covered: `apps/server/test/http/knowledge-staged.test.ts` |
| 68 | Uploads: an explicit upload-done signal was missing, so zero-byte files never finished | `e7620af2` | covered: `apps/web/src/components/UploadProgress.test.tsx` |
| 69 | Default agent shapes cycled through all 20 shapes instead of staying on the original eight | `a9edce71` | not testable: superseded: defaults now come from `OfferedShapes`, a different rule |
| 70 | 11.1a: the rerun guard and a too-narrow session-id guard let a job's session id collide | `16e88bb5` | covered: `apps/server/test/jobs-migration.test.ts` |
| 71 | An image turn's text skipped `render`, so its agent got the placeholder | `e11b0963` | covered: `apps/server/test/hermes/live/gateway/attachments.test.ts` — Line 109: a rendered capability reaches Hermes in the text part of an image turn. |
| 72 | A turn that failed at dispatch never settled its exchange | `e11b0963` | covered: `apps/server/test/domain/exchanges-regressions.test.ts` |
| 73 | `route` used the exchange row read before `answerExchange` changed it: asking from a hand-off or mid-review corrupted state and reset the round; an `ask` was not neutral for reviewer and author | `e11b0963` | covered: `apps/server/test/domain/exchanges-regressions.test.ts` |
| 74 | Answering a question and handing off to the asker gave both turns one turn id (second silently dropped); a target that could not take work did not move the exchange to the person | `e11b0963` | covered: `apps/server/test/domain/exchanges-regressions.test.ts` |
| 75 | A failed turn on the author's side left the review waiting on an agent | `e11b0963` | covered: `apps/server/test/domain/exchanges-regressions.test.ts`, `apps/server/test/domain/exchange-budgets-regressions.test.ts` |
| 76 | The team room was reachable by delete, rename, archive and Now | `e11b0963` | covered: `apps/server/test/http/team-rooms.test.ts` — Delete, rename and archive of the everyone room are refused (line 123); the exclusion from the room list and Now was not located. |
| 77 | Jobs could be created in `mentions` rooms (now 409) | `e11b0963` | open:  — no test found at HEAD that creates a job in a mentions room and expects 409; not written (needs the jobs route and room fixtures of the lead) |
| 78 | Summary runs kept a job in `working` | `e11b0963` | covered: `apps/server/test/domain/exchanges-regressions.test.ts` |
| 79 | A third review round crashed on `message_runs.hop CHECK (hop BETWEEN 0 AND 4)` (exchange turns are now hop 1) | `e11b0963` | covered: `apps/server/test/domain/exchanges-regressions.test.ts` — Found by the tests that pin the turn rows. |
| 80 | 11.1c: released turns lost their resume state; a stopped question or an answer passed to the lead left the asker's exchange waiting forever; a turn completing after Stop still routed work; answers to person-started turns escaped the job limit; release did not re-check other limits or throw-proof an unreachable agent; reassign was offered on the author's side; the lead's deciding turn kept running after the person decided (seven items, tests one each) | `d7e43b2c` | covered: `apps/server/test/domain/exchange-budgets-regressions.test.ts` |
| 81 | 11.1c: the harness marked failed runs completed, unknown-cost timing used `updated_at`, and `exchange_actions.action` CHECK lacked the new actions (rebuilt in 0082) | `d7e43b2c` `ad1b9463` | covered: `apps/server/test/domain/exchange-budgets-regressions.test.ts`, `apps/server/test/domain/exchange-budgets-exits.test.ts` — The CHECK rebuild is pinned implicitly: the tests apply `extend` and `stop_exchange` (exchange-budgets-pauses.test.ts:36), which fail to insert without it. |
| 82 | 11.2: shared copies never reached agents (now quoted and labelled) | `ad29ae89` | covered: `apps/server/test/http/jobs-ui.test.ts` |
| 83 | 11.2: the classic thread showed other jobs live and lost them on reload; classic search landed on another job's message; classic badge counted jobs it cannot open | `ad29ae89` | covered: `apps/server/test/http/jobs-ui.test.ts`, `apps/web/src/bold/room/room-queries.test.ts` |
| 84 | 11.2: `job.upserted` was missing after delete, rewind and summary; stale summaries shown | `ad29ae89` | covered: `apps/web/src/bold/room/room-queries.test.ts`, `apps/server/test/jobs-scope.test.ts` — Web side: room-queries.test.ts:22 (a job.upserted replaces the read model). Server emission after delete/rewind/summary was not located. |
| 85 | 11.2: results scanned all watch frames and loaded every payload (index, lazy payloads, malformed rows skipped) | `ad29ae89` | covered: `apps/server/test/domain/job-results.test.ts` |
| 86 | 11.2: 'caught' counted per job instead of per review | `ad29ae89` | covered: `apps/server/test/domain/job-results.test.ts` — job-results.test.ts:69 |
| 87 | 11.2: pins blocked orchestration pruning (FK); long shares failed validation (now bounded) | `ad29ae89` | open:  — jobs-ui.test.ts pins limits and listing, but nothing found at HEAD for pruning a pinned message or a share past the old length; not written |
| 88 | 11.1d: credential-named payload keys made the redacted sample invalid JSON (500 and no job) | `9a316064` | covered + new: `apps/server/test/triggers/webhooks-payload-safety.test.ts`, `apps/server/test/triggers/trigger-content.fixed-bugs-4.test.ts` — New: sample is JSON for any payload, credential keys hold `[redacted]`. |
| 89 | 11.1d: any-scheme or unredacted links in a trigger's opening | `9a316064` | covered + new: `apps/server/test/triggers/webhooks-payload-safety.test.ts`, `apps/server/test/triggers/trigger-content.fixed-bugs-4.test.ts` |
| 90 | 11.1d: report-back template holes outside JSON strings could inject structure into the arguments (templates validated on save) | `9a316064` | covered + new: `apps/server/test/triggers/webhooks-payload-safety.test.ts`, `apps/server/test/triggers/trigger-content.fixed-bugs-4.test.ts` |
| 91 | 11.1d: a trigger path could reach inherited properties (`constructor`, `toString`) | `9a316064` | new: `apps/server/test/triggers/trigger-content.fixed-bugs-4.test.ts` |
| 92 | 11.1d: line breaks other than `\n` (CR, U+2028/9, U+0085, VT, FF) escaped the quote block that marks outside content | `9a316064` | new: `apps/server/test/triggers/trigger-content.fixed-bugs-4.test.ts` |
| 93 | 11.1d: bad-signature calls used the trigger's own budget and queued; failures were not limited per caller | `9a316064` | covered + new: `apps/server/test/triggers/webhooks-payload-safety.test.ts`, `apps/server/test/triggers/webhooks-limits.test.ts`, `apps/server/test/triggers/sealing-signature.fixed-bugs-4.test.ts` — New: signature properties (window, tamper, rotated signatures, header shape) pin what is verified before anything is queued; the budget rule itself is route-level and covered by the two existing files. |
| 94 | 11.1d: a failed turn could be 'confirmed'; report-back could be sent twice | `9a316064` | covered: `apps/server/test/triggers/webhooks-report-back.test.ts` |
| 95 | 11.1d: unbounded `webhook-id` (now 1–128 printable characters) | `9a316064` | new: `apps/server/test/triggers/webhooks-headers.fixed-bugs-4.test.ts` — New route test; before it nothing pinned it. |
| 96 | 11.1d: secret answers lacked `no-store`; the trigger list was open to unpaired browsers | `9a316064` | covered + new: `apps/server/test/triggers/webhooks-secrets.test.ts`, `apps/server/test/triggers/webhooks-headers.fixed-bugs-4.test.ts` — wsec pins sealed-at-rest and paired-only secret; no-store and the list were not pinned. |
| 97 | 11.1d: the plugin's args digest could drop a hook record (raised on non-JSON or deep arguments; no bound) | `9a316064` | covered + new: `hermes-plugin/tests/test_sender.py`, `hermes-plugin/tests/test_fixed_bugs_4_exchanges.py` |
| 98 | 11.8a: an edit within the same backend was not rolled back when a later write failed; omitted SSH port/key reset to defaults instead of carrying over; string booleans not read | `6e5f023a` | covered: `apps/server/test/hermes/live/runs-on.test.ts` |
| 99 | 11.8a: SSH to this machine in another spelling (`127.x`, `0.0.0.0`, IPv6 forms, `::ffff:127…`, `*.localhost`, FQDN, own addresses) read as 'partly separated' | `6e5f023a` | covered + new: `apps/server/test/hermes/live/runs-on.test.ts`, `apps/server/test/hermes/live/runs-on.fixed-bugs-4.test.ts` — New: spelling properties. |
| 100 | 11.8a: Docker `extra_args`/volumes that hand over the machine (privileged, host namespaces, caps, devices, mounts of `/`, Docker's socket, `/run`, home) were ignored; `--network` in extra args did not win; malformed settings not 'unknown' | `6e5f023a` | covered + new: `apps/server/test/hermes/live/runs-on.test.ts`, `apps/server/test/hermes/live/runs-on.fixed-bugs-4.test.ts` — New: path-noise and option properties. |
| 101 | 11.6a: replay was quadratic (a 30k-line write blocked the server for 30 s on an unauthenticated read) | `ba06242d` | covered: `apps/server/test/exchanges/workbench-replay.test.ts` |
| 102 | 11.6a: a second file header inside one frame was replayed as content (hunks now end by their counts) | `ba06242d` | covered: `apps/server/test/exchanges/workbench-replay.test.ts` |
| 103 | 11.6a: a repeat review request lost its notes; verdict notes stored when the verdict was not applied; notes on credential files kept their text | `ba06242d` | covered: `apps/server/test/domain/job-workbench.test.ts` — job-workbench.test.ts: verdict that answered nothing stores no notes (126), second review request keeps notes (149), credential-file note (162). |
| 104 | 11.6a: timestamps ordered by ICU collation with arbitrary ties between agents | `ba06242d` | covered + new: `apps/server/test/exchanges/workbench-replay.test.ts`, `apps/server/test/exchanges/workbench-replay.fixed-bugs-4.test.ts` — New: model-based authorship and order independence. |
| 105 | 11.6a: a fragment marker matched any hunk heading starting ' fragment'; a fragment erased the agent's cursor; relative vs absolute paths did not match | `ba06242d` | covered: `apps/server/test/exchanges/workbench-replay.test.ts` |
| 106 | 11.6a: the plugin counted comment limits in code points (server: UTF-16 units) and allowed blank paths | `ba06242d` | new: `hermes-plugin/tests/test_fixed_bugs_4_exchanges.py` |
| 107 | 11.11a2: a plan-first turn in an exchanges room ran with a capability and left its job working; `RoomSchema` routing default differed from `insertRoom` | `ddaf136f` `1f2e8253` | not testable: the Brief / plan-first flow and its test (briefs.test.ts) were removed (brief-flow.ts is gone) |
| 108 | 11.11c: migration 0087 rebuilt a table; it now clears only the pack references | `9adfe6e0` | covered: `apps/server/test/agent-looks-migration.test.ts` |
| 109 | 11.4b: approvals from other rooms were skipped wrongly, an invented job chip appeared, a card stayed on local state | `e2a61733` | covered: `apps/web/src/bold/room/RoomRequests-cards.test.tsx` |
| 110 | 11.4b: an approval names every room its run touched, so it belongs to each of them (the old rule hid it from all but the first) | `abad3ac5` | covered + new: `apps/web/src/bold/room/RoomRequests-cards.test.tsx`, `apps/web/src/bold/room/room-model.test.ts`, `apps/web/src/bold/room/room-model.fixed-bugs-4.test.ts` — New: property over any set of room refs. |
| 111 | 11.4b: a sent decision held for every later read of the exchange; it must hold only for the read it answered | `446f4bb1` | covered: `apps/web/src/bold/room/RoomRequests-exchanges.test.tsx` |
| 112 | 11.4b/c: needs-you cards kept local dismissal, two live copies of one decision, wrong order and fold, wrong live count | `621d8613` | covered: `apps/web/src/bold/room/RoomRequests-cards.test.tsx`, `apps/web/src/bold/room/RoomRequests-approvals.test.tsx` |
| 113 | 11.4c: default-job session, round labels, more than one exchange rule, job-limit header, pair-first errors | `eccf8c77` | covered: `apps/web/src/bold/room/thread-model.test.ts` |
| 114 | 11.4a: unread came from the wrong source, read marked on every job, earlier pages, keyboard hover row, reassign, destination label, retry | `dcef1e91` `e2a40f09` | covered: `apps/web/src/bold/room/RoomMessageStream-history.test.tsx`, `apps/web/src/bold/room/room-queries.test.ts` — Pinned: earlier pages (RoomMessageStream-history.test.tsx:186) and unread/read-model replacement (room-queries.test.ts). Keyboard hover row, reassign and destination label not located. |
| 115 | 11.4d/d2: Bring into a job could create two jobs on retry (fresh key per call; a 500 replayed; a still-running request, a gateway 5xx, a deleted job, a 404 on a share) | `e61b5d43` `b7b2e967` `d54c5091` `1134b382` | covered: `apps/web/src/data/outside-job.test.ts` |
| 116 | 11.4d2: imported messages with equal times sorted `10` before `2` | `b7b2e967` | covered + new: `apps/web/src/data/outside-job.test.ts`, `apps/web/src/data/outside-job.fixed-bugs-4.test.ts` — New: ordering properties. |
| 117 | Search missed a job made moments ago (first-run routing had cached the team room at /b) | `5449b684` | open:  — bold-search-queries.test.tsx has no case for the team room being read fresh when Search opens; not written |
| 118 | 11.7: one-to-ones order, scroll and refs; Add someone did not confirm or address both; Take it aside; per-chat drafts; default-chat session | `00072e11` `8c68c454` | covered: `apps/web/src/bold/direct/direct-queries.test.ts`, `apps/web/src/bold/direct/DirectChat-topics-and-composer.test.tsx` |
| 119 | 11.10b: a cached refetch made duplicate starter recipes (the list is read straight from the server before saving); first run did not scroll inside the room frame | `aab31d90` `7769149f` | covered: `apps/web/src/bold/BoldFirstRun.test.tsx` |
| 120 | 11.10c: the schedule label was sent instead of the value Hermes' scheduler takes (the routine was rejected); an unparsable deadline | `181a8f58` | covered + new: `apps/web/src/bold/bold-start-job.test.ts`, `apps/web/src/bold/bold-start-job.fixed-bugs-4.test.ts` — New: label/value and deadline properties. |
| 121 | 11.10c: limits and recipe links, focus, idempotency, controls that did nothing | `181a8f58` | covered: `apps/web/src/bold/BoldStartJob-dialog.test.tsx`, `apps/web/src/bold/bold-start-job.test.ts` — The long-task limit is pinned (dialog test, line 143); limits and recipe links, focus and idempotency were not each located. |
| 122 | 11.10d: recipe editor edge ids, moves, round trips, graph-only drafts, unsaved work, failed checks | `2b635446` | covered: `apps/web/src/bold/recipe-model-edit.test.ts`, `apps/web/src/bold/recipe-model-graph.test.ts` |
| 123 | 11.8c: Works-on offered for coding tools; runs-on outcome not honest; closing while busy | `991589d5` | covered: `apps/web/src/bold/bold-add-agent.test.ts` |
| 124 | 11.9a: Triggers wizard, tool-server notes, an unfinished live trigger left without asking | `bd335d74` `f4145bf0` | covered: `apps/web/src/bold/BoldTriggers.test.tsx` |
| 125 | 11.6b: Workbench tab keys, refresh scope, cursor gaps, author labels, closed jobs | `721c145a` | covered: `apps/web/src/bold/BoldWorkbench.test.tsx` |
| 126 | 11.5: the Workbench link lost the job, results refreshed while hidden, invented labels | `aae8512a` | covered: `apps/web/src/bold/bold-results-queries.test.tsx`, `apps/web/src/bold/bold-links.test.ts` — Refresh only for the topic shown: bold-results-queries.test.tsx:100. |
| 127 | 11.9c: Usage showed the wrong currency and an unknown section stayed blank | `99d7c4cb` | covered: `apps/web/src/bold/BoldUsage.test.tsx` |
| 128 | 11.9b: pages were clipped below the fold (only the room fixes the window height); no scroll padding above the phone tab bar | `157d339a` | not testable: visual layout |
| 129 | 11.10a: phone room: Team room row, history on open/back, in-place URL cleanups, pins strip overflow | `7533d261` `a83689c0` | open:  — no test found for history on open/back, in-place URL cleanups or the capped pins strip (BoldTeamRoom-menus-and-errors.test.tsx does not cover them); not written |
| 130 | 11.11b: the fence review card did not count in the strip or link to itself; the Needs-you marker was lost on the launcher menu button | `a6e16275` `9ff59aa6` `3754067e` `65e83068` | covered: `apps/web/src/bold/room/RoomRequests-cards.test.tsx`, `apps/web/src/bold/BoldSettings-system.test.tsx` — The classic top bar part was removed with the classic shell. |

## New test files
All of them pass on today's code; each is in its package's own test tree and runs under the package's fixed fast-check seed.

| file | tests | what it pins |
|---|---|---|
| `packages/contract/test/theme-package.fixed-bugs-4.test.ts` | 14 | Unicode-path extra field, file marked as a folder, folder entries, zip-bomb boundary, `url(asset:…)` reading |
| `packages/contract/test/themes.fixed-bugs-4.test.ts` | 3 | revision is any URL-safe token |
| `apps/server/test/themes/builtin.fixed-bugs-4.test.ts` | 3 | built-in id lookup never finds inherited properties |
| `apps/web/src/themes/color.fixed-bugs-4.test.ts` | 6 | computed colour forms, fail-closed parsing, contrast bounds |
| `apps/web/src/themes/contrast.fixed-bugs-4.test.ts` | 5 | worst case over gradient stops and pictures, unknown backgrounds, opaque layers |
| `apps/server/test/triggers/webhooks-headers.fixed-bugs-4.test.ts` | 4 | webhook-id bound, `no-store` on secrets, paired-only list |
| `apps/web/src/bold/room/room-model.fixed-bugs-4.test.ts` | 4 | an approval belongs to every room it names; closed jobs ask nothing |
| `apps/web/src/bold/bold-start-job.fixed-bugs-4.test.ts` | 4 | schedule label vs value, deadline, title bounds |
| `apps/web/src/data/outside-job.fixed-bugs-4.test.ts` | 3 | imported messages order (numeric tie-break), input untouched |
| `apps/server/test/hermes/live/runs-on.fixed-bugs-4.test.ts` | 8 | loopback spellings, host options, mounts, unknown settings |
| `apps/server/test/triggers/sealing-signature.fixed-bugs-4.test.ts` | 6 | webhook signature window and tamper rules, sealed secret binding |
| `apps/server/test/triggers/trigger-content.fixed-bugs-4.test.ts` | 8 | sample is JSON, own-key paths, line-break quoting, links, report-back args |
| `apps/server/test/exchanges/workbench-replay.fixed-bugs-4.test.ts` | 3 | last-writer authorship, order independence, notes follow edits |
| `apps/server/test/knowledge/big-file.fixed-bugs-4.test.ts` | 3 | big-file window cut inside a character |
| `hermes-plugin/tests/test_fixed_bugs_4_exchanges.py` | 16 | comment limits in UTF-16 units, blank paths, args digest bounds |

## Verified by reverting
For each, the old (buggy) code was put back by hand, the test file run alone and seen to fail, then the production file restored
(`git diff --stat -- apps/*/src packages/*/src hermes-plugin/score_bridge` empty afterwards).

| # | area | old code put back | test that failed | fix it pins |
|---|---|---|---|---|
| 1 | themes (contract) | `extraFieldProblem` and its calls absent: a 0x7075 record not refused | theme-package: "a 0x7075 record is refused wherever it stands" | `e76a6f45` |
| 2 | themes (contract) | the "a file marked as a folder" check removed (the exact lines `346be328` added) | theme-package: "a DOS directory bit or a Unix directory mode … is refused" | `346be328` |
| 3 | themes (server) | built-in names in a plain object, looked up by `PACK_NAMES[id]` (the exact old lines) | builtin: 2 of 3 | `e52e69fd` |
| 4 | themes (contract) | `ThemeRevSchema` back to `/^[0-9a-f]{64}$/` (the exact old line) | themes: 2 of 3 | `804c431b` |
| 5 | themes (web) | `backgroundLayers` keeps only the first stop of a gradient | contrast: "every stop of a gradient…" and "worst stop" | `c5713d9d` |
| 6 | themes (web) | `backgroundLayers` ignores a picture behind text | contrast: "a picture behind text counts as anything between black and white" | `c5713d9d` |
| 7 | web models | old `roomApprovals` rule (hidden if it names any other room; the exact old line) | room-model: "touching two rooms shows in both" | `abad3ac5` |
| 8 | web models | `scheduleValue` returns the label | bold-start-job: "every label … is sent as the value" | `181a8f58` |
| 9 | web data | import sort back to `id.localeCompare` (the exact old lines) | outside-job: "ordered by time, then by the import number" | `b7b2e967` |
| 10 | hermes adapter | `::ffff:` loopback branch removed | runs-on: "any 127.x.y.z address … is this machine" | `6e5f023a` |
| 11 | hermes adapter | the pid/ipc/uts/userns, `--cap-add`, `--device`, `--security-opt` options removed (lines `6e5f023a` added) | runs-on: "every privileged, host-namespace or capability option" | `6e5f023a` |
| 12 | triggers | `valueAt` without the own-key check (the exact old line) | trigger-content: "a path reaches only the payload's own keys" | `9a316064` |
| 13 | triggers | quote block split only on `\n` (the exact old line) | trigger-content: "every non-empty line is a quoted one" | `9a316064` |
| 14 | triggers | sample made by `redactBounded(redact(JSON.stringify(payload)))` (the exact old code) | trigger-content: "always valid JSON …" | `9a316064` |
| 15 | triggers | the `webhook-id` length/character check removed (the exact lines `9a316064` added) | webhooks-headers: "longer than 128 characters, or with a space" | `9a316064` |
| 16 | triggers | `no-store` removed from `GET /api/triggers/:id/secret` | webhooks-headers: "answers that carry a signing secret are never cached" | `9a316064` |
| 17 | plugin | comment path limit in code points, blank path allowed (the exact old condition) | 7 tests in test_fixed_bugs_4_exchanges.py | `ba06242d` |
| 18 | plugin | args digest catches only `TypeError`/`ValueError`, no 1 MB bound (the exact old code) | 2 tests in test_fixed_bugs_4_exchanges.py | `9a316064` |

Reverts #1, #2, #4, #10, #11 and #15, #16 edited production files in `packages/contract/src`, `apps/server/src/hermes/` and
`apps/server/src/http`/`domain` for a moment; every one was restored and `git diff --stat` on all source folders was empty
afterwards. For #1 and #5 the "old code" is the absence of what the fix commit added (a new function or check), reproduced by
removing the added lines.

Three more mutations were run to check the tests bite, but they are not counted above because the code they touch arrived with its
feature or with an earlier commit, not in a fix in this range: the AES-GCM tag length pin in `auth/sealing.ts` (the sealing
test fails; it came in the 11.1d WIP commit), the whole-character trim of the first window in `knowledge/big-file.ts`
(big-file test fails; it came with 10.6), and the restriction of folder entries to the three package folders in
`theme-package.ts` (the folder test fails; it came with `dd6bf9ff`).

## Bugs found still present
None. No production file was changed.

## Open questions
- Nothing in the forbidden paths needed a change.
- **Open rows** (a fixed bug with no test found at HEAD, none written): jobs created in a `mentions` room answer 409; pins and
  long shares (11.2: pruning a pinned message, a share past the old length); Search reading the team room fresh (`5449b684`);
  the phone-room round-1 fixes of 11.10a (history on open/back, URL cleanups, capped pins strip). Each needs room or route
  fixtures the lead knows best, so I left them for a follow-up rather than write shallow tests.
- **Partly covered rows** say in their note what was located and what was not (team-room exclusion from the room list and Now,
  server emission of `job.upserted` after delete/rewind/summary, 11.4a keyboard hover/reassign, 11.10c limits/recipe links).
- **`pnpm typecheck` fails on a file this task did not touch:** `packages/contract/test/fast-check-seed.ts` (from `40dad394`)
  uses `process` without Node types (`TS2591`). The contract package has no other error, the server and web packages typecheck
  clean with the new files, and the same error will appear in every parallel EG task; I left it alone.
- `docs/CODEMAP.md` does not map `docs/` subfolders and `node scripts/structure-check.mjs` passes with the new `docs/bugs/`,
  so no map change was needed; the lead may still want a line for it.
- Phase 11 web fix rounds are itemised only as far as their subjects allow (see above).
