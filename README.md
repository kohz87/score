# Score

Score is a local-first web app for working with a team of AI agents. You chat with one agent or with a whole room of
them, give them tasks, and watch what they do. Whatever needs your decision comes to you as a card you can answer.

It runs on your own computer and keeps its data there. Agents run on **Score's own runtime**, with the models you connect
by API key or a model on your own network. **Codex** and **Claude Code** can join as coding agents, with the sign-in you
already have. [Hermes Agent](https://github.com/NousResearch/hermes-agent) is optional: Score works without it, and agents
you have there can stay or move to Score.

The full walk-through is the [user guide](docs/USER-GUIDE.md).

## What is in it

**Work with agents**
- **Home and the main agent.** Choose one agent as your main agent. Home is your ongoing chat with it: it answers, or gives
  the work to another agent or a room, and the result comes back there. Rules say for each kind of action whether it may do
  it, asks you, or never does it. A morning brief and "look around by itself" are there too, both off until you turn them on.
- **Chats.** Talk to one agent directly, or put several in a room. In a room they hand work to each other with
  `@mentions`, work side by side, and you can write at any time. There is no turn limit unless you set one; **Stop** and an
  optional spend cap are always yours.
- **Tasks.** A board you can drag cards on. A task starts now, at a time, after other tasks, or when you say so. It ends as
  what it is: done, partly done, a question for you.
- **Workflows.** Saved steps with approvals and branches, drawn as a graph or written as text, run once or on a schedule.
  Another app can start work through a signed **trigger**.

**Things you and they make**
- **Knowledge.** Notes as Markdown files in a git folder, with folders, tags, links and history. What agents remember is
  there as well, one folder for each agent, for you to read, correct or delete. Each note says whether agents may edit it,
  read it, or not see it.
- **Boards.** A canvas of cards, frames and arrows that you and agents draw on at the same time.
- **Code.** The folder of an agent or a project: an editor, a terminal in a sandbox without network, comments an agent
  answers, and Git. A push or pull shows you a card first.
- **Apps.** A page an agent made can be saved as a small app that runs inside Score, with versions you can go back to.

**Reach and oversight**
- **Connectors.** MCP servers by address, with a token or a browser sign-in, or as a local program in a locked box that you
  approve first. Gmail and Google Calendar work through a Google client of your own.
- **Web search** for Score's own agents: through your Anthropic or OpenAI connection, Codex on your ChatGPT plan, Tavily, or
  your own SearXNG.
- **Telegram.** Write with your agents through a bot of your own. Score fetches the messages, so nothing has to be open to
  the internet.
- **Screens.** Watch an agent's browser live, see its steps, and take over when you need to.
- **The bell.** Approvals and questions from every chat in one panel, wherever you are.
- **Reports.** What got done and what it cost. Coding agents on a plan are shown separately, by tokens at API prices.
- **Android app.** Chats, tasks, approvals, Knowledge, reports and screens on your phone, through a door of its own.

## Requirements

- Linux (tested on Ubuntu 26.04, x86_64), `git`, `curl`, `tar`, `xz`, and `python3` 3.9 or newer.
- **Node.js 24** and **pnpm 12**. How to get both without sudo: [docs/SETUP.md](docs/SETUP.md) §1.
- For real work: an API key for a model provider, a model server of your own, or Codex or Claude Code signed in. The demo
  needs none of them.

Some parts need one more program. Without it the rest works, and Score says what is missing:

| For | You need |
|---|---|
| Commands and files of Score's own agents | Docker with one image, or the system's bubblewrap (your choice for each agent) |
| Terminal, Git and reviews in Code | Docker with the same image |
| A browser on a screen for an agent | Google Chrome, TigerVNC's `Xvnc`, bubblewrap and a systemd user session |
| Connectors that are local programs | bubblewrap and a systemd user session |

The commands are in [docs/SETUP.md](docs/SETUP.md), in the sections about sandboxes, Code, screens and connectors.

## Quick start

### 1. Try the demo

```bash
git clone https://github.com/kohz87/score.git ~/score && cd ~/score
pnpm install
pnpm build
SCORE_HOME=~/.score-demo pnpm start     # http://127.0.0.1:8740; Ctrl+C stops it
```

The demo has a made-up team (`lead`, `builder`, `reviewer`, `designer`) and calls no model. The terminal prints a one-time
**pairing link**; open it once in your browser (see [Pairing](#pairing)). `SCORE_HOME` gives the demo a folder of its own, so
that it stays apart from your real data. Add `SCORE_DEMO_SAMPLES=1` for sample work on more pages.

### 2. Use it for real

```bash
SCORE_MODE=live scripts/score start     # runs in the background and prints a pairing link
scripts/score password                  # a security password, asked for before keys and other sensitive changes
```

The first `start` in a terminal offers to install Score as a service that starts at boot. A service remembers
`SCORE_MODE=live` and your other settings; without it, give them at every start. Then, in the browser:

1. **Settings › Connections › API endpoints › Add endpoint.** Choose Anthropic, OpenAI, Gemini, xAI, OpenRouter or NanoGPT,
   or type the address of any other OpenAI-compatible server, also one on your own network. Then enter its key. To use only
   Codex or Claude Code, skip this and look at **Engines** on the same page.
2. **Agents › Add an agent.** Give it a name, say what it does, and choose its engine: **Score runtime** with an endpoint and
   a model, **Codex**, or **Claude Code**.
3. **Home.** Choose your main agent (one on the Score runtime) and write to it.

For the commands and files of Score's own agents, set up a sandbox as described in [docs/SETUP.md](docs/SETUP.md) ("Where the
commands of Score's own agents run").

Everyday commands: `scripts/score status`, `pair` (a new pairing link), `logs -f`, `restart`, `stop`, `service install`,
`restore <backup>`. Score's data is in `~/.score` (`SCORE_HOME`) and your notes are in `~/score-vault` (`SCORE_VAULT`).

### 3. Coding agents

Install [Codex CLI](https://github.com/openai/codex) or Claude Code yourself, on the computer Score runs on. Codex can be
signed in from Score with your ChatGPT account; for Claude Code run `claude` in a terminal there and sign in. Their work
counts on your own plan. They take part in chats, rooms and tasks, but can't lead a team or be the main agent. Read what
they can reach under [Security model](#security-model).

### 4. From other computers

Score listens only on `127.0.0.1` until you open it. Choose the way that fits:

| You want to use Score from | Use | On the other device |
|---|---|---|
| Another computer in your home network | the **network door** at your home address | install Score's certificate once |
| Somewhere else, or a family member's computer | the **network door** through Tailscale | only Tailscale |
| Your phone | the [Android app](#5-the-android-app) | the app |
| A server without a screen | **remote mode**, [docs/SETUP.md](docs/SETUP.md) §6b | depends on the certificate |

For a single visit an SSH tunnel is enough: `ssh -N -L 8740:127.0.0.1:8740 <user>@<host>`, then open `http://127.0.0.1:8740`.

The network door is always HTTPS, on port 8798. It opens and closes without a restart, and Score goes on working at `http://127.0.0.1:8740`
on its own computer. **Never forward port 8798 in your router**: it is made for your home network and Tailscale, not for the internet.

**Whoever you connect acts as you.** Score has no accounts: a connected browser reads every chat and can do nearly everything you can.

#### In your home network

On the computer Score runs on, with your own address in place of `192.168.1.20`:

```bash
scripts/score password              # once, if you have no security password yet
scripts/score door home             # finds the home address, makes a certificate, opens the door
scripts/score door                  # shows where it is open, and the certificate's fingerprints
scripts/score pair 192.168.1.20     # a link for one browser: works once, for 15 minutes
```

1. In your router, reserve this address for the computer ("DHCP reservation"), so that it doesn't change.
2. On the other computer open `http://192.168.1.20:8798`, download the certificate and install it with the steps on that page.
   Compare its fingerprint with the one `scripts/score door` shows before you trust it.
3. Open the pairing link there. From then on, use `https://192.168.1.20:8798`.

#### For family or away from home, through Tailscale

You need [Tailscale](https://tailscale.com) on the computer Score runs on, with **MagicDNS** and **HTTPS Certificates** turned on in its admin console
under **DNS**.

1. **Before you share anything, limit access.** Sharing in Tailscale shares the whole computer, not one port, and the policy a new network
   begins with allows everything. Under **Access controls**, replace that rule. `100.101.102.103` stands for this computer's
   Tailscale address:

   ```json
   "grants": [
     { "src": ["autogroup:member"], "dst": ["*"], "ip": ["*"] },
     { "src": ["autogroup:shared"], "dst": ["100.101.102.103"], "ip": ["tcp:8798"] }
   ]
   ```

   No other rule may have `*` or `autogroup:shared` as its source. Devices with tags need a rule of their own.
2. Open the door there and make a link for each browser:

   ```bash
   sudo tailscale set --operator=$USER
   scripts/score door tailscale          # gets the certificate and shows the address that ends in .ts.net
   scripts/score pair box.example.ts.net
   ```
3. For family, choose this computer under **Machines**, then **Share**. They accept with a Tailscale account of their own and open
   the pairing link. They install no certificate. Your own devices only need to be in your Tailscale network.
4. Check from a shared device that another port of this computer, for example 22, doesn't answer.

#### Closing it again

`scripts/score door off 192.168.1.20` closes one address, `scripts/score door off` all of them. To remove one browser, use
**Settings › Remote access and security**. The web terminal works only on Score's own computer.
Phones are linked there or at a home address, not at the `.ts.net` one.

If Score has a data folder of its own, put the same `SCORE_HOME=…` before each command. All the details: [docs/SETUP.md](docs/SETUP.md) §6a.
What it guards against: [docs/threats/network-door.md](docs/threats/network-door.md).

### 5. The Android app

The app (Android 10 or newer) needs neither Google Play nor any Google service. You build it yourself:
[apps/android/README.md](apps/android/README.md). It uses a separate door, port 8797, that is **off** until you switch it on
in **Settings › Devices** and link the phone with a QR code. In your home network that is all. Away from home, forward that one
port in your router, and never the port you open Score with in the browser. The steps are in the
[user guide](docs/USER-GUIDE.md#the-app-on-your-phone).

### 6. Hermes agents (optional)

If you run Hermes Agent on the same computer, Score can show and drive its agents too. That needs an API key for each Hermes
profile and Score's bridge plugin: [docs/SETUP.md](docs/SETUP.md) §7 and §8. On the page of such an agent, **Move to Score**
shows what would come along (texts, notes, skills, repeating jobs, tasks) before anything happens. It copies and changes
nothing in Hermes, and **Back to Hermes** is the way back.

## Upgrading

### From Score 3 (3.39.1 and older)

**This version doesn't open a Score 3 folder by itself.** It stops before it touches the database and says: "This folder
belongs to Score 3. Version 2 needs a folder of its own: set SCORE_HOME to a new one." So after `git pull`, an old install
won't start until you choose one of the two ways below. Nothing moves your data between folders for you.

Make a backup first, in both cases, with Score stopped (in Score's own folder; put your own paths in if you changed them):

```bash
scripts/score stop
cp -a ~/.score ~/score-3-backup                             # database, media, keys: keep it private
cp -a ~/.local/state/score ~/score-3-backup-state           # the record of started work, if the folder is there
cp -a ~/score-vault ~/score-3-backup-notes                  # your notes
git pull && pnpm install && pnpm build
```

- **Start fresh (recommended).** Your old folder stays as it is. If Score runs as a service, remove that first with
  `scripts/score service uninstall`. Then start with a new folder, and give the same `SCORE_HOME` whenever you use
  `scripts/score`, or install the service with it, which remembers it:

  ```bash
  SCORE_MODE=live SCORE_HOME=~/.score-new scripts/score start
  ```

  Chats, agents and settings start empty. Your notes are outside that folder, so Knowledge shows them again.
- **Take the old folder over.** Its database is upgraded in place, and **Score 3 can't open it afterwards**; the backup is the
  only way back. Do it once by hand, with the other `SCORE_` settings you normally use. Use `run`, not `start`: an installed
  service is never given this permission.

  ```bash
  SCORE_MODE=live SCORE_HOME="$HOME/.score" SCORE_V2_ACCEPT_HOME="$HOME/.score" scripts/score run
  ```

  When it prints the pairing link, stop it with Ctrl+C and use `scripts/score start` as before. Hermes, Codex and Claude Code
  agents stay. Agents of a coding program that Score no longer supports are removed once; their chats stay, and the Agents page
  says so.

### Later updates

Stop Score, copy `~/.score`, then `git pull && pnpm install && pnpm build` and start again. The database is upgraded at
start and can't go back, so keep the copy. Use `scripts/score restore <backup>` to put one back. If you use the Hermes bridge
plugin as a copy, copy it again too.

## Pairing

Score has no user accounts. A browser proves that it may control Score by opening a one-time pairing link, which only someone
with access to the server's terminal (or `$SCORE_HOME`) can get.

- The link is printed at startup, is valid for 15 minutes and works once. A newer link replaces an older one.
- From a browser that is already paired: Settings › Remote access and security › **Pair another device** (needs the
  security password). Or run `scripts/score pair`, with an address of the network door behind it for a browser on another computer.
- A paired browser stays paired for up to 30 days (7 days without use). Clearing cookies unpairs it.
- The Android app is linked separately, in Settings › Devices.

## Security model

- **Local by default.** Score listens on `127.0.0.1` only, until you name other addresses (`scripts/score door`). Remote mode is always HTTPS, and only for the addresses you list.
- **What leaves your computer.** What agents send to the model providers, connectors, search services and Telegram that you
  set up, and the pages they open. Score itself fetches a public price list once a day, which you can turn off in Settings.
- **Keys and sign-ins are sealed** in Score's database and never shown again in full. The key to them lies in the same folder
  (`sealing.key`), so treat a backup of `$SCORE_HOME` like the keys themselves.
- **Agents ask first.** Risky commands, first searches and connector calls come as cards, unless you allowed them.
  Words from the web, mail or other people are marked: work an agent gives out after reading them waits for you, unless you
  trusted that agent with it.
- **Sandboxes.** Commands of Score's own agents run in Docker or behind bubblewrap. **Codex and Claude Code are not confined
  by Score**: they run as your user. Codex can read every file you can. Claude Code asks through cards before
  a command unless you give it full access, and is kept from your Score, Hermes and SSH folders and `.env` files; what you
  allow runs as you.
- **Decisions can't be disguised.** No theme or custom CSS can hide, cover or relabel approvals and questions.
- **The phone's door** answers only linked phones, over TLS 1.3 with a key on both sides, and reaches no
  rules, keys, passwords or terminal.
- **Hermes.** Score never reads its credential files and never writes its databases.

## Troubleshooting

**"Pair this browser", or an action fails because the browser isn't paired.** Open the pairing link from the server's
terminal, or run `scripts/score pair` for a new one (only the newest link works).

**"Score is not built yet."** Run `pnpm build`, also after every `git pull`.

**"This folder belongs to Score 3."** See [Upgrading](#upgrading). For the demo, use a `SCORE_HOME` of its own.

**"listen EADDRINUSE: address already in use 127.0.0.1:8740".** Another program, maybe another Score, holds the port. Pick
another with `SCORE_PORT=8745`, or find it with `ss -ltnp | grep 8740`.

**"Another Score server (pid N) is using <path>".** Two servers must not share one `SCORE_HOME`. Stop the other one, or give
this one its own folder. Don't mix the launcher and systemd for the same folder.

**The demo team shows up instead of your agents.** Score was started without `SCORE_MODE=live`.

**An agent has no shell or file tools.** Its sandbox is missing: Docker or its image, or bubblewrap. See
[docs/SETUP.md](docs/SETUP.md), "Where the commands of Score's own agents run".

**Another computer can't open Score at your home address.** Run `scripts/score door`: it says where Score is open, or what is missing, for
example after the router gave this computer another address. A firewall must let TCP 8798 in from your home network.

**The browser on the other computer warns about the certificate.** Score's certificate isn't installed there yet, or the browser wasn't
restarted. If it warns where it didn't before, stop: in another network the same address can be another computer.

**"Score doesn't accept requests for this host name."** In remote mode the address in the browser must match one of the
`SCORE_PUBLIC_ORIGINS` exactly (scheme, host and port).

**The server won't start in remote mode, or shows only a setup guide.** The message names the setting. A `SCORE_HOST` other
than this computer needs `SCORE_REMOTE=1`, and without a certificate only the HTTPS guide is served: run `scripts/score tls`.

**A Hermes agent can't be reached.** Run `curl -s http://127.0.0.1:8740/api/system` and read `degraded`; then check the
gateway, the profile's key and the bridge plugin ([docs/SETUP.md](docs/SETUP.md) §7).

**More detail.** `scripts/score logs -f`, or the terminal where `pnpm start` runs.

## For contributors

- Checks: `pnpm check` (lint, format, types, tests, licences); end to end: `pnpm e2e` (SETUP §5). The Android app has its own.
- `pnpm dev` runs the demo with live reload (web on port 5173). `pnpm screenshots` makes the pictures in `docs/screenshots`
  anew from a throwaway demo.
- Rules for people and coding agents: [AGENTS.md](AGENTS.md). Where things are: [docs/CODEMAP.md](docs/CODEMAP.md). Design of
  the runtime: [docs/design/RT-runtime.md](docs/design/RT-runtime.md). Decisions: [docs/DECISIONS.md](docs/DECISIONS.md). API:
  [docs/API-CONTRACT.md](docs/API-CONTRACT.md). Themes: [docs/THEMES.md](docs/THEMES.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## License

Score is free for personal use, research and noncommercial organisations under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md) (see also [NOTICE](NOTICE)). Commercial use needs a separate
license: see [COMMERCIAL.md](COMMERCIAL.md). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
