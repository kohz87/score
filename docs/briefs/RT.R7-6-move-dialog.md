# RT.R7-6 - The move dialog

Read `RT.R7-0-overview.md` first, then `docs/design/v2/README.md` and the engine dialog that R3-16 built. **Goal:** a person understands in one minute what comes along, what doesn't, and what to do in Hermes first.
**Size 1.5 h. Review: light.** Starts after 3; uses the made-up source. Beside 4 and 5. Paths are under `apps/web/src/bold/`.

There is no board for this dialog in the prototype: it uses the parts of the engine dialog and of "Add agent", nothing new in look. The lead shows the owner a screenshot before the review.

## Part A: new files (`move-from-hermes/`)
**1. `MoveDialog.tsx`**, four steps with one line each, "Back" and "Next":
1. **Where to:** "Score" or "Codex", each with what the agent can do there, by `capabilitiesOf`. The suggestion follows the sign-in: "It uses your ChatGPT sign-in, so Codex fits. Codex can't lead a team." For Score: the provider and model picker that exists; no key yet: a link to "Models and keys".
2. **What comes along** (`MoveParts.tsx`): a row per part with its number and state: comes along, changed, stays in Hermes. Open a row: whole texts, notes and skills with ticks, jobs with their next three times, tasks. What **stays** is first and open, not hidden below. "A key was removed from this text." in place.
3. **First, in Hermes** (`MoveFirst.tsx`): the blockers with links ("Release notes: it leads this room"), then each command with its reason and "Copy". "Look again" reads anew. Score says plainly that it doesn't do this itself: "Score never changes your Hermes."
4. **Move:** one sentence of the result, the reset list ("Network off. No tools. It asks again."), the password if the server wants it, and "Move lead to Score".

After it: "lead now runs on Score", with what is left to do: "Turn on its 3 repeating jobs", "Stop its gateway in Hermes" with the command.

**2. `BackToHermes.tsx`**: shown on the agent's page while an open move exists. What Hermes doesn't know, what gets turned off, the commands for afterwards.

**3. `HermesLeft.tsx`**, a card on Settings › Connections: agents still on Hermes, each with "Move" and **"Leave in Hermes"** (a dialog: "designer leaves Score's team. Its chats stay here. Nothing changes in Hermes: its profile, jobs and gateway go on."), those left there with "Take back", the last move, the end of the waiting time, and the warning about jobs that are on in both places.

**4. `move-queries.ts`**: preview, move, back, leave, take back, `hermes-left`; a new idempotency key per attempt, the same one for a repeated send.

## Part B: edits
The agent page's part "Runs on" (R3-16) gets "Move to Score" for an agent whose engine isn't in `ownProviders` and which the server offers a copy for: asked by the preview route, **not** by comparing the word `hermes`. The Connections page gets the card. Name both files in the report.

## Rules for all of it
- 409 `copy_changed`: the dialog reads anew, keeps the ticks of items that are still the same, and marks what changed. It never moves by itself.
- Nothing is ticked that the preview says stays. Notes and tasks are ticked at first, skills aren't (question 4), jobs are ("they come turned off").
- "Remove agent" on a Hermes agent deletes its profile. While this card exists its dialog says so first and offers "Leave in Hermes" beside it.
- Texts of the agent are shown as text, not as markdown, in a box that scrolls.
- Theme tokens only; every state drawn: loading (it can take 10 s: say what is being read), a part that failed, empty, error, not paired; 44px at 390px; focus stays in the dialog and goes back to the button.
- `data-protected` on the reset list, on "stays in Hermes" and on the commands, with `styles/protected.css` and its test: a theme must not hide what a person agrees to.
- No file past 450 lines.

## Tests
- Components over the made-up source's three agents: every step, every state.
- **Property:** for random previews, everything with the result `left` or `changed` is on the screen in step 2 without opening anything, at least by its label and reason.
- Ticks after `copy_changed`; a double click; closing in the middle of the move and opening again.
- A command shows and copies exactly the server's text.
- "Leave in Hermes" and "Take back" send only their own request, never a removal.
- The hostile look of the protected tests can't hide the three protected parts.
- e2e in fake mode, `e2e/v2-move-from-hermes.spec.ts`: move `lead`, talk to it in its old chat, go back; by keyboard, and once at 390px. Goes with task 10.

## Invariants
`R7-6a`: what is left behind is visible before "Move" can be pressed (PROPERTY-TESTED). `R7-6b`: the page sends the digest it showed (PROPERTY-TESTED over orders of answers).

## Bugs that could come back
A change accepted on a stale tag (`fixed-bugs-3` #7: here the digest); a part a person decides on that wasn't protected (`fixed-bugs-3` #10); a page that asks the wrong engine (`docs/bugs/v2.md` row 36).

## Out of scope
Moving several agents in one go, a button that runs a command in Hermes.

**Done when** each step can be done at 1440 and at 390px with the three made-up agents.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
