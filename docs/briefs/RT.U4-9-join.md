# RT.U4-9 - Join: rail, "Open in Code", sample, traps, live

Read `RT.U4-0-overview.md` first. **Goal:** Code is on; the traps are shown to be harmless on the real thing.
**Size 2 h. The lead. Review: full** (batch C). Starts after 5 to 8 and after U3-8 (same files).

## Edits
1. `rail-items.ts`, `RailIcon.tsx`, `bold-shell-model.ts`, `App.tsx`, `bold-links.ts`: "Code" as the first of its group, as in the prototype; `/b/code/:ref?path=&line=`.
2. **From a chat:** `bold/PanelFile.tsx`: "Open in Code" for a file in an agent's folder. The prototype's card "Changed 2 files" with "Open in Code" and "Undo these changes" isn't in the chats yet: a small `ChangeCard.tsx` from the run's `editor` frames, with "Open in Code". **"Undo these changes" only where the folder's text still equals what the run left**, through the same `etag` writes; else "Changed since. Look in Code."
3. `start-server*.ts`, `app-routes-collaboration.ts`: routes, the box, clean-up, tidy. At start: running commands become `lost`, open asks close.
4. Fake mode: the prototype's repository, made at start in the fake home; a scripted box with `ls`, `git status`, `pnpm test`; a scripted remote. `builder` edits `feed.ts` while one looks, `reviewer` answers a comment.
5. Settings: name and e-mail for commits. `docs/SETUP.md`: Docker and Git for Code. README: one screenshot.

## Tests (`e2e/v2-code.spec.ts`, `e2e/v2-code-asks.spec.ts`)
- The prototype's whole path: open, edit, a conflict with `builder`, comment and answer, stage, commit, review, push after the card, 0 commits to push.
- An ask answered in Needs you; one refused; one expired; two windows.
- Agent's folder and project; box off; a linked worktree.
- 1440, 1180, 390; dark and light; pictures beside the prototype.

## By hand, by the lead, on this computer (not in the test run)
With real Docker, a folder with all traps of tasks 4 and 5 and a repository on this disk as the remote: no mark file outside the box. Then **once** to a test repository the owner names, only after the owner's word. Measured: start of the box, `GitState`, one command, push. More than 1.5 s for `GitState`: the panel keeps the old state and says "Reading…"; the number goes into TASKLOG.

## Then
Full check, fixes, one review, fixes, touched tests again. TASKLOG, CODEMAP, both ledgers (`R3-4h` gets its note).

## Invariants
`U4-9a`: undoing a run's changes never removes later work (PROPERTY-TESTED).

## Bugs that could come back
A file click lost before the results were read (NEW pictures-8); the rail's badge counted twice (`shell-badge.test.tsx`).

**Done when** the overview's "Done when" passes three times in a row, and the live push was seen.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
