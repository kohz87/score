# RT.R3-16 - Screens: the card, permissions, sandbox, connectors, engine

Read `RT.R3-0-overview.md` first, then RT-runtime 7.1 (card) and 2.5, `docs/design/v2/README.md` and the prototype's `chat.js`, `setup.js`, `watch.js` (binding, decision 190; spacious, decision 196). **Goal:** a person can judge every question at a glance and set what each agent may do.
**Review: full** (the card is a protected surface). Starts after 15 and R2-13; the card's look follows RT.U1-8 if that has landed. Paths are under `apps/web/src/`.

## Part A: the approval card (`routes/chat/ApprovalCard.tsx`, 226 lines, and its parts)
The existing card, one component for chat, Needs you and rooms. **No new surface** and no second card. New file `routes/chat/ApprovalPlace.tsx` for the lines below.

| Line | Text |
|---|---|
| Head | "<agent> needs you · Command" (or Web page, Connector), as in the prototype |
| The call | `approval.command`, whole, in the mono font, wrapped, never shortened, no "show more" that hides a part; over 12 lines it scrolls **inside** with its end marked, and the buttons stay in view |
| Why | `approval.description`: every reason, as a list when there are several |
| Where | "In Docker · network off · ~/score-work/site", "On this computer · network on · …". Always there for `score-agent`; it comes from the approval, as it was asked, not from the agent's settings of now; a missing `sandbox` shows "Score doesn't know where this would run" and **no** Approve button |
| Time | "Waits until 14:32" |
| Buttons | Approve (`once`), Always for this job (`session`), Don't (`deny`) |

- "Always for this job" has the server's `grant` text beside it: "Covers: git force push, in this chat and folder". Without that text the button isn't drawn. `always` isn't drawn for this origin, even if a server sent it.
- `whereToAnswer` says nothing for `score-agent`; a card that is closed says why: "Nobody answered within an hour.", "The agent was stopped.", "Score restarted.", "The agent's settings changed."
- After a click: "Sending…" until the server has the decision; an answer that came too late says "This was no longer waiting, so nothing was run." It never shows "Approved" for something that didn't start.
- Text in the call is text: no link, no markdown, no colour from its content; escaped characters are shown as the server sent them.
- `data-protected` stays on the card, and is added to the place line, the reasons and the buttons (`styles/protected.css`, its test). Any new fixed or sticky part goes into `KNOWN_OVERLAYS`. No theme can hide, cover or reword them.
- Keyboard: focus never jumps to Approve; Enter on the page never approves. A card that arrives doesn't move the buttons of the card a person is about to press.

## Part B: the other screens
1. **An agent's page** (`bold/agents/…`, as R2-13 left it): "Runs in" Docker or this computer (only when ready; else its reason), "Network" with the sentence of design 7.3 or 14, "Folder" with the workspace picker, "Make a folder". `local` and network on ask for the security password. Below: Connectors ticked for this agent, and its Never rules. What a change resets is said **before** saving: "Questions you allowed for this job will be asked again."
   Beside "Folder", always, this warning: "Commands in this folder can change its Git settings and scripts. Look at what changed before you run Git, install or build here yourself." A command can plant `core.hooksPath`, which runs a program at the person's next commit; nothing in the sandbox stops it (invariant R3-4h).
2. **Settings, Rules:** "Smart works like Ask me for agents that run on Score." Force-push and deleting a repository: "always ask" (as question 3 was decided). The prototype's "First time in a job" isn't drawn; it is not built.
3. **Settings, Computer:** Docker, image and local sandbox, each "ready" or the server's reason with what to do. No switch that does nothing: the prototype's "Run them in a sandbox" becomes a line of text, because Score agents never run without one.
4. **Connectors:** Score's own list beside Hermes' own, each headed by who uses it. Add by address (name, address, "It is on my own network", token; a token, a changed address and "my own network" ask for the security password), Test, tools with Runs without asking, Asks first, Off, and agents ticked. A changed tool shows "Changed since you allowed it: asks again". Not drawn: Local command, Sign in, the registry (12's gaps).
5. **Engine change** (13): the engine select on the agent's page opens a dialog with the preview: what blocks, each with a link to its place; the one text Codex would get, with its size. After it, the answer: what was reset (`reset`), and which side's name, role, folder or text counts now (`taken`); say before the change that a text that loses isn't kept. The button is there only without blockers.
6. **Steps in the chat and in Watch:** tool calls of a Score agent in today's step rows; a refused one says "not allowed", an `unknown` one "may have finished", never a green tick.

Rules for all: contract endpoints only; `ENGINE_CAPABILITIES` instead of engine names; theme tokens only; every state drawn: loading, empty, error, not paired; nothing below 44px to touch at 390px. New files for new parts; nothing grows past 450 lines.

## Tests
- Component tests of the card: each sandbox and network, no `sandbox`, no `grant`, 2 KB of command, one long line, right-to-left and zero-width characters as sent, several reasons, each closing reason, an answer that came too late, two cards at once.
- **Property:** for any approval a server can send, the card shows the whole `command` in its text, and the Approve button exists only when command, place and reason are all shown.
- `e2e/score-card.spec.ts` in fake mode at 1440 and 390px: judge and answer with keyboard and by touch; the buttons stay in view with the longest command; custom looks (the hostile theme of the protected tests) can't hide a line. The specs on `data-protected` stay and gain the new parts.
- e2e: add a connector, tick an agent, a card, "Runs without asking", a changed tool; a change of engine with a blocker, then without; network on with a wrong password.
- Theme screenshots. The lead compares screenshots with the prototype before the review.
- Texts: nothing on these pages says that something is safe when it only asks.

## Invariants
`R3-16a`: a card with an Approve button shows the whole call, where it runs and why it asks (PROPERTY-TESTED). `R3-16b`: no custom look hides or rewords a part of the card (PROPERTY-TESTED, the protected tests). `R3-16c`: the web never says approved, stopped or done before the server did (PROPERTY-TESTED). Rows 51 and 52 (every waiting item is counted once) hold with the new origin; their generators gain it.

## Bugs that could come back
A waiting item shown twice or nowhere (`docs/bugs/v2.md`, the rows of RT.U1-6; rows 51-57 of the invariants); a part of the card a theme can restyle or hide (`fixed-bugs-3` #8, #10, `fixed-bugs-4` #1; `e2e/v2-protected-clear.spec.ts`); two live copies of one decision, or a card left on its own local state (`fixed-bugs-4` #109, #110, #112).

## Out of scope
New layouts, sounds, notifications, approving from a phone's lock screen, quiet hours, a terminal in the sandbox.

**Done when** a person who has never seen the card can say what will run, where, and why it asks; and the protected tests pass with the new lines.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word. The Playwright run is the lead's.
