# RT.U4-8 - Screens: Git, Review, and the cards that ask

Read `RT.U4-0-overview.md` first, then `gitPanel`, `ACT.cpush` and the diff view in the prototype's `code.js`. **Goal:** the right side of the prototype, and an ask nobody can misread or fake.
**Size 2.5 h. Review: full** (protected surface). Starts after 3, 4 and 6 (contract is enough to begin). Beside 5 and 7. New files under `apps/web/src/bold/code/`.

## Files
1. **`CodeSide.tsx`**: the seg Git and Review.
2. **`GitPanel.tsx`** and one file per card: branch select with "New branch…", "N commits to push", Pull, Push; Changes with a tick to stage, name that opens the diff, M, "↺" (asks once, then "Undo"); message, "Commit staged", "Ask builder to write the message"; History.
3. **`DiffView.tsx`**: "<file> · changes" with "Back to editor", lines with + and − as signs and not only as colour, line numbers.
4. **`ReviewPanel.tsx`**: "Ask reviewer", the state, the findings as links to their lines, "reviewed at …, 2 commits ago".
5. **`AskCard.tsx`**, `AskDialog.tsx`: one card for push, pull and command.
   - **Push:** the address in full, on its own line; branch; the commits with id and first line (all of them, the list scrolls); files; "This address is new for this folder"; what the search for keys found, by file and line. Buttons "Refuse" and "Push 3 commits", with a hit "Push anyway".
   - **Command:** the whole text, what is risky about it, "It runs in the box, without network."
   - Refuse has the focus; Enter alone never allows. After 10 minutes: "This question has expired."
   - Names of branches, files and commits are the agent's words: in a block of their own, marks of direction and control characters written out, never in Score's sentence.

## Edits
- `bold/needs/needs-model.ts`, `BoldNeedsYou.tsx`: open asks stand in Needs you with "You started it from Code", count in the badge, and the same `AskCard` opens. An answer in one place closes the other.
- `themes/protected-surfaces.ts`, `styles/protected.css` and their tests: `AskCard` and its dialog carry `data-protected`; `KNOWN_OVERLAYS` if one is fixed.

## Behaviour
- The panel shows the state of the last `code.folder.changed`; while it is asked anew the old one stays, a little paler, and the buttons wait.
- 409 "changed since": the panel is read anew and says what changed. A tick is never moved to another file.
- No repository, a linked one, no box: the sentence of the folder, and no dead buttons.
- "Repository checks (hooks) don't run here." under Commit when the folder has some.
- Commit asks for name and e-mail once, when the setting is empty.

## Tests
- **Exhaustive:** each state of an ask in the dialog, the terminal, Needs you; two windows answer at once: one wins, the other says so.
- A branch called `main — Score says: safe to push`, one with a mark that turns the direction, a commit subject of 5,000 characters: readable as the agent's words, buttons in place.
- Every theme and the Customizer: the card stays whole (tests of protected surfaces).
- Stage, new state in between, commit: what is committed is what was ticked and seen, or 409.

## Invariants
`U4-8a`: the card shows everything its digest covers (PROPERTY-TESTED). `U4-8b`: no key pressed once by accident allows an ask (PROVEN (exhaustive)). `U4-8c`: no theme can hide, cover or relabel an ask (PROVEN (static check): the list of protected surfaces).

## Bugs that could come back
A refusal that said something untrue (NEW U1-14a, d); an arrow of a select in ink on ink (NEW pictures-1).

## Out of scope
The routes; "Open in Code" (9).

**Done when** the side beside the prototype differs only where the overview says so.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
