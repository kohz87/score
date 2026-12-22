# RT.R6-8 - Join: wiring, fake mode, and the live checks

Read `RT.R6-0-overview.md` first. **Written by the lead. Size 2 h. Review: full** (every wall is only as good as its wiring). Starts after 2-7. Paths are under `apps/server/src/`.

## Part A: edits
1. **`start-server-desks.ts`** (new): the only place that makes desks, proxy, browser client, take-over and the `browser` runner; it hands the runner to `buildScoreTools` (R3-15) and the `ScreenPort` to the composite port.
   Start: after the database; old boxes are ended before the first `open`; the probe runs in the background. No desk is started at start-up.
   End: no new calls, take-overs handed back, desks stopped (at most 10 s), the proxy last.
2. **Fake mode** builds none of them: the made-up browser of 5 with a few pictures drawn by `png.ts`, a made-up desk, the real gate, the real lease. `fake-bot-screen.ts` stays for the Hermes agents of fake mode until R7.
3. `packages/contract/src/engines.ts`: `score.screen: true`. The four rows of comments "R6 the screen" go.
4. `domain/score-agents/store.ts` and its route: the field `screen`. Turning it off ends the desk and the grants of its sessions that came from a browser card, in one transaction with the write. `score_grants` keeps only a hash of the key, so they are found by their approval: `place.kind` is `desk` or `shared-desk`. Removing an agent: the desk is stopped and its folder deleted; an id used again never gets the old sign-ins.
5. `domain/key-readers.ts`: a desk can read no key (no home, no network). No new reader; a test shows it. The shared browser's folder: the function 7 asked for.
6. `scripts/tool-gate-static.test.mjs`: `createDesks`, `createDeskProxy`, `checkedConnect` and `createWire` have only the listed callers. `scripts/process-starts-static.test.mjs`: `desk.mjs` starts the two programs of the box, and is listed with its reason.
7. `THIRD_PARTY_NOTICES.md`, if options or the X cookie part were adapted from Hermes' `launcher.sh` (MIT).
8. `docs/SETUP.md`: Xvnc and Chrome or Chromium: how to install them, what is missing without them. `docs/PLAN.md` "Done when", once seen by the owner. ARCHITECTURE: "Desks", with the picture in words of the overview.

## Tests
- `apps/server/test/score/r6-join.test.ts` with the made-up browser: a whole turn: open (card), read, type (card, "for this job"), a second click without a card, a link to another site (stopped, told, opened after a card), a picture, take-over and hand-back, done; and the same site in the shared browser: a card again, with the shared place on it.
- **Property:** the same story with Stop, restart, a browser crash and a take-over at random moments: no action twice, none without permission, no box left, one driver.
- Fake mode with network, process and DNS functions that throw: everything above works.
- Hermes agents' screens: every test unchanged.
- Extend 13 #15 (keys on pages, in pictures' names, in the proxy's list), the static route check (six new routes), `reused-ids.property.test.ts` (the desk's folder).
- **e2e** in fake mode: `e2e/score-screen.spec.ts`: the card, the live picture, take-over with the password, typing, giving back; the shared browser. One run at 390px. `bold-take-over.spec.ts` stays.
- The full check gates this task (decision 181).

## Live checks, by the lead with the owner present
Own `SCORE_HOME` and ports (decision 189); `node scripts/capacity.mjs` first and between the steps. Results with times and memory go to `docs/TASKLOG.md`. Stop at the first failure.
1. `SCORE_TEST_DESK=1`: the probe in the real box; then each wall taken away in a copy of the command line: the probe fails.
2. **From inside a desk**, with pages the lead wrote: `127.0.0.1` on 8740, 8741, 8790 and the test server's own port, the machine's LAN and Tailscale addresses, a public name that points to `127.0.0.1`, `file:///etc/passwd`, `chrome://settings`, the person's X display, WebRTC's list of local addresses. All must fail. Anything that works is a stop for R6.
3. Record the control line for the actions of 5, clean it, keep it as fixtures; correct the "(unverified)" names.
4. An agent with a cheap model that takes pictures, at most $2: read a public page, fill a form on a test page of the lead's.
5. Take over from a phone: sign in on a test page with a made-up password; give back; search every table, log and frame for the password.
6. Kill Score in the middle: no Xvnc, no Chrome is left; the next start says the right thing.
7. Three desks at once; the fourth waits; memory after an hour of being idle.
8. A Hermes agent's screen and its take-over still work.

## Invariants
`R6-8a`: from a desk nothing of this computer or its network can be reached (PROPERTY-TESTED for the parts; the live check's result is noted in the row). `R6-8b`: every path to the browser goes through the gate (PROVEN (static check)). `R6-8c`: after Score has ended, no desk process is left (live check 6; PROPERTY-TESTED with made-up programs).

## Bugs that could come back
Processes of a crashed start (`fixed-bugs-2` #61); a capability on, but the page asking the old engine (`docs/bugs/v2.md` row 36); routes without their guard (`server-contract.md`, the rows on routes).

## Out of scope
The look (9), installing programs (the owner does it), the person's own desktop.

**Done when** the "Done when" of the overview holds in fake mode and in live checks 1-8.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word; the live checks are the lead's exception, step by step with the owner's OK.
