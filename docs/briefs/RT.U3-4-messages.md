# RT.U3-4 - Messages in and out

Read `RT.U3-0-overview.md` and `RT.U3-1-proof.md` first. **Goal:** the app gets its data, saves its state and asks a model, and can make Score do nothing else.
**Size 1.5 h. Review: full** (hostile input). Starts after 1 and 2. Beside 3. New files under `apps/web/src/bold/apps/`.

## Files
**1. `app-channel.ts`**: `openChannel(frame, handlers)`. After the frame loaded, Score makes a `MessageChannel` and hands one end into the inner frame (`frame.contentWindow[0]`; the trial showed that this works). Score listens **only** on its own end, never to `window` messages, so nobody else can speak for the app. A new load closes the old channel.

**2. `app-messages.ts`**, pure: `checkMessage(raw, budget, now)`.
- Only structured data that passes the contract's schema; anything else is dropped and counted. No ports, buffers or functions are taken.
- Limits: 64 KB a message, 20 messages in 10 seconds, one `ask` at a time and 10 in line, `save` at most every 2 seconds (the last one wins). Over it: `refused`, "Too many messages." After 200 bad ones the channel closes and the page says "This app sends things Score doesn't know. It was stopped."
- No message can name an app, a chat, an address or an act of Score. The app's id comes from the page the person opened.

**3. `AppFrame.tsx`**: the frame, its title, the states loading, running, stopped, "Restart". It has `data` and `state` sent after `ready`; new data (`app.data.changed`) is sent into the running page without a reload.
- **While a dialog of Score is open** (approval, password, delete) the frame is `inert`, covered and gets no focus. Leaving the app removes the frame.
- Keys pressed in the app stay in it. Escape can't be caught reliably, so the way back is Score's own row above the frame, which the app can't cover.
- `ping` and `pong` (contract section 29; lead, 2026-12-23): Score asks, and a small script of Score's own in the app's page answers, not the app's scripts. No answer within 5 seconds: "This app has stopped answering" with a button to reload it. That script starts before the app's, takes its port only from `top` (two open apps can reach each other through `top.frames`).

**4. `app-guide.ts`**: the short text an agent gets about writing an app: one file, `addEventListener`, no addresses, and the messages with an example (not `ping` and `pong`), and at most 100 different scripts. Tasks 5 and 7 use it.

## Tests
- **Property:** random and hostile messages (deep objects, `__proto__`, getters, huge text, wrong ids, floods): never an exception, never an act that isn't one of `ready`, `save`, `ask`; memory of the line stays within its limit.
- **Property:** answers in any order reach the question they belong to, and only while the channel is the same.
- Another frame or tab that posts the same words: nothing happens.
- In e2e (8): a running timer keeps its state over a reload; an app that covers itself with a false "Enter your password" page stays inside its frame under Score's row, and gets no keys while a real dialog is open.

## Invariants
`U3-4a`: an app causes at most three kinds of act, on itself alone (PROVEN (types) for the kinds, PROPERTY-TESTED for the rest). `U3-4b`: no key typed into a dialog of Score reaches an app (PROPERTY-TESTED). `U3-4c`: a stopped app changes nothing any more (PROPERTY-TESTED).

## Bugs that could come back
A fixed element over a protected one (`KNOWN_OVERLAYS`, `themes/guard-overlays.ts`).

## Out of scope
The call of the model itself (6), files into or out of an app.

**Done when** the properties hold and the timer of the prototype runs in `AppFrame`.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
