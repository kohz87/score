# A browser for coding agents: what to try with the real programs

The script passed on 28 Dec 2026, and two goals with both real programs on 29 Dec 2026 (see there). The tests use made-up programs (`fake-screen.mjs`) over the real bridge, line and arguments, and the real box of the app
(`real-app.test.ts`). The table below says what the real programs and the real desk made of it, and what is still open.

Use a made-up project with a web server in plain Node (`node server.mjs`, port 3000) and a page with one fault at 390 px. Use an installation of Score for tests, with a
data folder and a port of its own. It costs model turns on both plans.

## First the script

What needs only the real desk and box, without a model:

```
pnpm screen-check
pnpm screen-check --real
```

The first says what would start and starts nothing. The second plays the points of `scripts/screen-check/points.ts` (redirects, WebRTC, WebSocket, downloads,
width, live reload, other sites), then the 5 opt-in tests of the desk and the 13 of systemd, and prints passed or failed only. `--only width,desk` plays some.

**Result, 28 Dec 2026:** 13 of 13 passed. The points of systemd were left out: Score itself ran on that systemd, and one of them sets its variables. They are open.

- **It needs** Google Chrome, Xvnc, bubblewrap, python3, your user's systemd and 10 GB of free space. It says what is missing, and starts nothing then. No Docker; nothing is
  downloaded or installed.
- **Its own:** an installation id, a database and free ports, all in `~/score-screen-check` (`--folder` for another; it must be new). `score.service` and an installed Score's units are never touched.
- **Meanwhile** don't restart Score: one test sets `NODE_OPTIONS` and two more variables of your systemd for some seconds, to see that no agent gets them. One test of the desk opens a
  page with one made-up word on all addresses of this computer.
- **At the end,** also after Ctrl+C, its programs, units, variables and folder are gone; the last line says so. Only after `kill -9` look yourself: `systemctl --user list-units 'score-*'`
  and `systemctl --user show-environment`, and remove the folder.

## Steps

1. Add a Claude Code agent and a Codex agent that both work in that project. Turn on **Browser** for both, and say how the app starts.
2. Write a goal: the Claude Code agent repairs, the Codex agent looks after each round. Choose **Browser** for both under **More**. Start it.
3. Watch the agent's screen page during a round, take over once, and give it back.
4. Press **Stop** while the app runs. Then `systemctl --user list-units 'score-*'` has neither the app nor the desk.
5. Kill Score while the app runs and start it again. The same list is empty after the start.

**Result, 29 Dec 2026,** with Claude Code 2.1.358 and Codex 0.170.0 (Score was tested with 0.160.1), both at "workspace-write", on a made-up website in plain Node with 5 planted faults: steps 1 and 2 done, but the Codex agent
started and looked, and the Claude Code agent repaired. Of 3, the screen page was watched; taking over is open. 4 passed: all units were gone after 1 second. 5 is open. The goal was met in 1 round with 8 turns, 21.6 minutes after Start.

**Second run, 29 Dec 2026,** after the repair (decision 255): the same programs, project and goal, from its first commit. Met in 1 round with 5 turns, 9.9 minutes after Start, without a pause; 9 faults found and repaired, the 5 planted ones among them.
The Codex agent's first complete answer counted, after 2.8 minutes. Codex sent no notice and nothing that Score doesn't know, so three things were **not** seen with the real programs: a notice in the log, a name under the answer, and a step that is given again.
Three approvals: strip and card said who waits for a yes, with a link, and that it works again after the answer. The words of a pause weren't seen.

## An app with PostgreSQL and a build

1. On a computer without PostgreSQL the window says so. Run its command yourself. The package also starts a server of its own, which Score never uses.
2. Take a made-up Next.js project with Prisma whose packages are installed in the agent's folder. Tick **A database beside the app**, and under **Before it starts** list `npx prisma generate`, `npx prisma migrate deploy`
   and, only with a new database, the seed. Command: `npm run dev`.
3. Start a goal with a browser. Let the agent add a row, and look again in the next round: the row is there. Ask for a new database: it is gone.
4. End the goal: its folder in `desks/.app-data` is gone. `git status` and `node_modules` in the person's folder are as before.

The tests can use unpacked packages where PostgreSQL isn't installed: `apt-get download` those of the server, the client, libpq5 and liburing2, unpack each with
`dpkg -x` into one new folder and set `SCORE_TEST_POSTGRES=<folder>/usr` for `real-database.test.ts`.

## Points

| Point | What has to be seen | Result |
|---|---|---|
| Claude Code finds the server | `mcp__score_screen` tools in its first record, beside `--strict-mcp-config`; no question about them at "read-only" and "workspace-write" | Passed on 29 Dec 2026 at "workspace-write": it used seven of the tools without a question about them. "Read-only" is open; its first record was not looked at |
| Codex finds the server | The `-c mcp_servers.score_screen.*` settings are taken, also by `exec resume`; `default_tools_approval_mode="approve"` works together with `approval_policy="never"` | Passed on 29 Dec 2026, in a new session and in later turns, without a question. Its first complete answer was lost for a record Score didn’t know; repaired since (decision 255). In the second goal the first answer counted, but no such record came |
| Pictures reach the model | Ask for something that only the picture shows, such as a colour. In both programs | Probably, in both: they judged pale text and cards that cover each other. Not proven, as nothing was asked that only a picture answers |
| Length of an answer | A page with much text comes whole, or the program says that it cut it. Note its limit | Open: the pages were short |
| A long wait | Hold the screen as a person for 3 minutes: the call waits and goes on in both programs | Open for the screen. An approval of 22 seconds held up Claude Code’s other calls, which then went on |
| Width | `pnpm screen-check`, point `width` | Passed on 28 Dec 2026 |
| Cut-off button | The Codex agent notes it with a picture, the other one repairs it, and it is seen again as repaired | Passed on 29 Dec 2026 |
| Other sites, redirects, WebRTC, WebSocket, downloads | `pnpm screen-check`, points of these names | Passed on 28 Dec 2026 |
| Live reload | `pnpm screen-check`, point `live-reload`; then with the project's own development server | `pnpm screen-check` passed on 28 Dec 2026; a real development server is open |
| The box | `npm run dev` of a common tool starts without a network. Note what it misses | Passed for `node server.mjs` on 29 Dec 2026; `npm run dev` is open |
| Prisma | `generate`, `migrate deploy` and the engine run without a network; note what they try to download | Open |
| Build | `npm run build` with 4 GB: time, and whether the memory is enough | Open |
| Time and memory | From "open" to the first page; memory of the app and of the desk together | 29 Dec 2026, a small app in plain Node: “open” took 2.2 seconds at most. Most memory: app 34 MB, desk 442 MB, agent 644 MB; in the second goal 36, 353 and 753 MB |
