# AGENTS.md: rules for every coding agent on Score

This file is the single source of truth for any agent (Claude, Codex, Gemini, …) writing code here.
If something here conflicts with another doc, this file wins. Raise the conflict instead of guessing.

## What Score is
A local-first web app for a team of AI agents on Score's own runtime, with Codex, Claude Code and (optional) Hermes Agent: live timeline (Score), node graph (Flow),
event replay (Watch), Chat rooms with @mention hand-offs, Kanban Tasks, Team pages, Reports and Settings.
Read `docs/ARCHITECTURE.md` before structural work and `docs/PLAN.md` for the task you are on.

## Before you touch the boundary
**Read `docs/API-CONTRACT.md` before changing anything that crosses web ↔ server.** The front end may use only
the endpoints and events in that contract. If you need something new, update the contract doc first, then
`packages/contract`, then both sides, in the same change.

Hermes access lives behind two boundaries (ARCHITECTURE D2.1):
- **Node:** `apps/server/src/hermes/`. Nothing else may import Hermes paths, URLs, CLI verbs or event names.
- **Python:** `hermes-plugin/score_bridge/`. Every call into private Hermes functions lives in
  `score_bridge/hermes_private.py` and nowhere else.

Never read `~/.hermes/.env`, `auth.json` or any credential file. Never write Hermes SQLite databases: open them
read-only and write through the `hermes` CLI or the gateway API. The only file-write exception is `SOUL.md` and
`AGENTS.md` inside a profile directory, via the adapter's atomic, etag-checked writer (D2.6). Redact before
storing anything that came from a hook (D6).

## Stack
- Node 24 (≥ 22.22.2), pnpm 12 workspaces, TypeScript 6 (strict), ESM everywhere.
- `apps/web`: React 19, Vite 8, React Router, TanStack Query. Plain CSS with custom-property tokens
  (`src/styles/tokens.css`); no CSS framework. Fonts from `@fontsource/*` only (never Google Fonts at runtime).
- `apps/server`: Fastify 5, zod, `node:sqlite` (Score's own DB at `$SCORE_HOME`, default `~/.score`).
- `packages/contract`: zod schemas + types mirroring `docs/API-CONTRACT.md`.
- `hermes-plugin/` (Phase 1+): Python Hermes plugin `score_bridge`, managed with `uv`, tested with pytest.

## Folder layout
```
apps/web/src/        routes/<destination>/…, components/, data/ (stream + queries), styles/
apps/server/src/     app.ts, http/ (routes), hub/ (event stream), domain/, db/, hermes/ (adapter: live/, fake/)
apps/server/migrations/   forward-only SQL, NNNN_name.sql
packages/contract/src/    one file per contract section
e2e/                 Playwright specs (run against the fake adapter)
scripts/             repo tooling (license check, …)
docs/                plan, architecture, contract, setup, spike, design references
```

## Naming
- Files: `kebab-case.ts`; React components `PascalCase.tsx` exporting a named component of the same name.
- Types and schemas: `PascalCase` (`TaskSummary`, `TaskSummarySchema`). Functions and variables: `camelCase`.
- Stream event types: `noun.verb` in the past tense (`task.upserted`, `approval.resolved`).
- REST paths: plural nouns, kebab-case (`/api/tool-servers`), actions as `POST …/actions` or a sub-resource.
- No default exports except where a tool requires one (config files).

## Code style
- Prettier (`pnpm format`) and ESLint (`pnpm lint`) must pass. No `any` without a comment saying why.
- Validate every external input with zod at the edge (HTTP bodies, bridge payloads, CLI output, SQLite rows).
- Spawn processes with `execFile`/`spawn` and argument arrays. Never use a shell string.
- Keep modules small and pure where possible; side effects go at the edges (http/, hermes/live/, db/).
- Match the surrounding code's comment density. Comments explain *why*, not *what*.

## File size and the code map (owner, 2026-11-07)
- **A source file holds one job and stays at or under 450 lines** (TypeScript, TSX, CSS, Python; tests too, split by
  feature). When a change would push a file past 450, split it first, by responsibility, in its own change. Generated
  files and long declarative lists (schemas, fixtures, data tables) may exceed it; they are listed in
  `scripts/size-exceptions.json` with a one-line reason. ESLint (`max-lines`) and `pnpm check` enforce it; files already
  over the limit are on that exception list, which only shrinks (a file leaves it once split, and never comes back).
- **Splits change no behaviour.** A split moves code only: no logic, naming or API changes in the same change, the
  tests green before and after. Behaviour changes go in their own change.
- **Audit before you split or clean up** (owner, 2026-11-07). First find what is unnecessary in scope: files nothing
  uses, exports nothing imports, functions nothing calls, code and tests of removed features, fixtures and screenshot
  baselines nothing loads, skipped tests. List each with its proof (a search showing no caller, the commit that removed
  the feature). Remove only what is proven unused, and say so in the report as its own section; then split what
  remains. Anything used only by tests, loaded dynamically, or named in a config is not unused: list it, don't remove
  it. Splitting dead code is wasted work.
- **Every package keeps its code map** (`docs/CODEMAP.md`): one line per folder and per key file — what it owns and
  where to look for what. A change that adds, moves, renames or deletes a source file updates the map in the same
  change; `pnpm check` fails when a source folder is not in the map. Read the map before searching the tree.

## Testing
- Every task ships with tests; the task's "done when" criteria in `docs/PLAN.md` are the acceptance tests.
- Unit and integration: Vitest (`pnpm test`, or `pnpm --filter <pkg> test`). Server routes are tested with
  Fastify `inject()`.
- E2E: Playwright (`pnpm e2e`) against `SCORE_MODE=fake`, on the production build (`SCORE_E2E_DEV=1` uses the Vite dev
  server instead). Never against a live Hermes, and never spending model tokens.
- Hermes behaviour is tested with recorded fixtures (`apps/server/test/fixtures/`). Never hit a live Hermes in tests.
- Before you say a task is done: `pnpm check` (lint + format + typecheck + test + license) is green.

## Fixed bugs and invariants (owner, 2026-12-07; kept for v2, 2026-12-22, decision 194)
- **Every fixed bug becomes a test in the same change:** a property test (fast-check; seeded loops in Python) wherever the
  input is data, otherwise a regression test. Show that it fails without the fix. Add a row to `docs/bugs/v2.md`.
- **Every rule the code relies on is written down and checked.** A task that adds or finds one adds a row to
  `docs/invariants/v2-runtime.md` with an exact status: PROVEN (exhaustive, types, database or static check),
  PROPERTY-TESTED (not a proof), or COUNTEREXAMPLE (FIXED with a test, or OPEN with the reason). Prefer a proof, and try to
  break the rule before calling it tested.
- **Existing tests of fixed bugs and invariants stay.** One may go only with the code it guards, listed with its proof
  under "Audit before you split or clean up". Never weaken or skip one to get a change through.
- `pnpm structure:check` fails when a row in either v2 file has no valid status, or names a test or file that does not exist.
- **Speed and less code** are goals for every task: report the measured time of what changed, and lines added and removed.

## Dependency rules
- Project-local installs are fine (`pnpm add <pkg>@<exact>`, `uv add` in `hermes-plugin/`). Pin exact
  versions (`savePrefix: ''`). Commit the lockfile with the change that adds the dependency.
- **Check the license before adding**, including obvious transitive surprises (`pnpm why`, `npm view <pkg> license`).
- Anything system-level or global (sudo, apt/dnf, `npm -g`, shell profiles, `~/.hermes` config): **don't**.
  Describe the exact command and why, and stop for the owner's OK.
- Install scripts are disabled by default (`allowBuilds` in `pnpm-workspace.yaml`). Enabling one needs a reason.
- Prefer no dependency over a small one. Every dependency needs a one-line reason in the PR/task log.
- Record new prerequisites or setup steps in `docs/SETUP.md`.

## Licensing rules (non-negotiable)
1. Score is licensed under **PolyForm Noncommercial 1.0.0** (`LICENSE.md`, `NOTICE`; commercial use needs a separate
   license, see `COMMERCIAL.md`; owner decision 2026-10-08). The owner must be able to relicense it commercially, so
   all code stays ours or MIT-compatible.
2. You MAY read, copy and adapt code from these MIT sources: JPeetz/Hermes-Studio, outsourc-e/hermes-workspace,
   NousResearch/hermes-agent, NousResearch/hermes-example-plugins, nesquena/hermes-webui (MIT, added by the owner
   2026-10-09). Clone one only when a task needs it, **outside** this repo (e.g. `../reference/<name>`), and delete it
   after (owner, 2026-11-12: the standing `../reference/` folder is gone). **Hermes itself:** read the live install's
   source at `~/.hermes/hermes-agent` (read-only, that folder only; it is the exact version Score runs against). Nothing
   else under `~/.hermes` is ever read: `.env`, `auth.json` and the profiles live there.
   **kohz87/artemis** is the owner's own code (AGPL there, but the owner is the copyright
   holder and contributes it to Score under Score's license, owner 2026-10-09): reuse it freely, note the source file in
   a one-line comment, and still check each *dependency* it uses against rule 4 (e.g. BlockNote is MPL-2.0: flag it).
   Its commit author names include persona names: never copy those into Score (rule 5). When you copy or closely adapt code, add the source file path and its
   copyright notice to `THIRD_PARTY_NOTICES.md` and leave a one-line comment at the top of the adapted code.
   Never clone them inside this repo.
3. **Never read, fetch, search for or reproduce code from EKKOLearnAI/ekko-studio** (formerly hermes-web-ui /
   "Hermes Studio" by EKKOLearnAI). It is BSL-licensed. If the owner describes its behaviour, build from the
   description only.
4. Every dependency must be MIT, Apache-2.0, BSD (2/3-clause) or ISC. Fonts: SIL OFL-1.1. Anything else must be
   flagged to the owner **before** it is added. `pnpm license:check` enforces this; approved exceptions live in
   `license-exceptions.json` (owner approval only, exact `name@version`).
5. Do not ship the owner's persona names (Akeno, Fern, Makima, Marin) or any character art as defaults, fixtures,
   seeds or screenshots in tests. Ship neutral example agents: `lead`, `builder`, `reviewer`, `designer`.
   The PNGs in `docs/design/` show personas and are reference-only.

## Design rules
**Branch `v2`:** `docs/design/v2/` is the binding design (decision 190) and wins over the sections below where they differ.
The protected-surface rules below always apply. One page of it is replaced by the owner's word (2026-12-23, RT.U1-30): there
is no page "Needs you"; a bell at the head of the rail, and in the phone's bottom bar, opens the same cards in a panel over
any page.

**The new shell (`/b`, PLAN 11, decision 113: dark by default).** `docs/design/bold/prototype.html` (an exact copy of
the owner's live prototype) and the boards in `docs/design/bold/` are the source of truth for every screen of the new
shell, and they are binding (owner, 2026-10-24): copy values from the prototype's CSS, rebuild in React, never paste its
HTML; where a brief and the prototype differ, the prototype wins and the difference is reported. The visual system is in
`docs/design/bold/README.md`: dark ground `#12131A`, panels `#1A1C23`; light objects mean "for you or the result"; pills
and 20–30px radii; the same three fonts; tokens scoped under `[data-ui='bold']` (never leaking into the classic shell);
class names prefixed `bold-` where a generic name could collide with classic CSS. **Every new surface that asks the
person to decide** (needs-you cards, exchange pauses, approvals, the privacy label, "shared from", "Started by", report-
back state) carries `data-protected` and is added to the protected list (`styles/protected.css`, its test), so no theme
can hide, cover, relabel or fake it; a fixed or sticky element is added to `KNOWN_OVERLAYS`.

**The classic shell** (until 11.11 retires it):
- `docs/design/*.png` and their standalone versions in `docs/design/html/` are the source of truth for layout
  and look. Take exact colors, radii and spacing from the HTML (inline styles; fonts are embedded there, but the
  app must load them from `@fontsource`). `docs/design/**/theme-only/` is a Hermes-dashboard skin, out of scope.
- Ground `#ECEEF2`; white cards with ~28px radius; ink `#12131A` for primary actions and anything that needs
  the user. Headings: Bricolage Grotesque; body: Hanken Grotesk; code: JetBrains Mono.
- Agents are always identified by **color + shape**, never color alone. Use `AgentGlyph`.
- Watch is an event replay, not a remote desktop. One exception (owner, 2026-11-02, decision 158): a person may take
  over an agent's Hermes Bot Desktop through Hermes' own lease, behind the security password (docs/briefs/3.17.0-take-over.md).

## Git
- Default branch `main`. One task per branch (`task/<plan-id>-<slug>`), small commits, imperative messages.
- Don't commit secrets, `.env` files, `~/.score` data or anything from `../reference/`.
