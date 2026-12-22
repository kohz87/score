# RT.R7-10 - Web and e2e without Hermes

Read `RT.R7-0-overview.md` first. **Goal:** no page offers, explains or asks for Hermes; old records still read well.
**Size 2 h. Review: light** (removal). **Starts only after the gate** (overview: four ticks), 7 and 8. Before 11, so that no page asks for a route that is gone. Paths are under `apps/web/src/` unless they say more.

**Before the first line goes:** the lead sets the tag `v2-last-with-hermes` on `v2`.

## Step 1: audit (rule 5)
Every file that has the word (about 50 without tests, 20 of them in `bold/`), sorted:

| Kind | Examples | What to do |
|---|---|---|
| Pages about Hermes only | `bold/hermes-updates/`, `bold/connections/HermesCard.tsx`, `ChannelsCard.tsx`, Hermes' provider and sign-in pages in `routes/settings/`, Hermes' plugins and gateway | delete, with their queries, tests, styles and routes |
| Pages for one engine | the parts of an agent's page that only show for Hermes: "Runs on" of Hermes' terminal, channels, its history of outside sessions, its approval rules, hub of skills | delete; what Score has instead is there since R3-R6 |
| The move of 6 | `move-from-hermes/`, `HermesLeft.tsx` and their e2e | delete |
| Words | "Hermes" in a sentence, a help text, the About page, the first start | rewrite; the list of sentences goes into the report |
| Records | the engine's name of an old run; "Hermes" mark on old tasks and jobs; rooms imported "from Telegram" | **stay** |

Proof per deleted file: a search that shows no importer left.

## Step 2: remove, in this order, each its own step
1. Pages and their routes; links to them. An old address (a bookmark, a link in a chat) goes to the nearest page that exists, not to an empty one: list the redirects.
2. Queries, types and test data that nobody imports any more.
3. Styles: classes that no file uses, with the compiled-CSS comparison: only the listed classes are missing.
4. Words.
5. `routes/watch` and `bold/BoldScreens`: the text for "Hermes' terminal sandbox" (`sandboxed`) goes; the screens stay as they are (R6-9).
6. "Add agent": Score and Codex only. The first start leads to "Models and keys" and "Add agent".

**Old agents that never moved** (left in Hermes, or a profile that was only listed): the person sees them as removed agents are seen today, by name in old chats and in reports, in no list. Use what a removed agent has already; the name comes from `hermes_left`, else from the projection or the id. No new state. "Remove agent" for a Hermes agent goes with its page.

## Step 3: e2e
36 spec files name Hermes. Specs of removed pages go (`bold-hermes-updates.spec.ts`, `hermes-check.spec.ts`, `agent-channels-history.spec.ts`, the Hermes parts of `sign-in`, `settings`, `profile-import`), each listed with the page it tested. In the others only the helper's names change. Screenshot files that no spec loads go, with the search that shows it. The README's pictures are made again by the lead in fake mode.

## Tests
- `apps/web`: every remaining test green; a new one: for a run, a task, a job, an approval and an agent with `runtime: 'hermes'`, each page that can show it does (Chats, Reports, Tasks, Screens' replay, Needs you's history), without a link to something that is gone.
- **Static**, new in `scripts/`: the word `hermes` in `apps/web/src` only in the files on a short list with reasons; the list only shrinks.
- Dead links: every address used in the web exists in the router.
- Protected surfaces: the tests of `styles/protected.css` unchanged, less the parts that are gone, which are listed.
- Report: lines removed, size of the built files before and after.

## Invariants
`R7-10a`: no page asks a route that task 11 removes (PROVEN (static check): the list of routes the web uses against 11's list). `R7-10b`: records of a Hermes run can be read on every page (PROPERTY-TESTED).

## Bugs that could come back
"Checking the screen…" for ever and other questions to the wrong engine (`docs/bugs/v2.md` row 36); a part a person decides on that isn't protected any more, here through a deleted style (`fixed-bugs-3` #10).

## Out of scope
Server routes (11), new pages, a new look.

**Done when** the static list has only records on it and the full e2e is green.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
