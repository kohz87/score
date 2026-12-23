# RT.U3-7 - Screens: the grid, an app, its settings

Read `RT.U3-0-overview.md` first, then the prototype: `make.js` (`V.apps`), `chat.js` (page bar), `style.css` (`.acard`). **Goal:** the prototype's three pages, exactly, and "Save as app" in the panel.
**Size 2.5 h. Review: full** (protected surface). Starts after 3 and 4. Beside 5 and 6, against the contract. New files under `apps/web/src/bold/apps/`.

## Files
1. **`AppsPage.tsx`**, `AppCard.tsx`, `apps.css`: head and lede of the prototype; cards with a picture of 140px, name, "From <chat> · version N", the pills "Static" or "Refreshes" and "Asks a model". Empty: "Ask an agent for a page, then press Save as app."
   - The picture is the page itself with `?still=1`, scaled to .42, `inert`, loaded when it comes into view, at most 6 at once. No scripts, no refresh.
   - "Version 4 is ready" as a pill when one waits.
2. **`AppPage.tsx`**: "← Apps", the name, App and Settings, "Change it by asking". It uses `AppFrame` (4).
   - A waiting version: a bar "designer made version 4" with "Look at it", "Use it", "No". Looking runs it with the data, and without `ask` and `save`.
   - "Change it by asking" opens the maker's Direct chat with the draft `Change the app "standup timer": ` and leaves a draft that is there already alone (then the text goes to the clipboard, with a notice).
3. **`AppSettings.tsx`** with one file per card: Keeping it fresh; asking a model, with the daily limit, the amount, the model, today's use; "Sites it may reach": "None. The app cannot reach the network."; versions with "Go back to version N"; "What doesn't work in this page"; delete, which asks and offers "Undo".
4. **`SaveAsApp.tsx`**: the dialog with name and what won't work, from `POST /api/apps/check`. Also on a page typed into the chat.

## Edits
- `bold/BoldWorkbenchFile.tsx`: "Save as app" in the page bar of an HTML file; the app exists already: "Save as new version". The words "Preview. Scripts run once it is saved as an app." when `hasScripts`.
- `themes/protected-surfaces.ts`, `styles/protected.css` and their tests: the row above a running app, the bar of a waiting version, the switch and limits of asking a model carry `data-protected`.

## Behaviour
- **What is Score's and what is the app's is always visible:** Score's row stands above the frame, with "App by designer". The frame never fills the window and never lies over Score.
- `AgentGlyph` with colour and shape for the maker. Spacing from RT.U1-8; tokens only.
- 390 wide: one card a row; the app under the row, full width.
- A browser in which the proof hasn't passed (overview, question 3): the still page and the sentence of contract section 29 (`scripts`).

## Tests
- Every setting: saved, refused, a lost answer; a limit that isn't a number.
- A card whose page is hostile (huge, `position: fixed`, endless animation): the grid stays as it is.
- The draft is kept when one is there (`fixed-bugs-1` #28).
- Protected surfaces under every theme; no overlay unknown to `KNOWN_OVERLAYS`.

## Invariants
`U3-7a`: a small picture never runs a script, starts a refresh or asks a model (PROPERTY-TESTED). `U3-7b`: an app can't cover, move or restyle Score's own row (PROPERTY-TESTED; e2e).

## Bugs that could come back
A draft sent into another conversation (`fixed-bugs-1` #28); a lost click on a redrawn row (NEW pictures-8); words cut on a phone (NEW pictures-4).

## Out of scope
Rail and route (8), pictures taken by a browser, "Install on this device".

**Done when** the three pages beside the prototype differ only where the overview says so.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
