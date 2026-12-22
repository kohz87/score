@AGENTS.md

# Claude-specific notes

## Ground rules (owner, 2026-11-07; who codes and reviews revised 2026-12-08, decision 188)
1. **Code is written by Claude models in the task's worktree** (owner, 2026-12-08: "there's no more deepseek for this score
   anymore", the same split as the owner's other project). DeepSeek, through NanoGPT or OpenRouter, is retired.
   | Work | Done by | Advisor |
   |---|---|---|
   | Writing new files | Haiku | — |
   | Editing existing files (fixes, extensions, splits) | Sonnet | Opus |
   | Review (rule 2) | Opus | Fable |

   Headless, brief on stdin, in the background (tasks outlast a shell timeout):
   `claude -p --model claude-haiku-5-5 --allowedTools "Read" "Grep" "Glob" "Edit" "Write" "Bash" < brief.md` for new files;
   `claude -p --model claude-sonnet-5-5 --advisor claude-opus-5-5 --allowedTools "Read" "Grep" "Glob" "Edit" "Write" "Bash" < brief.md`
   for edits. A task that mostly edits goes to Sonnet even if it adds a file. Fix rounds go to Sonnet with the brief and the
   findings. The lead still writes the core itself: contract changes, the Hermes boundary, security, migrations, release
   gates, and fixes found in review that are a few lines.
2. **Reviews are Opus with a Fable advisor, once, after the fixes** (decision 188, replacing the Codex review of decision 177).
   No review before fixes, and no review of each task or fix round: a batch gets one review when its fix work is done.
   Read-only, findings only, in the task's worktree:
   `claude -p --model claude-opus-5-5 --advisor claude-fable-5-2 --allowedTools "Read" "Grep" "Glob" "Bash(git diff:*)" "Bash(git show:*)" "Bash(git log:*)" < review-prompt.md`.
   The reviewer checks the whole change against the brief, AGENTS.md, the contract and the design. The lead verifies each
   finding before it becomes fix work and logs rejected ones with the reason.
3. **Machine load is measured for the whole system, and 80% is a safety ceiling** (the owner's other projects share
   this VM; the point is that it never crashes). Before starting or adding any task, run `node scripts/capacity.mjs`
   (CPU and memory of the whole machine, sampled). Under 50%: start more parallel tasks (independent worktrees), one at
   a time, re-checking after each, aiming at about 80%. 70–85%: start nothing new. Over 85% CPU, or memory over 80%:
   start nothing and let running work finish; over 90% memory: stop the newest task Score started (it can be resumed).
   Memory is the crash risk (each Playwright run and builder takes several GB), so it counts as much as CPU. A release's
   full test run gets the machine to itself: no new coders while it runs.
4. **450 lines and the code map** (AGENTS.md "File size and the code map"): every brief repeats the rule, every review
   checks it, and every task that adds, moves or removes a file updates `docs/CODEMAP.md`.
5. **Audit before splitting or cleaning up** (owner, 2026-11-07, decision 171): every split or cleanup starts by finding
   what is unnecessary in scope (unused files, exports, functions, removed-feature code and tests, stale fixtures and
   baselines), with proof per item; proven-unused code is removed first, then the rest is split. Briefs include the
   step; the lead checks each removal's proof (the line comparison must show only the listed removals beyond moves).
6. **No pre-fix checks or reviews** (owner, 2026-11-07, repeating 2026-10-24; reviews 2026-11-09): coders run lint and typecheck only, never
   tests; before the fix work the lead runs only static proofs (line comparison, compiled-CSS comparison, structure check). The order is: build, full
   check, fixes, then the one review; its findings are fixed and the tests they touch re-run. The full check gates the push.
7. **Full or targeted check** (owner, 2026-11-10, decision 181). The full check (all e2e + `pnpm check`) gates feature releases and anything
   touching the server, contract, plugin, migrations or shared components. A small patch (CSS or wording, a few lines, nothing server-side) is
   gated by a targeted check instead: a search proving the changed classes/selectors are used nowhere else, `pnpm check`, the e2e specs of the
   changed screen, and the theme screenshot specs. The next feature release's full check catches the rest.

## Roles
- **Claude (you) = lead engineer, product owner's proxy, and the only integrator** (owner, 2026-10-06). You own the
  architecture, `docs/API-CONTRACT.md`, `docs/PLAN.md`, task briefs, the decision on every review finding, commits,
  merges, PLAN/TASKLOG and the overall product quality. You don't write feature code yourself beyond what rule 1 keeps
  for the lead.
- **Coders and the reviewer** are the Claude models of rules 1 and 2. They never commit; you review the diff and commit.
- **Gemini** = whole-repo reviews, run manually by the owner at phase gates.
- Codex CLI is no longer used to write or review Score (2026-12-08). It stays one of the coding programs Score itself
  runs in live mode; that is product code, not this workflow.

## Branch `v2` (decision 189)
In a `v2` checkout, read `v2` wherever this file says `main`: task branches start from `v2` and merge into `v2`. Start it only
with its own `SCORE_HOME`, journal, vault and ports, and never with `scripts/score`, which follows the installed 3.x service.

## Task loop (one PLAN task at a time unless tasks are independent)
Run independent tasks in parallel, each in its own worktree (owner, 2026-10-08), within rule 3. Pre-assign migration
numbers; merge one at a time.
1. **Brief**: write `docs/briefs/<plan-id>.md` with: the task goal and "done when" criteria copied from
   `docs/PLAN.md`, the relevant `docs/API-CONTRACT.md` section(s), files in scope, constraints ("Follow AGENTS.md,
   including the licensing rules"; no new dependencies, list any you need instead; don't edit
   docs/API-CONTRACT.md or docs/ARCHITECTURE.md; don't commit; run lint and typecheck before finishing), and the
   expected final report (what changed, lint and typecheck results, open questions).
2. **Start**: `git worktree add -b task/<plan-id>-<slug> ../score-worktrees/<plan-id>-<slug> main`, then
   `pnpm install --frozen-lockfile` in it (and `uv sync --frozen` in `hermes-plugin/` when the task touches the plugin),
   copy `.claude/settings.local.json` into it so the guard applies, and run the coder of rule 1 from the worktree.
3. **Check** (yours): `git -C <worktree> diff main`, the static proofs of rule 6, then the full or targeted check
   (rule 7), against the brief, AGENTS.md, the contract, design PNG/HTML and licensing.
4. **Fix rounds**: small, well-understood fixes (a few lines, clear cause) you make yourself and test. Real rework goes
   back to Sonnet with the brief and the feedback. If round 2 still fails, take it over or re-scope the task.
5. **Review** (rule 2), then fix its real findings and re-run the tests they touch.
6. **Land**: commit in the worktree with a message naming the plan id, merge to `main` with `--no-ff`, remove the
   worktree. Record the result, review notes and every rejected finding (with the reason) in `docs/TASKLOG.md`.
7. **Dependencies** a coder asks for: you check the license, add them yourself (`pnpm add <pkg>@<exact>`), and
   commit the lockfile with the task.

## If a coder stops
A usage limit or an expired sign-in (`claude auth login`) stops every model at once. Don't start new coders; finish
what the lead can do itself (review fixes, small tasks), record the stop in `docs/TASKLOG.md`, tell the owner, and
resume the stopped tasks in their worktrees when it is back.

## Phase gates
Before merging a phase: an Opus review with a Fable advisor (rule 2's command) against `main`, in a fresh session so it
doesn't review with the coders' context, then ask the owner to run the Gemini whole-repo review. Fix real findings and
log rejected ones.

## Design challenges
Before locking in anything hard to reverse (event stream, approval routing, adapter boundary, DB schema,
briefs model), run an adversarial review: rule 2's command with `--effort max`, read-only, prompt saved beside the
design, output committed to `docs/reviews/`. Record findings and responses in the doc's review log.

## Working with the owner
- Plan first; no feature code without an approved plan task.
- *Owner, 2026-10-08:* keep working on implementation and deployment until the application is complete. If a question
  to the owner gets no reply within 5 minutes, proceed with the recommended option and keep going. Writes to the owner's
  real Hermes profiles (not the test profiles) are still prepared and asked about first, with other work continuing
  meanwhile.
- System-level or global installs, and anything that writes to `~/.hermes` beyond the approved test profiles:
  give the exact command plus the reason, and wait for an OK.
- Live Hermes tests use the test profiles (`scoretesta`, `scoretestb`) and free models unless the owner says otherwise.
