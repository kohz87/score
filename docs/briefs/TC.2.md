# TC — Close the job when the lead has answered (decision 187)

Owner, 2026-11-30: Ask Score (an outside app's trigger) leaves each job "waiting on you" after the lead answers, so the
team room's next queued call never starts until the owner closes the job by hand: "the job doesn't end itself when reply
it sent back" → "make the change in score".

The lead built the server and contract on `task/TC.1-close-server` (your branch starts from it): `Trigger.closeWhenAnswered`
(default false), create/update accept `closeWhenAnswered?: boolean`, and a completed turn that leaves such a trigger's job
waiting on the person with nothing open closes the job. Read docs/API-CONTRACT.md §17 ("Close when answered") and
`packages/contract/src/triggers.ts`.

## TC.2 — the web side (this task)
In the new shell's trigger wizard and card (`apps/web/src/bold/triggers/`, `apps/web/src/bold/BoldTriggers.tsx`,
`apps/web/src/bold/bold-settings-triggers.css`):
1. `wizard-model.ts`: a `closeWhenAnswered: boolean` field (new wizard: false; editing: the trigger's value), sent on create and
   on update exactly like `teamRoomId` is shaped today (always send it on update; on create send it when true).
2. Step 4 "Report back" (`WizardReportStep.tsx`): a checkbox **"Close the job when the lead has answered"** with the hint
   "The next call waiting for this team starts straight away. Use it for questions; leave it off for work you follow up in
   the job." When report-back is not Off, the checkbox stays available but the hint adds: "Jobs that report back stay open
   until the report-back is sent." Match the existing form controls of the wizard (label/checkbox styles already used in
   bold settings; copy existing classes, no new colours).
3. `TriggerCard.tsx`: when on, the card's summary line shows "Closes when answered" next to the existing team/report-back
   summary.
4. Fix the fixture in `apps/web/src/bold/BoldTriggers.test.tsx` (it now needs `closeWhenAnswered`) and add tests: the
   checkbox defaults off for a new trigger, reflects an existing trigger when editing, is sent on create (true) and on update
   (true/false), the hint text for report-back on, and the card summary.

## Rules
Follow AGENTS.md: bold tokens under `[data-ui='bold']`, `bold-` class names, theme tokens only; 44px targets on a phone; no
horizontal scroll. **Every file at or under 450 lines**; `docs/CODEMAP.md` for any file added, moved or removed. **Never weaken
or delete an existing test assertion.** No new dependencies. Don't edit `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md`,
`apps/server`, `packages/contract`, `hermes-plugin`. Don't commit. Never run pkill or killall, never touch ports 8740 or
8741, never read `~/.hermes` or `~/.score`, never run real hermes, claude or codex, never use `SCORE_E2E_DEV=1` or `git stash`.

Checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `node scripts/structure-check.mjs`, and the vitest files you change
or add. No full run, no e2e. Report: files changed, tests added or changed (with why), open questions.
