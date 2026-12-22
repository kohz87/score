# RT.R6-3 - The desk: a box with a screen and a browser

Read `RT.R6-0-overview.md` first, then `docs/design/SPIKE-desk.md` (what task 1 measured; it wins over this brief), `runtimes/confine/args.ts` and `RT.R3-14-local-shell.md`. **Goal:** start, keep, limit and end one confined box per desk, and tell the truth about it after a crash.
**Size 2 h. Review: full** (it starts processes). Starts after 1. Beside 2, 4, 5. Paths are under `apps/server/src/desks/`.

## Part A: new files

**1. `box/desk.mjs`**: the program inside the box, run by Node, one file, no import but Node's own, at most 200 lines. It gets its plan as one JSON argument that Score wrote. In order:
1. Starts Xvnc on display `:1` of the box with the options of the rehearsal; waits for its socket.
2. Listens on `127.0.0.1` **of the box** and passes each connection on to the file socket `proxy.sock` (task 4 answers there). Bytes only, it understands nothing.
3. Starts the browser with the fixed switches below and pipes for the control line; passes the pipe's bytes to and from **one** client on `control.sock` (mode 0600). A second client is refused.
4. When one of them ends, it ends all and exits with a code that says which. Nothing is started again inside.

**Fixed browser switches**, one constant in `box/switches.ts`, with a reason per line: own profile folder, window place and size, the proxy for everything (no bypass, not even for `localhost`), no first run, no sign-in prompt, no sync, no background work, no QUIC, WebRTC only through the proxy, no extensions, no crash reports, no GPU. Rules that switches can't give go into a policy file bound read-only at Chrome's policy place inside the box **(unverified: `/etc/opt/chrome/policies/managed`)**: no `file:`, `chrome:` and `devtools:` addresses, no downloads, no uploads, no password saving for agents' desks, no printing.

**2. `box/start.ts`**: `startBox(id, deps)`: builds the command with `confinedCommand` (`network: false`), workspace = the desk's folder, program folders = Node's and the browser's; `confinementProblem` first. The process is started by the starter of R3-14, held back until its row in `score_desks` is committed, in a unit with 3 GB, 2 CPUs and 1,024 processes. No new file starts processes (`process-starts-static.test.mjs`).
The environment is `PATH`, `HOME` (in the box), `LANG`. **Nothing of Score's, no DISPLAY of the person.**

**3. `desk-folder.ts`**: `<base>/desks/<id>/` with `profile/` and `sockets/`. The base lies beside the workspace base (R1b), **never in Score's home**, which `confinementProblem` refuses to show. Mode 0700, owner checked, no links. Path lengths: a socket's path must stay under 108 bytes; a longer one is refused with a sentence at the start.
The profile stays between uses, so a sign-in the person made during a take-over lasts. "Forget this browser" deletes `profile/` when the desk is off.

**4. `desks.ts`**: `createDesks(deps): Desks` of task 1:
- One start at a time per desk; a second `open` waits for the first. At most **3** at once: "Three screens are already on. This one waits." The wait ends with the signal.
- Off after 15 minutes without `used`, never while a person has control or a tool call runs.
- `stop`: signal the group, 5 s, then kill by pidfd; `gone` only when pid **and** start time are no more.
- A browser that crashed: the desk is off; the next `open` starts it. Three crashes in 10 minutes: `unavailable` with its reason until the person presses "Try again".
- Start-up: open rows whose process still matches are ended before anything is opened; a foreign process with a reused pid is left alone.

**5. `desk-probe.ts`**: the four programs exist and the box passes R2-11's probe with this command line. In the box and without the browser: Score's home, the key, the person's home, `/run` and every TCP port of this computer can't be reached. Result for `GET /api/settings/sandbox`: ready, or one sentence ("Google Chrome isn't installed.").

## Part B: edits
`runtimes/confine/args.ts`: only if a file must be shown at another path inside (the policy file). Then a typed field for exactly that, checked to be Score's own file; no free arguments. R2-11's property test over the fixed list is extended. If the rehearsal needed `/opt` or a device, the same way.

## Tests (`apps/server/test/desks/*.test.ts`; a made-up bwrap and made-up programs, as R3-14's tests)
- **Property:** random orders of open, use, stop, idle time, crashes of each program and of Score: never more than three, never two boxes for one desk, nothing runs before its row is committed, nothing is left after the clean-up, `gone` only when it is true.
- The command line for random ids and folders: `confinedCommand`'s fixed list, no variable of the server, no network option, one plan argument. Ids with `../`, spaces, 256 characters.
- `desk.mjs` started by plain Node with made-up programs in a temporary folder: order, each one's end ends all, a second client on the control socket is refused, 100 MB through the pipe doesn't fill the memory.
- The switches: a snapshot with reasons; a static check that nobody else writes a browser's switches.
- **Real box, real Xvnc and browser**: only behind `SCORE_TEST_DESK=1`, run by the lead (8).
- Report: time to open with made-up programs; lines per file.

## Invariants
`R6-3a`: a desk has no network but the proxy's socket (PROVEN (static check) for the option; the live check proves the effect). `R6-3b`: no box runs without a row (PROPERTY-TESTED). `R6-3c`: `gone` is said only when the process is gone (PROPERTY-TESTED). `R6-3d`: at most three desks run (PROPERTY-TESTED). R2-11e (a folder swapped after the check) holds here too and stays COUNTEREXAMPLE (OPEN).

## Bugs that could come back
Processes left after a restart (`fixed-bugs-2` #61); a stop said too early (`fixed-bugs-3` #28); a quiet fall-back to a weaker way (`fixed-bugs-3` #76): a desk without its box is `unavailable`, never a plain browser.

## Out of scope
What the browser does (5, 6), the proxy's rules (4), other programs on the desk, a window manager unless the rehearsal needs one.

**Done when** the big property holds and the plan of `desk.mjs` matches the spike.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word.
