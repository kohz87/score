# RT.R6-7 - Take-over by Score's own lease, and the shared browser

Read `RT.R6-0-overview.md` first, then `docs/briefs/3.17.0-take-over.md`, `hermes/live/bot-takeover.ts` (321 lines) and `http/bot-takeover.ts`. **Goal:** the person takes over a Score desk with the same buttons, limits and rules as a Hermes one, without the plugin; and one more desk, `shared`, belongs to everybody.
**Size 1.5 h. Review: full** (input, sign-ins). Starts after 2 and 3. Beside 6. Paths are under `apps/server/src/`.

## Part A: the lease becomes a part that is handed in

1. Move `hermes/live/bot-takeover.ts` to `desks/takeover.ts` (a pure move, a change of its own). Then replace `ask` and `profileHome` by:
```ts
export interface LeaseKeeper {
  take(id: string, viewerId: string): Promise<{ ok: true; epoch: number } | { ok: false; why: 'busy' | 'unavailable' | 'failed' }>
  touch(id: string, viewerId: string): void
  /** True once it is certain that this viewer doesn't hold it any more. */
  handBack(id: string, viewerId: string, epoch: number | null): Promise<boolean>
}
```
2. `hermes/live/hermes-lease.ts` (new): today's three plugin commands (`desktop_take`, `desktop_touch`, `desktop_hand_back`) and the reading of `lease.json`, moved out, with today's sentences.
3. `desks/score-lease.ts` (new, small): Score's own. The holder is a value in memory; the truth after a restart is `bot_takeovers`: the class already turns rows left over into `releasing` at the start, and with this keeper they end at once.
   - `take`: refused while the desk isn't running. If a tool call is acting on the desk, wait until that action is over (at most 15 s), then the person holds it. The agent's next call waits (6).
   - `lease(id)` for `desks/view/screens.ts`, so that only the browser session in control gets pictures and may send input, as today.
   - `waitForAgent(id, signal)`: 6 waits on it: resolves when the lease is the agent's again.
4. Limits, heartbeat, idle time, "one take at a time", releasing held keys at the end: **the code that exists**, unchanged, for both keepers.

**During a take-over** no watch frame, no picture for the model, no recording of keys: what the person types is stored nowhere. After it the agent sees the page as the person left it. The dialog says so: "builder will see this page when you give it back." (9 shows it.)

## Part B: edits
1. `engines/registry.ts`: the six `botScreen…` members of the composite port go by the capability `screen` and the engine: Hermes' ids to the port, Score's to a `ScreenPort` made of desks, viewer and take-over (`desks/screen-port.ts`, new, with the same signatures). R5's `ownWork` shows the way.
2. `http/watch.ts`: `latestSession` looks only at Hermes' runs: include `score`. `withoutScreen` gets one more answer: the agent's switch is off: "Turn on “Screen and browser” for this agent first." `off` for a desk that isn't running keeps its card's last picture, as today.
3. `http/bot-takeover.ts`: unchanged for agents. The same six handlers are registered a second time under `/api/shared-browser` with a function that gives the id `shared` instead of looking an agent up. No copy of a handler.

## The shared browser
- A desk with the id `shared` and its own folder. An agent asks for it with `browser_open { shared: true }`; it needs the agent's switch.
- **One agent at a time:** the first call of a turn takes it, the end of the turn gives it back; another agent's call waits at most 5 minutes: "The shared browser is in use by lead."
- The person may use it without any agent: "Open" starts it, and "You drive" is a take-over with the same password rule.
- Its sign-ins are the person's. That is why 6 always asks for it, by grants of its own (`web:shared:<site>`), and why "Forget this browser" is one click in Settings.
- Which agent could read its profile folder from outside: Codex isn't confined (decision 198), so it could. `domain/key-readers.ts` names such agents for keys; report the line that lets 9 show the same names here.

## Tests (`apps/server/test/desks/*.test.ts`, `apps/server/test/http/shared-browser.test.ts`)
- All take-over tests of today run against **both** keepers (one table of cases), with the Hermes sentences unchanged.
- **Property:** random orders of take, input, heartbeat, hand-back, idle, limit, tool calls, Stop and restarts by two people and two agents: at most one driver at any time; input without a valid take-over never reaches the screen; nobody waits for ever; each take-over ends once.
- **Property:** while a person drives, no byte of keys, pictures or page text is in a table, event, log or frame. Plant a password as typed keys.
- A restart in the middle: the desk of Score dies with it (`--die-with-parent`), so the lease is gone and the row ends.
- The shared browser: two agents at the same moment; an agent removed while it holds it; the turn stopped.
- Routes: without pairing, with a wrong password, another session's take-over id, an agent id under the shared path and the other way round.
- `apps/server/test/http/bot-takeover.test.ts` and `bot-screen.test.ts`: unchanged.
- Report: lines moved, added, removed.

## Invariants
`R6-7a`: a desk has at most one driver (PROPERTY-TESTED). `R6-7b`: what a person types during a take-over is stored nowhere (PROPERTY-TESTED). `R6-7c`: a take-over always ends: by the person, by time or by a restart (PROPERTY-TESTED). `R6-7d`: the two keepers behave alike for the page (PROPERTY-TESTED).

## Bugs that could come back
Two people granted at once (the rule in `bot-takeover.ts`, `taking`); keys held down after the end; screens that asked the wrong engine (`docs/bugs/v2.md` row 36); a hand-back that was lost and never tried again.

## Out of scope
The look (9), the person's real desktop, several people in one browser.

**Done when** the table of cases passes for both keepers.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word.
