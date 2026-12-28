# A browser for coding agents: what to try with the real programs

Only the script has passed so far (28 Dec 2026, see there). The tests use made-up programs (`fake-screen.mjs`) over the real bridge, line and arguments, and the real box of the app
(`real-app.test.ts`). What the real Claude Code, the real Codex and the real desk make of it is open until the table below is filled in.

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
| Claude Code finds the server | `mcp__score_screen` tools in its first record, beside `--strict-mcp-config`; no question about them at "read-only" and "workspace-write" | |
| Codex finds the server | The `-c mcp_servers.score_screen.*` settings are taken, also by `exec resume`; `default_tools_approval_mode="approve"` works together with `approval_policy="never"` | |
| Pictures reach the model | Ask for something that only the picture shows, such as a colour. In both programs | |
| Length of an answer | A page with much text comes whole, or the program says that it cut it. Note its limit | |
| A long wait | Hold the screen as a person for 3 minutes: the call waits and goes on in both programs | |
| Width | `pnpm screen-check`, point `width` | Passed on 28 Dec 2026 |
| Cut-off button | The Codex agent notes it with a picture, the other one repairs it, and it is seen again as repaired | |
| Other sites, redirects, WebRTC, WebSocket, downloads | `pnpm screen-check`, points of these names | Passed on 28 Dec 2026 |
| Live reload | `pnpm screen-check`, point `live-reload`; then with the project's own development server | Passed on 28 Dec 2026; a real development server is open |
| The box | `npm run dev` of a common tool starts without a network. Note what it misses | |
| Prisma | `generate`, `migrate deploy` and the engine run without a network; note what they try to download | |
| Build | `npm run build` with 4 GB: time, and whether the memory is enough | |
| Time and memory | From "open" to the first page; memory of the app and of the desk together | |
