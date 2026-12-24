# A real program as a connector (RT.R3-11)

For the lead, on a Score of its own: never the installed one. The tests run a real box with a made-up server; what they don't
do is fetch from the internet. Steps 4 and 5 do, so choose the packages and versions yourself and read what they are first.

**1. Before.** Each line must answer; the last one must show nothing.
```bash
/usr/bin/bwrap --version && systemctl --user is-system-running; npm --version; uv --version
systemctl --user list-units --all 'score-*-c-*'
```

**2. A Score of its own**, from the built `v2` checkout. `<empty>` is a new, empty folder; port 8760 must be free.
```bash
R=<empty>; ss -ltn | grep ':8760 '
SCORE_MODE=live SCORE_PORT=8760 SCORE_HOME="$R/home" SCORE_JOURNAL_DIR="$R/journal" SCORE_VAULT="$R/vault" \
  SCORE_WORKSPACES="$R/agents" SCORE_HERMES_HOME="$R/no-hermes" SCORE_HERMES_URL=http://127.0.0.1:9 pnpm start
```
Pair the browser and set a security password. Give it no key of a model.

**3. A program of yours, copied.** Put `apps/server/test/connector-programs/example-server.mjs` in a folder `$R/mine`. Connectors, Add your own,
"A program on this computer": command `node`, argument `example-server.mjs`, copied from `$R/mine`, network none, one variable with a made-up value.
- Before the yes: `pgrep -af example-server` shows nothing. The page shows every word, and of the variable only its name.
- Approve with the password: its tools appear, all at "ask". Note the time.
- Change `$R/mine/example-server.mjs`, then Test: nothing changes, since the copy runs.
- Change an argument: it waits for a yes again, with a card under the bell, and nothing runs meanwhile. “Keep what it stored” is there, not ticked.
- Enter `$R/mine/example-server.mjs` as the argument, without the copied folder: refused, and the sentence says what to do.

**4. `npx` with a fixed version.** Add `npx -y <package>@<version>` of an MCP server you know.
- Without the version the form is refused with a sentence.
- Fetch: takes how long? Afterwards nothing of it runs. Approve, then Test.
- Network none, then internet: what does it still do? With internet, an address of your own network must fail.

**5. `uvx` with a fixed version.** The same with `uvx <package>@<version>`. While it is fetched, the box sees the folder `uv` is in
(often `~/.local/bin`), read-only. A package that has to be built first is refused: that is meant.

**6. The end.** With one running:
```bash
systemctl --user list-units 'score-*-c-*'                                 # its unit
ss -ltnp 'sport = :8760'                                              # the number of this Score, and only this one
kill -9 <that number>; sleep 3; systemctl --user list-units 'score-*-c-*' # its unit is gone
```
Start Score again: the connector is still approved and starts at the next Test. Remove it: `$R/agents/desks/.connectors/<id>` is gone.

**7. After.** Stop this Score with Ctrl-C and look once more that no unit is left. Write into the report: the times of
start and fetch, which packages, what each needed (network, folders), and every sentence on the page that wasn't clear.
