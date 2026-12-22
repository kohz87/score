# RT.U1-7 — Agents and Settings, and the last words

Read `RT.U1-0-overview.md` first. **Goal:** the Agents pages and Settings take the prototype's frame and names, and the last "recipe" and
"team room" wording goes. **Start only when E1 and task 6 are merged:** E1 changes `agent-page/`, `BoldAgent.tsx`, `BoldRecipeText.tsx`,
`routes/team/` and `room/TeamDialogs.tsx`. Read them as merged; what E1 removed (Claude Code and Antigravity agents) must not come back.
**Prototype:** `setup.js` (settings), the `team` view with its agent page; `style.css` lines 81–89, 272–281, 300, 311. States: the Agents grid;
the page of `builder` (Score agent) and of `reviewer` (Codex); Settings › Connections and › Look.

## Part A: new files (Haiku; complete as written)

`apps/web/src/bold/agent-page/persona-model.ts`, pure, the words for the two texts by engine:
```ts
import type { AgentSummary } from '@score/contract'
export type PersonaWords = { title: string; persona: string | null; instructions: string | null; single: string | null }
export function personaWords(agent: Pick<AgentSummary, 'runtime'>): PersonaWords
```
An exhaustive `switch` with no `default` that returns words (end with a `never` check), so a new engine fails typecheck instead of
getting the wrong form (decision 193). `runtime` absent or `'hermes'`: title "Persona", persona "Persona", instructions "Instructions",
single null. `'codex'`, and `'claude-code'` and `'antigravity'` while the type still has them: title "Personality and instructions",
persona and instructions null, single "Personality and instructions". Exactly one of `single` and the pair is set.

`apps/web/src/bold/agent-page/persona-model.test.ts`: both cases, a missing `runtime`, and the "exactly one" rule over every runtime value.

## Part B: edits (Sonnet)

1. **Agents grid** (`BoldTeam.tsx`, `bold-team-page.css`, `bold-team-cards.css`): h1 "Agents"; grid `repeat(auto-fill, minmax(260px, 1fr))`,
   gap 14px; card radius 16px, padding 16px, gap 10px: glyph 36px (colour **and** shape), name, role, status chip, engine pill, model in
   mono, and the three figures (tasks, failed, tokens) under a hairline when the data has them. A figure without data is not drawn, never
   0. The engine pill shows Codex or Hermes; "Score runtime" appears only when an agent has that engine (R2). Add agent, subagent
   setup, Pause everyone, and the setup, stopped and removing states stay.
2. **Agent page** (`BoldAgent.tsx`, `agent-page/*`): centred 1200px. The head has the glyph, name, role, state, and Message, Pause and Its
   screen (only for an agent that has one). First card "Persona" through `personaWords`: Persona and Instructions as two texts, or the one
   text for Codex. They edit the same files as today, with the same saving and conflict handling. The model section is titled "Runs on"
   and keeps today's controls; no engine list and no fallback editor (R1b, R2). A section the engine lacks stays in place with one plain
   line, for example "Codex agents don’t have memory in Score." (RT-runtime 2.5).
   Safety, Tools, Memory and skills, and Work stay, in the same order after these two.
   **Hash links keep working:** `#agent-workspace`, `#agent-routines` and every id in `agent-sections.ts`. If an id must change, the old
   one still scrolls to the section.
3. `agent-page/AssignedTile.tsx`: links to `/b/workflows/scheduled` with `?agent=` and `?new=1`; the words Schedule and Workflow.
4. `BoldRecipeText.tsx` and `room/TeamDialogs.tsx`: "Workflow" for "Recipe"; "New room", "Name", "Who is in it", "Create room" for the
   dialog. Fields, checks, who may lead and the requests stay as E1 left them.
5. **Settings** (`BoldSettings.tsx`, `bold-settings-shell.css`, `bold-settings-responsive.css`): list 230px, right border, buttons padding 7px
   12px, radius 10px, 13px, active background `var(--field)`, 600; content padding 18px 24px 28px, centred at 860px, cards 14px apart. At
   900px and below the list is a wrapping row on top. The order is Connections, Workspaces, Tools and triggers, Rules, Notifications,
   Look, Remote access and security, Advanced, System. **Usage limits and Computer are not listed** until they do something.
   The Customizer keeps its full width. The security lock and first-run password cards are unchanged.
6. **Sweep:** search `apps/web/src` for visible "recipe", "Repeating", "Groups", "team room" and "Usage" in text, titles, accessible names and
   placeholders. Change what is left, list what stays and why (contract names, `/run`, the default room's own name, stored titles).
7. **Removed-code list:** after tasks 1–6, look for CSS classes and components nothing uses any more (`bold-top*`, `searchbtn`, phone bars,
   `TasksTabs`, the folded list). List each with its proof; remove only what is proven unused (AGENTS.md, "Audit before you split").

RT-runtime 11.3 (direct chats with removed agents are read-only and in no list) is E1's work: check that search and links still open
one in the new shell, and report a gap instead of building it here.

## Tests

- Unit: `personaWords`; every section id of `agent-sections.ts`, old and new, opens its section; for a Codex agent no control is drawn
  that the engine lacks, and each missing section says so in one line.
- E2E `v2-agents-settings.spec.ts`, at the three widths, dark and light, reduced motion on: cards never narrower than 260px except on a
  phone; no sideways scroll; the page title is at the same height on Agents, Settings, Reports and Tasks (±1px); Settings content is at
  most 860px and centred in its area; Tab and Enter go through the section list; focus is visible; a Persona edit saves and
  survives a reload; two old hash links land on their sections.
- `bold-agent-*`, `bold-team*`, `coding-agents`, `coding-personality`, `bold-settings*`, `settings-pages` and `rules` change names only.
  `themes-consent-*`, `themes-protection-*`, `sign-in` and `remote-access` pass with the same assertions.
- The lead re-records `bold-agent-page`, `bold-settings-looks`, `customizer-visual` and `themes-bold-visual` after comparing the crops of
  protected cards, and takes new README screenshots.

**Ledger:** "a control an engine lacks is not drawn, a section it lacks says so" (status by its test: PROVEN (exhaustive) only if every
engine and section is covered); "old agent-page hash links still open their section".

**Done when** Agents and Settings match the prototype at the three widths in both themes, no visible text uses an old name, no control is
dead, and the full check is green for the whole batch.

## Rules (all RT.U1 briefs)
Follow AGENTS.md, licensing rules included. Files under 450 lines, tests too. Keep `docs/CODEMAP.md` accurate for every file or
folder added, moved or removed. Every fixed bug keeps its property or regression test; a new one gets a test that fails without
the fix and a row in `docs/bugs/v2.md`. Write each implicit invariant into `docs/invariants/v2-runtime.md`, proven or with its
counterexample. No persona names (use lead, builder, reviewer, designer). No new dependency; if one seems needed, stop and name it with
its licence (MIT, Apache-2.0, BSD or ISC). No network in tests, no live Hermes, no `SCORE_E2E_DEV=1`, and never run the real
hermes, claude or codex. Never call `fc.configureGlobal`; keep numRuns modest. Don't change `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, `packages/contract`, `apps/server`, `hermes-plugin` or any protected card. Never weaken a test. Don't
commit, `git stash`, `pkill` or `killall`; don't touch ports 8740/8741; never read `~/.hermes`, `~/.score`, `~/.codex`, `.env`
or `auth.json`. Coders run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm structure:check`; the lead runs the tests.
Report: files changed, lines added and removed, measured time of what changed, check results, differences from the prototype, open questions.
