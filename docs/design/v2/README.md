# Score v2: the binding design

`prototype/` is a clickable mock-up of every v2 screen (open `prototype/index.html`). The owner made it the binding design
on 2026-12-22 (decision 190). Rebuild it in React and copy values from its CSS; never paste its HTML. Its data is made up,
and its buttons change nothing outside the page.

Where it differs from `docs/design/bold/`, this prototype wins on branch `v2`. The rules about protected surfaces
(AGENTS.md "Design rules") still apply to every screen.

**Replaced since (owner, 2026-12-23, RT.U1-30):** the prototype has a page "Needs you" on the rail and in the phone's bar. Score
has a bell with the number of things waiting instead. It opens a panel over the page a person is on: 420px beside the rail, on a
phone a sheet down to the bottom bar. The cards in it look as in the prototype; `/b/needs-you` opens Chats with the panel open.

**Copied again on 2026-12-24 (RT.U2-12):** the files in `prototype/` are the owner's newer state, with Knowledge as a file tree
(`knowledge.js`), Reports (`watch.js`) and a page Home (`home.js`). What the owner decided since still wins over it: the bell in
place of "Needs you", and the margins under "Alignment rules". A page is only built when its task says so (Home has none yet).

## Alignment rules
- **The owner's word replaces the prototype here (2026-12-23, RT.U1-31).** The prototype has 18px over a page's title and a
  frame of 1200px. Score has 44px from a width of 900px, 28px on a tablet and 20px on a phone, and the frame grows: 1200px
  up to a window of 1440px, 1640px at 1920px, at most 1760px. One place: `apps/web/src/bold/space.css`.
- Pages sit in one centred frame; single-column pages use 860px, with the title inside the frame.
- Tool screens (Workflows, Boards, Code, an open app or screen) start 16px from the rail, with one title height.
- A chat has one centred column of 820px. Messages, steps, approvals and the message box share both edges.
- Cards in a grid are at least 300px wide; a line of running text has at most 75 letters.
- Settings content is centred, 960px wide (the prototype: 860px).
- A page with nothing on it has its sentence and its one button in the middle of the free room.
- Checked at 2560, 1920, 1440, 1280, 1000, 768 and 390px wide (`e2e/alignment.spec.ts`).

## Names
Chats holds Rooms and Direct. Workflows replaces Recipes. An agent's profile is Persona and Instructions.
Engines shown: Score runtime, Codex, and Hermes while the move lasts.
