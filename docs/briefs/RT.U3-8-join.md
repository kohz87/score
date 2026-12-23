# RT.U3-8 - Join: rail, wiring, sample, e2e

Read `RT.U3-0-overview.md` first. **Goal:** Apps is on, and the "Done when" of the overview is shown in a real browser.
**Size 1.5 h. The lead. Review: full** (batch B). Starts after 5, 6, 7 and after U2-6 is merged (same files).

## Edits
1. `rail-items.ts`, `RailIcon.tsx`, `bold-shell-model.ts`, `App.tsx`, `bold-links.ts`: "Apps" after Boards; `/b/apps`, `/b/apps/:id`.
2. `app-routes-collaboration.ts`, `start-server*.ts`: routes, handlers, the ask's provider and prices, tidy; at start every `reserved` row of an earlier process becomes `unknown`.
3. Usage gets the rows of `ask-report.ts` (`domain/reports-read.ts`: the lead's edit, reported).
4. The service worker (`apps/web/public/sw.js`): no app page, data or answer is ever cached; a test says so.
5. Fake mode: the prototype's three apps (cost dashboard, standup timer, release notes 2.4) as real pages under the rules of an app; a scripted agent that makes a page, renews data and makes a version; the scripted provider for `ask`.
6. README: one screenshot (fake mode).

## Tests (`e2e/v2-apps.spec.ts`, and `v2-app-reach.spec.ts` of task 1 on the wired route)
- A timer: from the chat to "Save as app", it counts, keeps its state over a reload.
- The dashboard: new data by a job and by opening, seen without a reload; asks a model twice, the third is refused by the limit.
- An agent's version waits, is looked at, used; going back gives version N+1 with the old text.
- The hostile app, all ways, on the real route, in Score and in a tab of its own.
- The hostile app with a false password box while a real password dialog is open: the keys go to Score.
- 1440, 1100, 390; dark and light; pictures beside the prototype.

## Then
Full check, fixes, one review, fixes, touched tests again. TASKLOG, CODEMAP, both ledgers. Report: time to open an app, time of the grid with 30 apps, memory of the browser with one app running.

## Invariants
`U3-8a`: nothing of an app is stored by the service worker (PROVEN (exhaustive): its list of paths).

## Bugs that could come back
NEW JOIN-2, tested here on the address that is really used.

**Done when** the overview's "Done when" passes three times in a row.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
