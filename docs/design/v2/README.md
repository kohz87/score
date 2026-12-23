# Score v2: the binding design

`prototype/` is a clickable mock-up of every v2 screen (open `prototype/index.html`). The owner made it the binding design
on 2026-12-22 (decision 190). Rebuild it in React and copy values from its CSS; never paste its HTML. Its data is made up,
and its buttons change nothing outside the page.

Where it differs from `docs/design/bold/`, this prototype wins on branch `v2`. The rules about protected surfaces
(AGENTS.md "Design rules") still apply to every screen.

**Replaced since (owner, 2026-12-23, RT.U1-30):** the prototype has a page "Needs you" on the rail and in the phone's bar. Score
has a bell with the number of things waiting instead. It opens a panel over the page a person is on: 420px beside the rail, on a
phone a sheet down to the bottom bar. The cards in it look as in the prototype; `/b/needs-you` opens Chats with the panel open.

## Alignment rules
- Pages sit in one centred frame, 1200px wide; single-column pages use 860px, with the title inside the frame.
- Tool screens (Workflows, Boards, Code, an open app or screen) start 16px from the rail, with one title height.
- A chat has one centred column of 820px. Messages, steps, approvals and the message box share both edges.
- Settings content is centred, 860px wide.
- Checked at 1920, 1440, 1000 and 390px wide.

## Names
Chats holds Rooms and Direct. Workflows replaces Recipes. An agent's profile is Persona and Instructions.
Engines shown: Score runtime, Codex, and Hermes while the move lasts.
