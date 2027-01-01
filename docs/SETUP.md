# Setup

Follow top to bottom on a fresh Linux machine (tested: Ubuntu 26.04.1 LTS, x86_64) to reach a running dev
server. Steps marked **(system)** need sudo or change things outside this repo. Everything else is
project-local.

## 1. Prerequisites

| Tool | Version | Why |
|---|---|---|
| git | any recent | source control |
| curl, tar, xz | any | Node download |
| Node.js | **24.21.0** (LTS "Krypton"; ≥ 22.22.2 works) | server, build, tests |
| pnpm | **12.9.1**, via corepack (pinned in `package.json → packageManager`) | package manager |
| Hermes Agent | v0.21.x | only for live mode; the fake mode needs none |

### 1a. Node 24 without sudo (user-local)

Installs into `~/.local/opt` and symlinks into `~/.local/bin`, which must be on your `PATH` (it is on
Ubuntu by default once the directory exists; log out and in if `node -v` is not found).

```bash
V=v24.21.0; D=node-$V-linux-x64
cd ~/.cache && curl -fsSLO https://nodejs.org/dist/$V/$D.tar.xz
curl -fsSL https://nodejs.org/dist/$V/SHASUMS256.txt | grep " $D.tar.xz\$" | sha256sum -c -
mkdir -p ~/.local/opt ~/.local/bin && tar -xJf $D.tar.xz -C ~/.local/opt && rm $D.tar.xz
for b in node npm npx corepack; do ln -sf ~/.local/opt/$D/bin/$b ~/.local/bin/$b; done
corepack enable --install-directory ~/.local/bin
node -v    # v24.21.0
```

(Any other Node manager works too: nvm, fnm, mise. The repo has a `.node-version` file.)

### 1b. pnpm

Corepack downloads the pinned pnpm on first use. To skip the interactive prompt:

```bash
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
pnpm -v    # 12.9.1
```

### 1b2. python3

Score calls `python3` (3.9+, standard library only) for kernel calls Node doesn't offer: atomic no-replace renames
(Knowledge moves, `renameat2`) and identity-safe signals and parent-death handling for coding agents (pidfds,
`PR_SET_PDEATHSIG`). Ubuntu ships it; set `SCORE_PYTHON` to use another interpreter. Without it, Knowledge moves and
coding-agent turns are refused with a clear message (everything else works).

### 1c. uv (Python tooling for the Hermes bridge plugin, user-local)

```bash
V=0.12.23; T=uv-x86_64-unknown-linux-gnu.tar.gz
cd ~/.cache && curl -fsSLO https://github.com/astral-sh/uv/releases/download/$V/$T
curl -fsSL https://github.com/astral-sh/uv/releases/download/$V/$T.sha256 | sha256sum -c -
tar -xzf $T && install -m 755 uv-x86_64-unknown-linux-gnu/{uv,uvx} ~/.local/bin/
rm -rf $T uv-x86_64-unknown-linux-gnu
uv --version    # uv 0.12.23
```

## 2. Install

```bash
git clone <repo-url> score && cd score
pnpm install            # uses the committed pnpm-lock.yaml; install scripts are off (see pnpm-workspace.yaml)
```

## 3. Run

```bash
pnpm dev
```

- Web: http://127.0.0.1:5173 (Vite; proxies `/api` to the server)
- Server: http://127.0.0.1:8740 (`GET /api/health` → `{"ok":true,...}`)
- Ports: `SCORE_WEB_PORT`, `SCORE_PORT`; bind host `SCORE_HOST` (default `127.0.0.1`).
- `SCORE_WORKSPACE_MAX_GB` (default 5): how large a folder may grow while a Score agent's command runs in it. Score stops a
  command that passes it, or that leaves less than 5 GB free on the disk, and says so. A folder that is over it already may
  still get 64 MB per command, so that one that cleans up can run.

## 4. Checks

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm license:check      # dependency license policy (see AGENTS.md)
pnpm check              # all of the above
```

## 5. End-to-end tests (Playwright)

```bash
pnpm e2e:install        # downloads Chromium to ~/.cache/ms-playwright (per-user cache, no sudo)
```

**(system)** Chromium needs OS libraries (73 packages on a minimal Ubuntu 26.04: atk, fonts, xvfb, …):

```bash
sudo env "PATH=$PATH" pnpm exec playwright install-deps chromium
```

Then:

```bash
pnpm e2e                # starts `pnpm dev` automatically if it is not already running
```

## 6. Coding agents (maintainers; see CLAUDE.md)

Score is written with Claude Code (`claude`, signed in with `claude auth login`): Haiku and Sonnet code, Opus reviews.
Nothing extra is needed beyond a signed-in CLI.

Codex CLI is not used to build Score any more, but Score can run it as a coding program in live mode (below). Its sandbox
needs the **system** bubblewrap on Ubuntu 24.04+, because AppArmor only lets `/usr/bin/bwrap` create user namespaces
**(system)**:

```bash
sudo apt install -y bubblewrap
codex exec --disable apps -m gpt-6.1-sol -s read-only "run: ls" # should list files, not fail with RTM_NEWADDR
```

## 6a. From other computers: the network door (optional, decision 280)
Score goes on working at `http://127.0.0.1:…` on its own computer exactly as before, and opens **also** at addresses you name, always by
HTTPS, on port 8798. It is off until you name one. Nothing has to be restarted to open or close it.

**Who you let in acts as you.** Score has no accounts: a paired browser reads every chat and can do nearly everything you can. Pair only people you would let sit at
your own computer. Set the security password first (`scripts/score password`): before that `scripts/score pair <address>` gives no link, and nobody can set the first one from another computer.

**Never forward this port on your router.** It is made for your home network and for Tailscale, not for the internet. The port that you forward for the phone app is another one, and Score
refuses to use the same for both.

### In your home network
On the computer Score runs on:
```bash
scripts/score password                 # once, if you have none yet
scripts/score door home                # finds this computer's home address, makes its certificate, opens the door
scripts/score pair 192.168.1.20        # a link for one browser: works once, for 15 minutes
```
If the computer has several home addresses, the second command lists them; name one: `scripts/score door home 192.168.1.20`. If
it has a firewall, allow TCP 8798 from your home network only.

**A fixed address.** In the router, reserve this computer's address (often "DHCP reservation" or "always give this device the same IP address"). With
another address the door is shut, `scripts/score status` says so, and you run `scripts/score door home` again.

**Once on each other computer: the certificate.** Open `http://192.168.1.20:8798` there (with `http`). The page has a download, `score-ca.crt`, and these steps:
- **Windows:** open the file, **Install Certificate**, **Current User**, **Place all certificates in the following store**, **Trusted Root Certification
  Authorities**. Windows shows a thumbprint (SHA-1) and asks. Restart the browser.
- **macOS:** open the file; Keychain Access adds it to the **login** keychain. Open the entry "Score local CA", **Trust**, **Always Trust**.
- **Linux:** Chrome: **Settings**, **Privacy and security**, **Security**, **Manage certificates**, **Authorities**, **Import**, and trust it for websites. Firefox, on every
  system: **Settings**, **Certificates**, **View Certificates**, **Authorities**, **Import**.

Before you trust it, compare the fingerprint that computer shows with the one `scripts/score door` shows on Score's computer: the file came by plain HTTP, and somebody in the same network could have
changed it. Or carry `~/.score/tls/ca.crt` over on a USB stick. It is a public file. Its private key, `ca.key`, never leaves Score's computer: whoever has it could pretend to be a computer
in a home network to those that trust it. As far as that computer's programs keep to its limits, it can't sign for websites, programs or mail of others. An authority that an older Score made has no such limits, so the door to your home network stays shut with it: run
`scripts/score tls --new-ca`, install the new `ca.crt` on each computer and remove the old one there. Then open the pairing link.

**If the browser warns where it didn't before,** stop. In another network, at a friend's for example, the same number can be another computer. Never click that warning away.

**Who is in the same network,** guests on your Wi-Fi too, can reach the page that asks for a pairing link and the download, and no more. Most routers
have a guest network that keeps guests away from your computers; use it.

### For family elsewhere, through Tailscale
They keep their own Tailscale network; you share this one computer with them.

1. **First close the other ports.** Sharing shares the computer, not one port. The policy that a new tailnet begins with allows everything (`"src": ["*"]`), and `*` includes the people you
   share with ([sharing](https://tailscale.com/kb/1084/sharing), [policy syntax](https://tailscale.com/kb/1337/policy-syntax)). They would reach SSH and every other program
   that listens on the Tailscale address. In the admin console, **Access controls**, replace that rule **before** you share:
   ```json
   "grants": [
     { "src": ["autogroup:member"], "dst": ["*"], "ip": ["*"] },
     { "src": ["autogroup:shared"], "dst": ["100.101.102.103"], "ip": ["tcp:8798"] }
   ]
   ```
   `100.101.102.103` stands for this computer's Tailscale address. Rules only add up, so no other rule, in `grants` or in `acls`, may have `*` or `autogroup:shared` as
   its source. If you have devices with tags, give them a rule of their own (`"src": ["autogroup:tagged"]`), and keep what your policy has for
   `ssh`. Check with a shared device that, for example, port 22 doesn't answer.
2. On this computer, with MagicDNS and HTTPS certificates on (admin console, **DNS**) and `sudo tailscale set --operator=$USER` done once:
   ```bash
   scripts/score door tailscale         # fetches the ts.net certificate and opens the door there
   scripts/score pair box.example.ts.net
   ```
3. In the admin console, **Machines**, this computer, **Share**, send the invitation. Your family accepts it with their own account (an
   owner or admin of their network has to) and then opens your pairing link. They install no certificate.

Score renews that certificate once a day while it runs, as far as it is due.

### Seeing, changing and closing it
```bash
scripts/score door                      # where it is open, or what is missing; the fingerprints of ca.crt
scripts/score door off 192.168.1.20     # one address; without an address, all
scripts/score door port 8799            # another port; browsers there have to be paired again
```
`scripts/score status` and `scripts/score pair` show the addresses too. Paired browsers stand in Settings › Remote access and security, each with the address it
uses ("192.168.1.31 via 192.168.1.20:8798"); remove one there. Links it made and
nobody used end with it; a passkey that was added there stays until you remove it under **Passkeys**. Closing an address doesn't unpair them: they work again when it opens.

What doesn't work through this door, whoever is paired: the web terminal, the trigger addresses for outside apps (`/hooks`), and the
plugin door of Hermes. Settings › Devices, where phones are linked, opens at a home address and not at the ts.net name. Shared pages (`/s/…`) need a paired browser. Passkeys work at the ts.net name, each for that address, and not at a number. A connector's
sign-in with Google can't come back to a number: do that on Score's own computer. What stands against whom: [threats/network-door.md](threats/network-door.md).

The settings are in `$SCORE_HOME/network-door.json`; remote mode (§6b) ignores them, for it listens on the network itself. `scripts/score tls --new-ca` makes a new authority and signs the
door's certificates again; every computer then has to install the new `ca.crt`. A home certificate is valid for 825 days; two weeks before its end `status` says so, and `scripts/score
door home <address>` makes a new one.

## 6b. Remote access (optional)
Instead of §6a: Score as a whole on the network, for example on a server without a screen.
Default is local only (`127.0.0.1`); a non-loopback `SCORE_HOST` without `SCORE_REMOTE=1` is refused. Build the web app first
(`pnpm build`); remote mode serves `apps/web/dist` itself.

Remote access is **HTTPS only**. Plain HTTP is not a secure context (the browser disables features Score needs, and the
pairing cookie and API keys would cross the network in clear), so over plain HTTP Score shows only an HTTPS setup guide
(`/setup/https`) and answers `/api` with `426 https_required`. Without a certificate it starts in guide-only mode and
serves nothing else. `SCORE_REMOTE_INSECURE_HTTP` was removed and is ignored.

Option A (recommended): Score's own certificate authority. Needs `openssl` on the Score machine.
```bash
SCORE_HOST=192.168.1.20 SCORE_PUBLIC_ORIGINS=https://192.168.1.20:8741 scripts/score tls
SCORE_REMOTE=1 SCORE_HOST=192.168.1.20 scripts/score start     # uses $SCORE_HOME/tls/server.{crt,key} automatically
```
The CA may sign only for private and Tailscale addresses, `localhost`, `.local`, `.lan`, `.internal`, `.home.arpa`, and the hosts that
these variables name when it is made, and only servers: no programs, no mail. For another public name or address later, run it with `--new-ca`. One from an older Score has no such limits: it goes on
working, and the command says to replace it.
`scripts/score tls` writes a local CA (`ca.crt`, `ca.key`; 10 years) and a server certificate (825 days, valid for
`SCORE_HOST`, the hosts in `SCORE_PUBLIC_ORIGINS`, `localhost` and `127.0.0.1`) into `$SCORE_HOME/tls/` (0700, keys 0600).
Running it again keeps the CA and only re-issues the server certificate, so devices stay trusted; `--new-ca` replaces both.
Then install **`ca.crt`** (public; download it from `https://<host>:8741/setup/https/score-ca.crt` or copy the file) on every
device: Windows (Install Certificate, Current User, Trusted Root Certification Authorities), macOS (login keychain, Always Trust), iOS
(install the profile, then Settings, General, About, Certificate Trust Settings), Android (Settings, Security, Install a
certificate, CA certificate), Linux/Chrome (Settings, Manage certificates, Authorities, Import). The setup guide page in
Score lists the same steps. When `SCORE_PUBLIC_ORIGINS` is unset, `scripts/score start` derives
`https://$SCORE_HOST:${SCORE_PORT:-8741}`; a `http://` value there is rewritten to `https://` when it uses these files.

Option T (recommended for phones and use away from home): **Tailscale, together with option A.** Devices on your tailnet
get a real Let's Encrypt certificate for the machine's `ts.net` name, so nothing has to be installed on them; the LAN
address keeps working with Score's own certificate. Score picks the certificate by the name the browser asks for (SNI).
Needs Tailscale on the Score machine with MagicDNS and HTTPS certificates on (admin console › DNS) and, once,
`sudo tailscale set --operator=$USER`.
```bash
scripts/score tailscale     # fetches the ts.net certificate into $SCORE_HOME/tls/tailscale/
SCORE_REMOTE=1 SCORE_REMOTE_ANY=1 SCORE_HOST=0.0.0.0 \
SCORE_PUBLIC_ORIGINS=https://192.168.1.20:8741 scripts/score start
```
`start` adds `https://<name>.ts.net:8741` to the public origins and sets `SCORE_TLS_NAMES_DIR` (a folder of
`<name>.crt`/`<name>.key` pairs) when that folder has a certificate. The server renews Tailscale certificates daily
(`tailscale cert` replaces them only when due) and picks up renewed files without a restart. `SCORE_HOST=0.0.0.0` (with
`SCORE_REMOTE_ANY=1`) is needed so Score answers on both the LAN and the Tailscale address; Host/Origin checks and pairing
still apply to every request.

Option B: your own certificate (reverse proxy, Tailscale, a CA you run), e.g. with Tailscale:
```bash
tailscale cert myhost.tailnet.ts.net        # writes myhost.tailnet.ts.net.crt / .key (run by you, not by Score)
SCORE_REMOTE=1 SCORE_HOST=100.x.y.z SCORE_PORT=8741 \
SCORE_TLS_CERT=$PWD/myhost.tailnet.ts.net.crt SCORE_TLS_KEY=$PWD/myhost.tailnet.ts.net.key \
SCORE_PUBLIC_ORIGINS=https://myhost.tailnet.ts.net:8741 pnpm --filter @score/server start
```
Browsers then use the `https://` address; the same port answers plain HTTP with the guide.
Wildcard binds (`0.0.0.0`, `::`) additionally need `SCORE_REMOTE_ANY=1`. `SCORE_PUBLIC_ORIGINS` is a comma-separated list
of exact origins (scheme, host, port) browsers use. The bridge plugin keeps using loopback (`SCORE_BRIDGE_PORT`, default
8740). Type `pair` in the server terminal to mint another pairing link; manage and revoke browsers in Settings.

## 6d. One Score per team, and apps that start jobs (PLAN 11.1d, D14–D16)
Score is built for one team of agents on one machine: one Score, one set of Hermes profiles. Since 3.4.0 that Score can
hold more than one team room (Team room ▾ › New team…), each with the agents you choose and its own lead; they share the
agents, their Hermes profiles, memory and credentials. For a team that works for other people (a client, a product),
give it its own small VM:
- **A VM** with Score and Hermes as in §1–§9, running as the service in §9a.
- **Docker for the agents' work**: set each profile's Hermes terminal backend to Docker so commands run in a
  container, not on the VM itself (Team › agent › Where it works, PLAN 11.8a). What Docker confines depends on the
  Hermes tools: the agent's card says exactly what is confined.
- **Reaching Score**: Tailscale (`tailscale serve` for your devices) or remote mode (§6b, HTTPS with your own
  certificate). In local mode Score listens on loopback only.

**Webhook triggers** (Settings › Tools and triggers): an app calls `POST <Score address>/hooks/<trigger id>` with a
Standard Webhooks signature made with the trigger's `whsec_…` secret. Score shows the secret once when the trigger is
made (and again only to a paired browser); it is sealed in `~/.score/score.db` with the key in `~/.score/sealing.key`
(owner-only; back it up with the database or rotate the secrets after a restore elsewhere). The app must be able to
reach that address:
- **Remote mode**: `/hooks/*` is the only path an unpaired caller can use, and only with a valid signature.
- **Local mode**: the address is `http://127.0.0.1:…`; an app elsewhere needs a tunnel to it (for example
  `tailscale funnel` for that one path, or the app running on the same VM).
**Who gets this?** in the trigger's form: one agent (each call is a job of its own in that agent's chat) or a team (its
lead takes the jobs). When that agent or team is gone or archived, calls are refused with `409 target_gone` and the
trigger's card says why; choose again under Edit. Triggers from before that choice go to the team they had.

The app may ask how its work is doing: `GET <Score address>/hooks/<trigger id>/work/<jobId or queueId>`, signed like a call but
over `<webhook-id>.<timestamp>.GET /hooks/<trigger id>/work/<id>`. The answer is `{"state":"queued"|"working"|"waiting"|"ended"}`,
up to 60 times a minute per trigger.

Report-back needs the app's tool server (MCP): for a Hermes agent in the Hermes profile of whoever gets the calls, the
team's **lead** or the one agent (`hermes --profile <name> mcp add …`, with its token kept by Hermes), for a Score agent
under Connectors. Score names the tool and the arguments. Codex can't report back.

## 6c. Web terminal (optional, PLAN 7.3)

Off by default; start Score with `SCORE_TERMINAL=1` to enable it (Settings › Remote access shows the state). It uses
`node-pty`, a native module with no Linux prebuilt binary, so it is an optional dependency that `pnpm install` compiles
(`allowBuilds` in `pnpm-workspace.yaml`). That needs a C++ toolchain: on Ubuntu `sudo apt install build-essential python3`
(system-level: ask the owner first). Without one, `pnpm install` still succeeds; Score then reports the terminal as
unavailable ("node-pty not built"). After installing a toolchain run `pnpm rebuild node-pty`. The terminal also needs HTTPS (remote
mode), and a security password set on the Score machine with `scripts/score password`: a password set from a browser does not
unlock it. Opening a terminal asks for that password or a passkey every time; the shell runs as the user that runs Score.

## 6e. Connectors that are programs (optional)

They run on Linux in a box of the **system** bubblewrap (section 6) with limits from the person's systemd session. Check both with
`/usr/bin/bwrap --version` and `systemctl --user status`. Without one of them nothing starts, and the connector's page says why.
Docker isn't used. `npx` packages need the npm that came with Score's Node, `uvx` packages need `uv` (in `/usr/bin`, `/usr/local/bin`
or `~/.local/bin`) and `/usr/bin/python3`. Their folders are in `desks/.connectors/` where Score keeps the agents' folders.
After an update of Node or Python the programs that use it wait for a new yes, with a card under the bell.

## 7. Live mode against Hermes

Score talks to the Hermes gateway's API server. **(system: these write Hermes config.)**

```bash
# One key per Hermes profile; Score keeps its copies in ~/.score/hermes-keys/ (0600).
umask 077; mkdir -p ~/.score/hermes-keys
python3 -I -c 'import secrets;print(secrets.token_urlsafe(32))' > ~/.score/hermes-keys/default
hermes config set API_SERVER_KEY "$(cat ~/.score/hermes-keys/default)"     # enables the API server
hermes gateway restart
curl -s http://127.0.0.1:8642/v1/health                                    # {"status": "ok", ...}

# For every other profile Score should drive (no restart needed):
P=<profile>
python3 -I -c 'import secrets;print(secrets.token_urlsafe(32))' > ~/.score/hermes-keys/$P
hermes -p $P config set API_SERVER_KEY "$(cat ~/.score/hermes-keys/$P)"
```

Check that each profile's `model.default` is a model your provider actually serves
(`curl -s -H "Authorization: Bearer $(cat ~/.score/hermes-keys/default)" http://127.0.0.1:8642/api/model/options`).

Install the Score bridge plugin (Python, no runtime dependencies) into every profile Score should observe: follow
`hermes-plugin/README.md` (link or copy `hermes-plugin/score_bridge` into `<profile home>/plugins/score-bridge`, then
restart that profile's gateway). Then start Score with `SCORE_MODE=live pnpm dev`. From another machine, reach it through
an SSH tunnel (`ssh -N -L 5173:127.0.0.1:5173 <user>@<host>`); Score itself only listens on 127.0.0.1.

## 8. Creating agents from Score (Team › Add agent)

**Updating the plugin on a profile:** replace the files, then reload it with `hermes -p <profile> plugins disable score-bridge` and `hermes -p <profile> plugins enable score-bridge`. A `gateway restart` of one profile doesn't reload its code. Score refuses subagents until the plugin it hears from has the guard.

Score creates agents with `hermes profile create` and installs its bridge plugin into each one through
`hermes plugins install`, pinned to a URL and ref you choose. Set both before using **Add agent**:

```bash
export SCORE_BRIDGE_INSTALL_URL='file:///home/<you>/score#hermes-plugin/score_bridge'   # or https://<host>/<you>/score.git#hermes-plugin/score_bridge
export SCORE_BRIDGE_INSTALL_REF=<full 40-character commit hash>   # e.g. $(git -C ~/score rev-parse HEAD)
```

If Score runs with a custom `SCORE_HOME`, start Hermes with the same `SCORE_HOME`: the plugin reads its token and writes its spool there (default `~/.score`).

Without them, Add agent stops with "Configure a pinned bridge installation URL first." Agent management works on
this machine or over remote access (always HTTPS). Deleting an agent keeps a private
export in `$SCORE_HOME/profile-backups/` (it omits credentials and is not a full undo).

## 9. Run Score every day (built app, one port)
`pnpm dev` is for development. For daily use build once and serve everything from one loopback port:
```bash
pnpm build           # builds apps/web and typechecks the server
pnpm start           # http://127.0.0.1:8740 (SCORE_PORT to change); prints a one-time pairing link
```
`pnpm start` sets `SCORE_SERVE_WEB=1` (`NODE_ENV=production` does the same), so the server serves `apps/web/dist` and the API
on the same port, with SPA fallback. It runs the TypeScript sources through `tsx` (the same runner as `pnpm dev`). Set
`SCORE_MODE=live` for a real Hermes (default is `fake`).

To see how every kind of content looks in a chat, start fake mode with `SCORE_DEMO_SAMPLES=1`: it adds a room “Rendering
samples” and a direct chat with designer, work for the other pages, and two apps: a stand-up timer, and a cost dashboard
with a new version that waits. Each comes once per data folder. Live mode ignores it. In fake mode, `[fake:timer]` or
`[fake:dashboard]` in a message to one of Score's own agents has it write such a page, to save as an app.

The agents of fake mode run on Score's own engine, with a made-up model. `SCORE_FAKE_HERMES=1` adds one agent, `keeper`, on a
made-up Hermes, for the tests of what Hermes still has; it goes with that code. Fake mode without it knows no Hermes.

Launcher (background process, PID file `$SCORE_HOME/score.pid`, log `$SCORE_HOME/score.log`):
```bash
scripts/score start     # start in the background and print the first pairing link
scripts/score status    # running? pid and URL
scripts/score pair      # mint a fresh pairing link (SIGUSR2 -> 0600 file in $SCORE_HOME; no network endpoint)
scripts/score password  # set or reset the security password (guards pairing, renewing and terminating devices)
scripts/score logs [-f] # last 100 log lines, or follow
scripts/score restart   # stop, then start (or `systemctl --user restart score` when installed as a service)
scripts/score stop
```
Put it on your PATH if you like: `ln -s "$PWD/scripts/score" ~/.local/bin/score`.

To run Score as a service instead, see 9a below. Once it is installed, `start`, `stop`, `restart` and
`status` act on the service, and `pair` and `logs` work as before.

### 9a. Run Score as a service (starts at boot, restarts after a crash)

The first `scripts/score start` you type in a terminal (when the systemd user manager is reachable and no service is
installed) asks `Run Score as a service ... [Y/n]`. Enter or `y` runs `service install` below with your current
environment; `n` is remembered in `$SCORE_HOME/service-prompt` and Score starts as usual (`service install` clears that
note). It never asks from scripts, pipes or `nohup`, or when `SCORE_NO_SERVICE_PROMPT=1`. Settings › About shows
"Runs as a service: Yes/No" and the install command.

The launcher installs a systemd **user** service, the same kind as `hermes-gateway.service`. Build first (`pnpm build`), set
the variables you normally start Score with, and run:
```bash
SCORE_MODE=live SCORE_REMOTE=1 SCORE_HOST=192.168.1.20 scripts/score service install
loginctl enable-linger "$USER"      # once: start at boot without a login (install warns when it is off)
scripts/score service status        # state, enabled, MainPID, URL, linger
```
`install` writes `~/.config/systemd/user/score.service` and a private environment file `~/.config/score/score.env` (mode 600)
holding `SCORE_HOME`, every `SCORE_*` variable set in the shell that ran `install`, and your `PATH` as it is then (systemd has
no shell `PATH`, and Score runs `hermes`, `git`, `tmux` and the coding CLIs from it). Nothing else from your environment is
copied. It then enables and starts the unit, waits for the server and prints the address and the pairing link. A
launcher-started Score must be stopped first (`scripts/score stop`): the two never run side by side.

- To change settings, run `install` again with the new variables: it rewrites both files, says which variables changed
  (names only) and restarts.
- After `git pull` and `pnpm build`: `scripts/score restart` (a clean stop drains for up to about 45 s).
- Logs: `scripts/score logs [-f]` (the unit appends to `$SCORE_HOME/score.log`); `journalctl --user -u score` shows systemd's own messages.
- If it keeps failing, systemd gives up after 5 starts in 5 minutes: read the log, fix the cause, then `scripts/score start`
  (it clears systemd's start limit first, so you don't have to wait).
- Remove it: `scripts/score service uninstall` (keeps `score.env`; `--purge` deletes it too). The launcher then runs Score again.
- Once installed, `start`/`stop`/`restart`/`status`/`pair`/`logs` follow the service's `SCORE_HOME` even from a shell that
  doesn't set it.
- `scripts/score run` is the foreground form the unit uses; run it in a terminal to see Score's output directly.

Upgrades: stop Score (`scripts/score restart` after the build does stop and start in one step), back up `$SCORE_HOME` (at least `score.db`, `score.db-wal`/`-shm` if present, and `media/`), `git pull`,
`pnpm install && pnpm build`, start again. Migrations run automatically at start and are forward-only, so keep the backup
if you may want to go back to the previous version.

Knowledge vault (PLAN 6.2): notes live in `~/score-vault` (override with `SCORE_VAULT`), plain Markdown in a git repository
Score creates on first use. It needs `git` on the PATH; without it notes still save but there is no history. Back the folder
up like any other (it is the source of truth; Score's index of it is disposable). What agents remember is in it too, under `Memory/<agent>/`. New notes there stay out of
its Git (Score adds a line for each agent's folder to `.git/info/exclude`), and their versions are in `score.db`, so a full backup
has the folder and `score.db`. What Git had there before stays in it. Score never rewrites, prunes or expires anything in that repository.
If the folder is missing or empty although it had notes, Score takes its disk as not connected: Knowledge stays off and nothing is
written. Connect the disk and start Score again, or put any file into the folder to begin with an empty one. Fake mode uses a temporary seeded vault.

Agent workspaces: a new coding agent without a folder of its own gets `<base>/<agent id>`. The base is `SCORE_WORKSPACES` (a
full path or `~/…`), else the one saved in Settings, else `~/score-workspaces`. Existing agents keep their folder. It can't be in
or around the folders of Score, its journal, Hermes, SSH, Codex, Claude or Gemini. Fake mode uses a temporary folder.

Do not `VACUUM` `score.db` by hand. The message search index (`message_fts`) is keyed on the implicit rowid of `messages`,
which a VACUUM may renumber. Score checks the index at every start and rebuilds it when it no longer matches, but a manual
VACUUM while Score runs can still leave search wrong until the next start.

### Orchestrations: the execution journal and restoring a backup (PLAN 7.5)

Orchestrations start Hermes runs on their own, so Score keeps an **execution journal** outside `$SCORE_HOME`:
`$SCORE_JOURNAL_DIR`, else `$XDG_STATE_HOME/score/execution-journal`, else `~/.local/state/score/execution-journal`
(fake mode keeps it inside the home; it starts no real runs). It records, before the effect, each admission, each run
handle Hermes returned and each Stop. On every start Score compares it with the database; anything the database lacks
(a database restored from a backup, a lost Stop), an unreadable journal, or a journal that vanished puts a **global
admission fence** on all orchestrations until you review the list in Settings and lift it. The journal is compacted daily
(only reconciled entries) and raises a size alarm at 50 MB.

**Restore `$SCORE_HOME` only with `scripts/score restore <backup-folder>`** (Score stopped; the folder must contain
`score.db`). It keeps the current home next to the restored one (`<home>.before-restore-<time>`) and leaves a marker so the
next start fences admission and marks execution history untrusted. A restore done any other way (copying files back by
hand, a filesystem rollback) on the same host and boot **cannot be detected**: Hermes runs Score started after the backup
was made are then unknown to Score and may still be running. This is the wording Settings › Backup repeats.

**After `SCORE_HOME` was moved to another path, phones have to be linked again** (Settings › Devices), as after a restore: Score can't tell a moved folder from a copy, so it shuts the
door for phones and removes them all at the next start.

### Score 4 and a folder of Score 3 (RT.R2-1)

Score 4 (branch `v2`) needs a `SCORE_HOME` of its own. It refuses a folder that Score 3 used, before it writes anything there:
"This folder belongs to Score 3. Version 2 needs a folder of its own: set SCORE_HOME to a new one." A start, `look reset` and
`installation reset-history` all check this.

It can say so about a folder it made itself: when its very first start there was cut off while the installation registry
(`<journal dir>/installations.json`) was damaged. Nothing was stored in that folder yet, so the simplest way out is another
new folder. To keep this one, repair the registry first (next section), then start once with the folder's full path:

```bash
SCORE_HOME=/full/path/of/that/folder SCORE_V2_ACCEPT_HOME=/full/path/of/that/folder scripts/score run
```

`SCORE_V2_ACCEPT_HOME` counts only when it names this same folder, and is not needed again after that start. **Never set it to a
folder Score 3 still uses:** its database is upgraded, and Score 3 can't open it again.

The installed service never gets this variable: `scripts/score service install` says "Not saved for the service" and leaves it
out. Do that one start with `scripts/score run`, stop it with Ctrl+C, then start the service.

### Keys for Score's own agents (RT.R2)

A model provider's key is saved in Score, sealed with `$SCORE_HOME/sealing.key`. **A copy of the whole folder opens every saved
key**, so keep a backup as safe as the keys themselves. Without `sealing.key`, or with a damaged one, Score still starts: the
provider says that its key can't be read, and the key has to be entered again or the file put back.

For a start by hand a key can come from the environment instead. `<ID>` is the provider's id in capitals, with `_` for `-`, and
the address it may be sent to is required:

```bash
SCORE_KEY_EXAMPLE=... SCORE_KEY_EXAMPLE_ORIGIN=https://models.example scripts/score start
```

Score takes these out of its environment before it starts any program, and never stores them. The installed service doesn't
get them either (`service install` names each one it leaves out): save the key in Score for a service.

### Where the commands of Score's own agents run (RT.R3)

Each agent has one of two sandboxes. Score installs nothing and pulls nothing itself; `GET /api/settings/sandbox` says what is missing.

- **Docker** (every new agent): Docker on this computer, usable by the user Score runs as (see "Running agents in Docker" below), and
  one image, pulled once (Node 24, Git, Python 3.11):

  ```bash
  docker pull node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f
  ```

  Score runs the image only under this digest. Without Docker or the image, agents set to Docker have no shell and no file tools;
  they still answer, open web pages and use MCP servers.
- **This computer**: the system's bubblewrap (`/usr/bin/bwrap`, section 6) and python3 (1b2). At each start Score tests that its walls stand.
  Without it this choice can't be made, and an agent that has it gets no shell and no file tools. With user units
  of systemd a command also has a memory limit for all its processes together; without them it has none, and the setting says so.

Neither replaces the other. An agent also needs a folder: a new one has its own; one without takes "Make a folder", or one of yours.

### Connectors that sign in through the browser (RT.R3-10)

Add the connector by its address and press Test; when the service wants a sign-in, the page offers it. It asks for the security
password. The service sends the browser back to the address Score is open at, so that address decides whether it works:

| Score is open at | Any service | Google |
|---|---|---|
| `http://127.0.0.1:8740` or `localhost`, on its own computer | yes | yes |
| the same through an SSH tunnel (`ssh -L 8740:127.0.0.1:8740 …`, the same port at both ends) | yes | yes |
| `https://<name>`, for example Tailscale's `….ts.net` name | yes | yes |
| `https://192.168.…` (remote mode by number), or a name such as `score.local` | yes, if the service takes it | no |
| `http://` at any other address | no | no |

Where it can't work the page says so. Sign in once from an address that works: the sign-in is stored on the server and holds for every
browser. Finish it in the browser where it began. Score opened from a phone's home screen may come back in the phone's browser
instead; then start it in that browser, once it is paired.

**Gmail and Google Calendar** need a client of your own, once: follow "Personal mode onboarding" in
`https://developers.google.com/workspace/guides/configure-mcp-servers`. Choose the kind "Web application", enter the return address that
Score shows (one for each address you use Score at), agree to the "Google API Services: User Data Policy", and leave "Use this client for an AI-powered agent" on. Then type its ID and secret in Score.
While the client is in "Testing", Google may ask for a new sign-in every seven days. When a connector says that Google's server refused
the sign-in, that setting is the first thing to look at.

A connector on your own network may use private addresses, and `http://`, only on its own computer; a sign-in service elsewhere needs `https://`.

Tokens and client secrets are sealed in `score.db` with the key in `sealing.key`, like every other secret; sign in again after a restore
without that key.

### Telegram (RT.U5-2, optional)

Nothing to install and no port to open: Score itself asks `https://api.telegram.org`, so this computer needs to reach that address on
port 443, and only that one. The token is stored encrypted like a provider's key (`sealing.key`). A bot can have one reader:
a second Score with the same token, or a webhook, takes the messages away. In fake mode Telegram is made up inside the server.
After restoring an older database, look at the card: messages Telegram still has come again.

### Code (RT.U4)

The page Code opens the folder of an agent, or a project. Reading and saving files needs nothing. The terminal, Git and reviews run in
the **Docker** sandbox above, without network, also when the folder's agent works in the other one: without Docker or its image each of
them says so, and files still work.

**Push and pull** are the exception: they need `git` on this computer, for only there is your sign-in. Score starts it on a copy of its
own, never in the folder, after you allowed the card. It uses what your own Git and SSH use. A key with a passphrase needs the agent of
your SSH session: the installed service only has it when `SSH_AUTH_SOCK` is set for it. Git asks nothing here: a sign-in that would
ask fails, with a sentence.

What Code keeps in `$SCORE_HOME/code/`, all of it part of a backup of that folder:
- `undo/`: what you discarded, for 7 days. Without it “Undo” can't bring it back.
- `before/`: what stood in a file before one of Score's own agents changed it, for “Undo these changes”: 7 days, at most 500 MB. No file that
  may hold a key is in it.
- `<key>.git`: Score's copy for push and pull, one for each folder. It can be deleted while Score is stopped, and is made again; the next
  question may then list more commits. It goes with the project or
  the agent it was made for, together with your yes to its address.
- `transfer/` and `bin/`: only while something runs.

Commands, their output and answered questions are kept for 30 days, at most 500 of a folder. After a restore, what was running is called lost.

To look at the page without Docker: fake mode with `SCORE_DEMO_SAMPLES=1` has a sample project with a made-up terminal, Git and remote.

The check with the real Docker, for the lead (temporary folders, a folder as the remote, no network, no model; it prints how long each
large step took, and needs about 3 GB in `/tmp` for a while, which is memory where `/tmp` is a tmpfs):

```bash
SCORE_REAL_DOCKER=1 pnpm --filter @score/server exec vitest run --reporter=verbose test/code/real-docker.test.ts test/score/sandbox-real.test.ts
```

### Installation identity and the journal folders (PLAN 7.7a)

Each Score home has an **installation id** kept outside the home, in `<journal dir>/installations.json` (with a
`manifest.json` in each installation's own folder `<journal dir>/<id>/`, so a lost or damaged registry is rebuilt from the
manifests). The home keeps a copy in `installation.json`. The orchestration journal now lives in `<journal dir>/<id>/`
(`journal.ndjson`, its lock, `launches/` for coding-run receipts); the first start after the upgrade copies this home's
records out of the old shared `journal.ndjson` and writes a `cutover` record there (the old file stays as a read-only
witness; `scripts/score restore` follows the cutover). Nothing to do for you.

A home at a **path Score does not know** (a moved, renamed or copied folder) starts, but all orchestration and coding
admission is blocked and the fence cannot be lifted. Say which it is, with Score stopped:
`scripts/score installation confirm-move` (same installation, new folder: keeps its journal) or
`scripts/score installation confirm-copy` (a copy: gets its own id and its inherited run history is marked untrusted).
`scripts/score installation status` shows what the home and the registry say. If the registry is corrupt and no manifest
survives, Score refuses admission until you restore `installations.json` from a backup.

**When Score holds all agent work.** A confirmed copy, and a home whose execution journal is missing or holds less than the
database and the launch folders witnessed (deleted, replaced, truncated), freeze: no orchestration step is sent, no Stop is
delivered, no coding run is admitted or recovered, and no process is signalled. The fence screen and each coding agent's card
say "Score is holding all agent work: <why>. Run scripts/score installation reset-history to continue." Nothing is
reconciled or retired automatically in these states: Score can't tell what ran, and doing nothing can't repeat or misdirect
work. With Score stopped, `scripts/score installation reset-history` (it asks you to type `reset`; `--yes` skips the question
for scripts) retires every unfinished orchestration step, owed Stop, start request, coding process record and launch in the
database, moves the old journal and launch folders into `history-before-reset-<time>/` beside a fresh journal whose first
record is a permanent `history-reset`, and lifts the freeze. Nothing it retired is ever sent, stopped or signalled again, so
check Hermes and your coding services yourself for anything the old history started that may still be running.

### Coding runs as supervised services (PLAN 7.7a)

In live mode, every coding run (Codex) starts as a transient **systemd user service**
(`score-<first 8 characters of the installation id>-c-<launch id>.service`) with a small supervisor inside it. When Score
stops or crashes, the service stops the CLI and every process running inside it, and Score confirms from the service's
control group that nothing is left before it calls a run finished. Work a tool hands to another service, a scheduler or a
background daemon runs outside that group and isn't covered. It needs, on the host: a reachable user manager
(`systemctl --user`), cgroup v2, **linger** (`loginctl enable-linger $USER`, so the manager outlives your login), Python 3,
`systemd-notify`, `$XDG_RUNTIME_DIR` and a socket path under 100 bytes. Score checks all of this at start and shows the
result, with **Check again**, on each coding agent's card in Team.

**When the check doesn't pass.** The first time it passes, Score remembers that for this installation (a small file,
`unit-capable.json`, beside the journal in `<journal dir>/<id>/`, outside the home). From then on:
- A later failure (linger turned off, no user manager, no `$XDG_RUNTIME_DIR`) **pauses** coding agents. New coding
  messages are refused (`422 coding_paused`) and the card says what is missing and offers **Check again**. Score never
  falls back to the process-group engine behind your back on a host that has run supervised services. Fix the host and
  choose Check again; runs resume.
- An installation that has never passed (for example a host without a user manager at all) runs coding agents with the
  process-group engine and says so on the card: "tools a coding CLI started may keep running until Score restarts and
  stops them". That engine keeps its earlier limits: it signals the processes Score recorded for the run (through
  pidfds), not everything the CLI started, and its proof is the group, not a control group.
- There is no setting that forces the process-group engine in production (decision 70).
- Score saves the pass before it starts the first supervised service. If the file can't be written (disk full), coding
  stays paused and Score retries the write; it also recognises an installation that has run supervised services from
  its journal and database, so losing the file doesn't re-open the process-group engine.
- Restore, journal and installation uncertainty (an unresolved fence in Score) stops every coding launch, whichever
  engine would run it, also at the moment of release.

Receipts and the single-use spec files live outside the home (`<journal dir>/<id>/launches/…`,
`$XDG_RUNTIME_DIR/score/<id8>/launches/…`). To inspect a stuck service: `systemctl --user list-units 'score-*-c-*'`.

Tests: `SCORE_TEST_SYSTEMD=1 pnpm --filter @score/server test coding-units-systemd coding-systemd` runs the opt-in suite
against the real user manager. Its units are named `score-test-<random>-…` and always stopped and reset by the test.
`SCORE_TEST_CLI_HELP=1 pnpm --filter @score/server test coding-worker-policy` asks the installed coding CLIs for
`--help` (no prompt, no model) and checks that every flag Score relies on is still documented there.

### Running agents in Docker (PLAN 11.8a, optional)
An agent page's "Runs on" can switch a profile to Hermes's Docker backend. It needs Docker on this machine and the
user Score and Hermes run as in the `docker` group (`sudo apt-get install -y docker.io`, `sudo usermod -aG docker
$USER`). Group membership is root-equivalent on this machine. A systemd user service (`score.service`, the gateways)
only gets the new group after the user's systemd manager restarts: log out and in, or reboot. Until then Score answers
"Docker isn't installed or running on this machine". Hermes pulls `nousresearch/hermes-sandbox:desktop` (≈ 4.4 GB) on
first use. What Docker does and doesn't separate is shown on the agent page and in ARCHITECTURE D7.1.

### An agent's Bot Desktop (3.3.0 screen, 3.17.0 take over; optional)
Hermes gives each profile its own headless Xfce screen (TigerVNC on a private socket) that the agent's `computer_use`
and headed browser act on. Score shows it on Screens and lets you take it over behind the security password. It needs
these system packages once (Hermes' own list, about 54 packages; the owner runs it, it needs sudo):

```bash
sudo apt-get install -y --no-install-recommends tigervnc-standalone-server xfce4-panel xfwm4 xfdesktop4 xfce4-settings xfce4-terminal dbus-x11 x11-xserver-utils x11-utils x11-xkb-utils xauth fonts-dejavu-core
```

Then start a profile's screen with `hermes -p <profile> computer-use screen start` (`status` / `stop` likewise). First
installed and started for `gem38` on 2026-11-05.

### Screens of Score's own agents (v2, RT.R6; optional)
An agent of Score's can have a browser on a screen of its own. It needs on this computer:
- **Google Chrome** at `/opt/google/chrome/chrome` (the package `google-chrome-stable` from google.com/chrome). Chromium doesn't do: Score's rules are
  put where Google Chrome looks for them.
- **TigerVNC's Xvnc** at `/usr/bin/Xvnc`: `sudo apt-get install -y tigervnc-standalone-server`. The desktop packages above aren't needed for it.
- The system's **bubblewrap**, python3 and a systemd user manager, as for commands on this computer (section 6, 1b2).

Score only starts these programs; it ships nothing of them. Without one of them everything else works: the agent has no browser tools, its
screen says which program is missing, and Score looks again when the page is opened. A screen takes up to 3 GB; at most three run at once.
Folders: `<workspaces>/desks/<agent>/`, with what the browser keeps; no agent may have one as its workspace.

Tests with the real programs, for the lead: `SCORE_TEST_DESK=1`, see `docs/briefs/RT.R6-8-live-checks.md`.

## Changelog of this file
- 2026-12-23: Code: what it needs, what it keeps in `$SCORE_HOME/code/`, and its check with the real Docker (RT.U4-9).
- 2026-12-23: Google Chrome and Xvnc for the screens of Score's own agents (RT.R6-8).
- 2026-12-23: Docker's image and bubblewrap for the commands of Score's own agents (RT.R3-15).
- 2026-12-26: after `SCORE_HOME` was moved, phones have to be linked again (A0).
- 2026-12-24: a coding program that left Score needs nothing any more; bubblewrap is for Score's own agents only (RT.CC-10).
- 2026-12-23: `SCORE_KEY_<ID>` with `_ORIGIN`, what the service leaves out, and what a copy of the folder opens (RT.R2-12).
- 2026-12-22: Score 4 refuses a folder of Score 3; `SCORE_V2_ACCEPT_HOME` (RT.R2-1).
- 2026-11-05: an agent's Bot Desktop: the packages and how to start a profile's screen.
- 2026-10-12: no production switch for the process-group engine; the pass is saved before any unit launch (decision 70).
- 2026-10-12: supervised services are the only engine once an installation has passed the check; a later failure pauses coding (decision 69).
- 2026-10-12: coding runs as supervised services, capability check, `SCORE_CODING_BACKEND` (PLAN 7.7a part 3).
- 2026-10-12: installation identity, per-installation journal folders, `score installation` (PLAN 7.7a part 1).
- 2026-10-10: orchestrations: execution journal location and `scripts/score restore` (PLAN 7.5a).
- 2026-10-09: do not VACUUM by hand (search index rebuilt at start).
- 2026-10-09: the knowledge vault (`SCORE_VAULT`, git).
- 2026-10-08: section 9, running the built app (pnpm start, launcher, systemd unit).
- 2026-10-08: creating agents (bridge install URL/ref).
- 2026-10-08: bridge plugin install pointer, live start and SSH tunnel.
- 2026-10-06: initial (Phase 0).
- 2026-10-06: live-mode steps verified (per-profile API keys).
- 2026-10-07: uv 0.12.23 (user-local, checksum-verified) for hermes-plugin/.

`SCORE_PRINT_PAIR_LINK=1` makes the server print its startup pairing link to a non-terminal stdout (dev tooling and the
e2e specs read it from a log). Without it a terminal gets the link and anything else (the launcher's `score.log`) gets a
line without it; the launcher shows the link once from a 0600 `pair-link` file and deletes it.

## Coding agents (PLAN 7.2, optional)
Agents › Add an agent with the engine Codex runs the CLI you already have, signed in with its own login (Score never reads or
passes credentials): `codex` (Codex CLI, tested with exactly 0.160.1). It must be on the `PATH` Score starts with. Sign it in
from the browser (Settings › Connections › Engines, or Add an agent with the engine Codex; needs a security password and device code
login allowed in ChatGPT's security settings), or with `codex login` in a terminal as the user Score runs as. Its turns use your ChatGPT plan quota.
Claude Code (`claude`, the program as you installed it, found on the same `PATH`) is there as soon as it is installed, like Codex. Sign it in by
running `claude` in a terminal as the user Score runs as. Its turns use your Claude plan. At most three of its
turns run at once, all its agents together; the others wait. Tests and the fake mode never start a
real CLI, whatever is installed (a run that tries is red): `SCORE_CODING_FAKE_CLI` (honoured only in fake mode and under test) points at a script that prints hand-made fixtures.
With it, fake mode also shows a made-up Codex sign-in: the code `TEST-00000`, and signed in 12 seconds later without anything
being typed (`SCORE_CODING_FAKE_LOGIN_MS` changes the time, `SCORE_CODING_FAKE_LOGIN=refused` shows a refusal). Claude Code is shown as signed in
there (`SCORE_CODING_FAKE_CLAUDE_LOGIN=out` or `odd` shows the other two answers).
