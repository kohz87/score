# RT.R6-9 - Screens: the switch, the live view, the shared browser

Read `RT.R6-0-overview.md` first, then `docs/design/v2/README.md` and the prototype's `watch.js` (`V.screens`, `browserStage`) and `setup.js` ("Tools each agent has", "Services"), which are binding (decisions 190, 196). **Goal:** the Screens page as drawn, for Score's desks and Hermes' desktops alike.
**Size 1.5 h. Review: full** (cards and take-over are protected surfaces). Starts after 8. Paths are under `apps/web/src/`.

## Part A: Screens (`bold/BoldScreens.tsx`, `BoldLiveScreen.tsx`, `BoldScreen*.tsx`)
- **The grid** as drawn: a card per agent that has a screen, and "Shared browser". An agent without one isn't listed; the line below says how to turn it on. Not drawn: "This computer" (overview, question 2).
- **One screen:** title, "Watching · read-only" or "You have control", **Take over** / **Give back control**, "Message builder", full screen. Beside it the steps: "Opened docs.example/upgrade", "Read the page", "Clicked “Send”", "Waiting: needs you" with the card in place.
- The address line above the picture shows site and path as text, from the step's data, never from the picture. It isn't a box to type in while the agent drives.
- States in plain words, each with what to do: off ("Turns on when builder needs it"), starting, a person elsewhere has control, three screens on, the browser closed, not ready on this computer (the reason and a link to the setup page).
- Replay: today's frames with surface `browser`. Pictures taken by `look` show; a page only read shows its address and title.
- **Take over:** `bold/take-over/*` as it is. One more sentence in `TakeOverConfirm.tsx`: "builder will see this page when you give it back. What you type isn't stored."
- **Shared browser:** "lead drives" / "You drive" as the prototype's two-part switch. "Open" starts it. "Forget this browser" with a dialog that says that all its sign-ins go.

## Part B: elsewhere
1. **An agent's page:** the switch "Screen and browser", with: "It works in a browser of its own, without your files and sign-ins. It asks before it opens a site, and once before it clicks or types there." Turning it off says what ends.
2. **The card** (`routes/chat/ApprovalCard.tsx`, R3-16's form): kind "Browser"; the place line "In its browser" or "**In the shared browser, with your sign-ins**", from the place stored with the approval (`desk`, `shared-desk`), never from the text or the agent's settings of now; the grant's own words beside "Always for this job". A small live picture may stand **below** the text, never instead of it, and never above the buttons where it could move them.
3. **Settings, Computer:** the line "Screens" with ready or the reason, how many are on, and "What the screens reached" (hosts, from the proxy's list).
4. The **steps in a chat**: `browser_*` rows like other tools; the picture opens large on click.
5. Where agents that could read the shared browser's folder are known (task 7), its page names them, as "Add key" does for keys.

## Rules for all of it
Contract endpoints only. `capabilitiesOf` instead of engine names. Theme tokens only. Every state drawn: loading, empty, error, not paired. Nothing to touch below 44px at 390px. `data-protected` on the card's new lines, on "You have control", on the driver switch and on the address line (a theme that hides whose turn it is or which site is shown could lead a person to type a password in the wrong place); `styles/protected.css`, its test and `KNOWN_OVERLAYS` for anything fixed. Text from pages is text: no link, no markdown. No file grows past 450 lines.

## Tests
- Components: every state above for a Score desk and a Hermes desktop from one table of cases; the shared browser with an agent, a person, nobody.
- The card: a target with 200 characters, right-to-left text, quotes and line breaks as the server sends them; shared or own; **property** of R3-16 (whole text shown, or no Approve button) with browser calls.
- `BoldTakeOver.test.tsx`, `BoldLiveScreen.test.tsx`, `BoldScreens.test.tsx`, `keysyms.test.ts`: unchanged and green.
- Polling: a hidden tab doesn't ask for pictures; 304 for an unchanged one; a card that is off isn't polled every second.
- The hostile look of the protected tests can't hide the address line or who drives.
- e2e: 8's spec by mouse, by keyboard and at 390px. Theme screenshots, compared with the prototype by the lead before the review.
- Report: requests per minute with 1 and with 4 screens open.

## Invariants
`R6-9a`: the page never shows "Watching" while this person's keys reach the screen, nor the other way round (PROPERTY-TESTED over orders of answers). `R6-9b`: the site shown is the one the browser reported for this picture, or none (PROPERTY-TESTED).

## Bugs that could come back
"Checking the screen…" for ever (`docs/bugs/v2.md` row 36); an empty first picture (`fixed-bugs-5`, the Bot Screen rows); keys lost or doubled at the end of a take-over (`bold/take-over/batcher.ts` and its tests).

## Out of scope
"This computer", several tabs, a browser to type addresses in without a take-over, recording video.

**Done when** each line of "What the person sees" in the overview can be done at 1440 and at 390px, and the Hermes screens look as before.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word.
