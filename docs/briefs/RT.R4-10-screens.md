# RT.R4-10 - Screens: Remembers, Skills, the meter and helpers

Read `RT.R4-0-overview.md` first, then RT-runtime 2.5, `docs/design/v2/README.md` and the prototype's `setup.js` and `chat.js` (binding, decisions 190 and 196). **Goal:** what R4 can do is visible and changeable, mostly with the components of today.
**Size 1.5 h. Review: light.** Starts after 9 and R3-16. Paths are under `apps/web/src/`.

**The prototype has no page for memory or skills** (checked). Use its cards, rows and spacing; keep today's words. Show the lead both cards at 1440 and 390px before the review; report the gap for the owner.

## Part A: what exists and only needs to work for both engines
| Component | Change |
|---|---|
| `bold/agent-more/RemembersCard.tsx`, `agent-page/MemorySection.tsx` | None in structure. `writable` absent means a box to add a note and a delete button per note. New line under the heading for Score agents: "The agent reads these in every chat. It can add notes itself." |
| `bold/agent-more/SkillsCard.tsx` | For Score agents the list is the team's skills with a tick each. No hub search, no "Install" |
| `bold/subagents/*`, `SubagentsCard.tsx` | None. `control: 'limits'` with model, iterations and time null: those three fields aren't drawn |
| `room/ContextBar.tsx` | None. The parts `skills`, `memory` and `subagent_definitions` have labels already; check |
| The rewind dialog | The words, if task 2 reported that they promise more than a rewind does: "Files, notes and messages in other chats stay as they are." |

Decide by `capabilitiesOf(engine)` and by what the answer holds, never by an engine's name.

## Part B: new files
**1. `bold/skills/TeamSkills.tsx`** on Settings, under the section where the prototype lists tools per agent: a list with name, description, "used by lead, builder", a date; **Add from a folder**; open one to read its files; **Replace** and **Delete**.
- Add: the browser's folder picker (`webkitdirectory`), read in the page, sent as text. Before sending: a preview with the name, the description, the files and their sizes, and which files are refused and why. A name that exists: "Replace the skill `x`?", with `baseDigest`; a 409 shows "Someone changed this skill meanwhile" and the newer one.
- Reading a skill shows its text as plain text in the mono font: no markdown, no links. It is a stranger's text.
- Delete: a dialog that names the agents who use it.
**2. `bold/skills/skill-folder.ts`**, pure: files of the picker to `{ path, text }[]`, the common top folder removed, limits checked with the contract's numbers.
**3. `bold/skills/skill-queries.ts`**: the four routes; `agent.updated` refreshes the ticks.

**The step rows** in chat and Watch: `remember` "Noted: …", `forget` "Forgot a note", `load_skill` "Read the skill x", `delegate` "Gave 3 tasks to helpers". Same row component, no new surface. The system line after a summary: "I summarised the earlier part of this chat.", with a link to the memory note when there is one.

Nothing here asks the person to decide about an agent's action, so nothing new needs `data-protected`. The delete dialogs use today's `RemoveConfirm.tsx`.

## Rules for all of it
Contract endpoints only. Theme tokens only. Every state drawn: loading, empty ("No notes yet."), error with "Try again", not paired. Nothing to touch below 44px at 390px. New files for new parts; no file grows past 450 lines.

## Tests
- Components: Remembers with 0, 1, 20 and 45 notes, a refused note (full, looks like a key), a delete that fails; Skills for a Score and a Hermes agent; the folder preview with refused files.
- **Property** for `skill-folder.ts`: random folders: what the preview calls fine, the server's `parseSkill` accepts, and the other way round (run both from the test).
- `agent-more-memory.fixed-bugs-5.test.tsx`, `agent-more-memory.test.tsx`, all `subagents` and `ContextBar` tests: unchanged and green.
- e2e: extend task 9's two specs with the screens; keyboard only once through Add, Replace and Delete.
- Screenshots for the themes and the hostile look. The lead compares them with the prototype before the review.
- Report: size of the page's code before and after.

## Invariants
`R4-10a`: a control is drawn only when the agent's engine has the capability (PROPERTY-TESTED; extends R1c's test over `ENGINE_CAPABILITIES`). `R4-10b`: a skill's text is never rendered as anything but text (PROPERTY-TESTED with HTML, links and markdown in it).

## Bugs that could come back
A removed agent brought back by an older list (`docs/bugs/v2.md` row 90); an error that looked like an empty list (`tab-errors.fixed-bugs-5.test.ts`); a card shown for an engine without the feature (row 36).

## Out of scope
Editing a skill in Score, a memory search, new cards for helpers.

**Done when** a person can do each line of "What the person sees" in the overview at 1440 and at 390px.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
