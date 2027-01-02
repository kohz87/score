# Changelog

All notable changes to Score are listed here. Score follows [Semantic Versioning](https://semver.org/); the format is
based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

Score now runs its own agents. Hermes Agent, which it needed until now, is optional.

**Before you update:** this version refuses a folder that Score 3 used, before it changes the database. Start with a new
`SCORE_HOME`, or take the old one over once with `SCORE_V2_ACCEPT_HOME`; Score 3 can't open it afterwards. Back up first.
The steps are in the README under "Upgrading".

### Added
- **Score's own runtime.** Agents on Anthropic, OpenAI, Gemini, xAI, OpenRouter, NanoGPT or any OpenAI-compatible address,
  also a model on your own network. Keys are sealed on the server. These agents have memory, skills, helpers, tasks and
  repeating jobs, can lead a room, and see the pictures in a chat.
- **The network door.** Open Score also from other computers at home, or for family through Tailscale, by HTTPS and only for browsers you
  paired: `scripts/score door home`. Off by default. Steps in docs/SETUP.md §6a.
- **New versions of the phone app** come from this repository's releases to your own Score, which checks the signature and offers them to your phones.
  Settings, Devices has the switch.
- **Charts, diagrams and pages drawn in the reply**, in the web and the phone app, as soon as it is done. They can load nothing and reach nothing.
- **Sandboxes.** Their commands run in Docker or behind bubblewrap, chosen for each agent.
- **Home and a main agent** that does what you ask or gives the work to others and brings back the result, with a rule for
  each kind of action. A morning brief and looking around by itself are off until you turn them on.
- **Tasks that start by themselves** at a time, after other tasks, or both. Cards can be dragged between all columns.
- **Boards**, **Apps** and **Code**: a canvas shared with agents, small apps made from an agent's page, and a place for files,
  a terminal, comments, reviews and Git.
- **Connectors with a browser sign-in**, Gmail and Google Calendar among them, and connectors that are programs on this
  computer, locked away from your files and approved by you before their first start.
- **Web search** for Score's own agents: through Anthropic or OpenAI, Codex on your ChatGPT plan, Tavily or SearXNG.
- **Telegram**: write with your agents through a bot of your own; approvals there only if you turn them on.
- **Screens of Score's own agents**: a browser you can watch and take over.
- **An Android app** through a door of its own, off until you switch it on: chats, tasks, approvals, Knowledge, reports and
  screens, with no Google service.
- **Move to Score** for a Hermes agent: a preview, then a copy of its texts, notes, skills, jobs and tasks. Nothing in Hermes
  changes, and there is a way back.
- **Sign in Codex from Score** with your ChatGPT account.
- **How full a Claude Code agent's chat is**, **Compact now** with words for what it must keep, and a line in the chat where it was
  shortened, with what it kept.

### Changed
- **A new look**: a rail with every place, a list of rooms and direct chats, and a side panel that opens to full screen.
  Recipes are now Workflows, and the Library is now Knowledge.
- **An answer stands below its question** when you write to a Claude Code agent during long work. The reply so far stays where
  it is and says that it goes on below.
- **Rooms have no turn limit** unless you set one. You can write at any time, and agents work side by side.
- **Only an agent that is in a room answers there.** Naming another one offers to add it.
- **Approvals and questions come under a bell** and open over the page you are on. Calls of the same tool share one card with
  a tick for each.
- **Knowledge is a tree of folders** with tags. What agents remember is a folder in it, and each note says what agents may do.
- **Tasks end as what they are.** Work done as asked needs no press; a question, a part or a failure comes to you.
- **Work given out after reading the web, mail or other people's words** waits for your Start.
- **Triggers go to one agent or one team.** When that one is gone the call is refused, no longer passed to the first team.
- **Claude Code asks through approval cards** before commands, web pages and files outside its folder.
- **Costs** use the provider's own figure, else a price list fetched once a day (can be turned off), else "unknown". Coding
  agents are shown by tokens at API prices, apart from money billed.

### Removed
- **Antigravity.** Its agents are removed once, at the first start; their chats and figures stay. For Gemini, add an agent on
  Score's runtime with a Gemini API key.
- **The page "Needs you"**, replaced by the bell.
- **Hermes as a requirement.** Without it, its settings and choices don't show.

## [3.39.1] — 2026-12-12

The first tagged release since 3.38.1, so it also brings 3.39.0 (below) to anyone updating by tag.

### Fixed
- **Keys stuck to other text are hidden too.** Redaction missed OpenAI-style, GitHub and AWS keys with letters or an
  underscore directly against them, and keys ending in a hyphen. The server and the Hermes plugin now both catch them.
- **A sealed secret has exactly one stored form.** Altered copies that used to open are refused.
- **Numbers at the edge of a unit read correctly:** "1.0 MB" instead of "1024 KB", "1.0 s" instead of "1000 ms", "1 min"
  instead of "60 sec", and never "-$0.00".

### Changed
- About 1,100 lines of unused code and styles are gone; nothing on screen changes.
- Every bug fixed so far that can be tested now has a regression test, and the main rules of the server, contract, web app
  and plugin are written down and checked (`docs/invariants/`).
- The full check runs side by side on bigger machines, and GitHub runs it on every pull request and on `main`.

## [3.39.0] — 2026-11-30

### Added
- **A trigger can close its job when the lead has answered (decision 187).** Settings › Triggers › a trigger › Report back:
  "Close the job when the lead has answered". When on, the job closes as soon as a completed turn leaves it waiting on you
  with nothing open (no hand-off or review still going, no question for you, no other run, no plan waiting for Start
  plan, report-back off), so the team's next queued call starts straight away. Made for question-style triggers such as
  Oakportal's Ask Score, where every answered job held up the next question. Off by default; existing triggers are
  unchanged. The trigger card says "Closes when answered."

### Changed
- A reply in a closed job can no longer be retried ("This job is closed. Reopen it to try again."): a job that closed
  itself may already have handed its room to the next call.

## [3.38.1] — 2026-11-12

### Fixed
- **A quota window that has reset since it was read says so** ("reset since it was read") instead of showing its old share.
  Claude Code and Codex report quota only during a turn, so an agent that last worked weeks ago showed "7% left this
  week" long after the week had reset (owner's live check). No share, no amber and no floor warning for such a window.

## [3.38.0] — 2026-11-12

### Added
- **Quota in a coding agent's chat (decision 186).** Next to the Context meter: "Quota 62% left 5 h · 80% week" from the
  agent's own CLI (Claude Code and Codex after each turn, Antigravity live). Chat info gets a Quota section: each window,
  when it resets, when it was read, and the agent's floor. Amber under 25%; under the floor a protected pill says Score
  won't start new work until the reset, with "Change the floor" and "Use another agent".
- **`/usage` shows plan quota too, and `/status` is the same command** in a coding agent's chat (the CLIs' own `/usage`
  and `/status` live only in their interactive screens, which Score doesn't run).

## [3.37.0] — 2026-11-10

### Changed
- **Agents get new faces (decision 184).** Nine soft, flat-colour shapes, each with its own eyes: ball (dots), drop (bars),
  peak (squares), cloud (triangles), pill (half-moons), clover (capsules), flower (dots), pebble (dots) and bean
  (half-moons). Moods, blinking and looking around work on every one. The shape pickers offer these nine; an agent on one
  of the earlier shapes is drawn as the nearest of them, and its saved look doesn't change.
- **Bigger, with nothing behind them.** In the new shell an agent is just its shape: 56px in the chat list, 72px in a
  direct chat's header, 40px next to messages, 64px on the Agents page. A colour too close to Score's background gets a
  thin edge in its own shade on that look only.
- **No agent row in the top bar.** The Chats button carries the needs-you count on every width and page, including
  questions and approvals waiting in other chats, and says so to a screen reader ("Chats, 2 need you").
- **Themes keep agents visible.** Under an imported or packaged theme an agent sits on a small plate of Score's own,
  and the chat list's "needs you" pill keeps Score's two-tone edge, so no theme can hide either.
- New agents start with one of the nine shapes, the first no other agent is drawn as.

## [3.36.1] — 2026-11-10

### Fixed
- **The Tasks views stay put.** Board, Repeating and Recipes sit at the same place on every Tasks page (one header for all three), on a desktop and a
  phone, so switching between them no longer moves the buttons.

## [3.36.0] — 2026-11-10

### Added
- **Tasks › Repeating.** One list of every repeating job across your agents: when it runs and next runs, who it's assigned to, its model ("its own"
  or pinned), where its results go, and whether it's on. New, edit, move to another agent, pause, run now and delete all happen here. Moving a job
  makes it for the other agent with everything it does, then removes it from the first; if Hermes doesn't remove it, you're told and can remove it.
- **Results in a chat.** A repeating job can post each run's answer into a chat (the agent's direct chat, a group, or nowhere). Score reads the result
  Hermes saved, posts the answer once, and never the prompt; a run that didn't answer says so in plain words.
- **Tasks › Recipes.** Recipes move here from Settings (old links still work). Each step can have its own model and effort. A recipe can repeat on a
  schedule Score runs, starting one job per run in the chat you pick; setting or resuming it shows the agents and the acknowledgement, as starting a
  run does. Score has to be running at that time: runs it missed are counted and shown with Run now, never started late on their own. A recipe that
  asks for inputs or has coding steps can't repeat yet.
- **What's assigned.** The agent page's Work has a read-only Assigned line, and a direct chat's Info lists the agent's repeating jobs, its steps in
  recipes that repeat, and its tasks, each linking to Tasks.

### Changed
- The agent page no longer holds the repeating-jobs card; jobs are set in Tasks › Repeating.

## [3.35.0] — 2026-11-10

### Added
- **Model per chat.** `/model` sets an agent's model for one chat only, like `/effort`: `/model deep` in a direct chat, `@reviewer /model deep` in a
  group, `/model default` to go back to its own. The list shows the agent's aliases first, then the models its providers offer (type to narrow); a
  coding agent lists its own program's models. A note with Undo says what changed. The agent's own model, its other chats and its repeating jobs
  stay as they are.
- **One "model · effort" tag** where the effort tag was: the bar under the message box, Chat info's Members, the direct chat's Info and the chat
  list ("deep · max", the part that is the agent's own says "its own"). Clicking it changes or clears either. Replies say what they ran on
  ("builder · example-large · effort high").
- **The agent page** says "Every chat uses this unless it sets its own with /model", lists the chats set differently, and shows each repeating
  job's model ("its own" or "pinned").
- **A warning before an agent's own model changes** when repeating jobs follow it: keep those jobs on the current model (Hermes pins them), change
  them too, or cancel. Only want it for one conversation? `/model` in that chat.

### Changed
- In the new shell, `/model` no longer changes the agent's model everywhere (the classic shell's `/model` is unchanged; the agent page's Change does
  that). An agent taken out of a chat loses its chat model and effort there at once, and the chat says so.

### Fixed
- A command's note (with Undo) shows in a new chat that has no messages yet.

## [3.34.1] — 2026-11-10

### Fixed
- **The agent page's header lines up.** Edit sits on the name's line, with the role, as in the mock-up, and the ⋯ menu's items (Look at its screen,
  Open live session, Remove) all start at the same edge: an old header rule still centred two of them.

## [3.34.0] — 2026-11-10

### Changed
- **The agent page, tidied.** One column of six sections (Personality, Model, Safety, Tools, Memory and skills, Work) with a section menu on the
  left (a row of chips on a phone), and Remove at the bottom of the menu. No More/Less any more: everything is on the page as a short summary, and the
  full card opens in place from it.
- **Model** is a list of rows, each with its button: Model, **Default effort** ("Every chat uses this unless it sets its own with /effort", and the
  chats set differently), If it's unavailable, Model aliases, Voice and Subagents. Rows open independently, so a draft in one is kept.
- **Safety** is four tiles (where it works, asks you first, goes ahead without asking, Never rules); **Tools** is Can use with Plugins, Reachable on and
  Score access beside it; **Work** shows the last runs, repeating jobs and the todo list.
- Name, role and look are behind **Edit** in the header; Look at its screen and Remove are in the **⋯** menu. Coding agents get the same sections
  (without memory and skills).

### Removed
- The agent page's Workspace card and its "Works in" line: a chat already shows its workspace. Workspace links from a chat still open the agent's Files
  panel, and closing it clears the link, so the same link opens it again.

## [3.33.0] — 2026-11-10

### Added
- **Effort per chat.** Set how hard an agent thinks in one chat, without changing it anywhere else: `/effort high` in a direct chat,
  `@reviewer /effort max` in a group (or `/effort high` for the agent you're writing to), `/effort default` to go back to its own. Only the levels
  the agent's program takes are offered. A note with Undo says what changed.
- **You can see it everywhere it applies.** The context bar shows "Effort max" for the agent you're writing to; Chat info's Members tags every agent
  set differently (and opens when there is one, so it isn't missed); a direct chat's Info has a "This chat" block; replies say "builder · effort high";
  the chat list shows the level; an agent's settings list the chats where it's set differently. `max` is amber.
- Hermes gets the level per run (`model_options.reasoning_effort`); Claude Code and Codex get their effort flag for that turn. The agent's own setting is
  never changed. An agent taken out of the chat, or one that no longer takes the level, goes back to its own, and the chat says so.

## [3.32.1] — 2026-11-09

### Fixed
- **The setup card checks the plugin Hermes is running, not just the file on disk.** Hermes keeps a plugin's code in memory until it's
  reloaded, so an updated profile could be set up with no guard actually running: found in the live test of 3.32.0. Apply now waits until the running plugin has
  the guard. After updating the plugin's files, reload it: `hermes -p <agent> plugins disable score-bridge`, then `plugins enable score-bridge`.

## [3.32.0] — 2026-11-09

### Added
- **Named agents can use their own subagents, and they report back.** A lead splits work among throwaway helpers of its own
  instead of needing a swarm of named agents. They never join a chat: the chat shows a status card under the agent's message
  ("Subagents · 3 of 4 done"), the job map shows one node, and each one's steps stay in Watch. Chat hand-offs between named agents
  and named voters work as before.
- **Limits you control, at three levels.** An agent's settings set its ceiling (on or off, how many at once, model, steps and time for
  each); Start a job picks Off or 1–4 and a total for the job (default 20); `/subagents off`, `/subagents on`, `/subagents 2` and a button
  beside the model change it for the current job. A job can lower an agent's limit, not raise it. Reaching the total pauses the job and
  asks you. Claude Code decides how many run at once, so Score turns them off and counts them; Codex says they aren't supported yet.
- **A setup card on the Agents page.** Hermes needs one setting (`delegation.gateway_mode: inline`) for subagents to report back, be
  stopped and ask for your approval. Until you press Apply, Score refuses them for that agent, so nothing runs unsafely. Chats already open
  keep their old setting; a new job picks up the change. Agents Score creates from now on start with it set.
- **Approvals say who asked:** "A subagent of builder wants to run this".

### Changed
- **Start a job:** the helpers picker is replaced by Subagents; voters stay, and can now be named on their own. Old runs with helpers keep
  showing as they did.

### Fixed
- **Hermes runs now have real dollars in a job's budget.** Every Hermes run read as "unknown spend" because the figure was never picked up. A run
  is now charged its own share of its session and its subagents. A model Hermes has no price for stays unknown, never $0.
- **A subagent could use Score's tools and speak in the chat.** The plugin now refuses every Score tool to a subagent, including after Hermes
  compresses its session. Run the plugin update on your profiles for this to apply.
- **Claude Code's background subagents failed the run.** Score now starts Claude Code with them off, so its subagents finish inside the turn.

## [3.31.0] — 2026-11-08

### Changed
- **The code is reorganised into small files with a map, so it is cheaper and safer to work on.** No behaviour, screen or
  API changes: every file now holds one job and stays at or under 450 lines (213 files were over it; six stay whole on
  purpose, each with its reason), and `docs/CODEMAP.md` says where to find what. Lint and `pnpm check` keep it that way:
  a file over the limit, a source folder missing from the map, or a listed file that grows now fails the check. Splits
  were proven to move code only (line comparison, byte-identical compiled CSS, every test and assertion kept), and every
  test count is unchanged.
- Dead code found on the way is gone: style rules for retired classic-shell screens and a review-only screenshot spec
  that never ran.

### Fixed
- The browser tests no longer depend on what other tests leave behind (rooms, chats, sessions, pins), so a full run is
  reliable; the end-to-end tests are now type-checked too.

## [3.30.1] — 2026-11-05

### Fixed
- **"Needs you" now means a decision is waiting.** A chat or job showed "needs you" whenever its agents had simply
  finished and it was your turn to reply, with nothing to answer. Now "Needs you" (the chat list, the job bar, Info)
  appears only when something needs your decision — a paused exchange, an approval, a question, a report-back to OK —
  and a job whose agents are done says **Your turn**.

## [3.30.0] — 2026-11-05

### Changed
- **A job waiting on you says so in its bar** ("Needs you", which jumps to the card).
- **"Stopped …" stays** where the job bar was after Stop job, so you see what happened.
- **Older chats with several open jobs get a job bar too**, for the newest one, with **+N more open**.
- **Recipes:** "Show all" lists every problem to fix, each with Show it; the library loads a recipe's details only when
  its card comes into view.
- **Tasks:** the New task dialog and the Archive confirm keep keyboard focus inside; on a phone a task opens as a bottom
  sheet.

### Fixed
- Custom looks keep the fade at the top of the conversation.

### Removed
- Renaming and deleting a room project (no screen used them), and a few unused pieces of server code.

## [3.29.1] — 2026-11-04

### Changed
- **The step diagram is gone.** A lead-decides run's graph in the chat is its job map; decisions stay as cards in the
  chat. A coding worker's card on the job map names its program (Claude Code, Codex).

### Removed
- Code no longer in use after the run pages and the step diagram retired (about a thousand lines), with their tests
  moved to the parts that still carry the behaviour.

## [3.29.0] — 2026-11-04

### Changed
- **Recipes are a library.** Settings › Recipes shows your recipes as cards: what each does, **Last run · <chat> ›**
  (opens that chat's Graph), **Edit** and **Run in a chat…**. It no longer opens on an empty recipe.
- **Editing a recipe** puts the chosen step's settings in a panel beside the recipe, in Graph and As text, and lists
  what to fix in one line with **Show it**. Undo, Redo, Export and the rest are in the ⋯ menu.
- **The old run pages are gone.** A run opens in its chat, with Graph and the session log; the chat's Graph tab has a
  folded **Run details** (spend, limits, the advisor, helpers and check). A run from before runs had chats opens as a
  read-only Graph and log over Recipes.

### Fixed
- An empty Files and results says "Nothing made in this job yet".

## [3.28.0] — 2026-11-04

### Changed
- **One job per chat.** A group chat now does one job at a time. The current job sits in a bar at the top of the
  conversation (who's working, its spend cap, Graph, **Stop job**); Info shows **This job** and **Past jobs**. Topic
  dividers, "in <topic>" and `/new` are gone from group chats; direct chats are unchanged.
- **Stop job ends the job.** It stops the running steps and closes the job in one step, so the chat is free for the
  next one. A job started by a run closes by itself when its run ends (jobs of runs that already ended close too).
- **Starting work while a job runs** asks first: stop the job and start this, start it in another chat, or cancel.
- **Triggers wait their turn.** A trigger that fires while the team room has a job running waits under the job bar as
  **Next up** and starts when the job ends; **Skip** drops it.
- Chats that already had several open topics keep them under **Open jobs** until they end.

## [3.27.2] — 2026-11-04

### Fixed
- **Hovering a message no longer moves the chat.** With a mouse, a message's actions (Copy, Save to Library, Try
  another, Pin, Delete) float as a small bar on the message's edge instead of pushing everything below down. On a touch
  screen they stay where they were.

## [3.27.1] — 2026-11-04

### Changed
- **Chat Info sections fold.** Each section's heading opens and folds it, and a folded heading shows a short summary
  ("Members · 4", "Topics · 3 open"). This topic and Files and results start open; the rest start folded, and Score
  remembers your choice on this device. A section holding a decision opens by itself, and if you fold it again its
  heading says "Needs you". A topic waiting on you is marked in the Topics list.
- **Knowledge: folder actions in the left rail.** "+ New folder" sits under the folder list, and each folder has a ⋯
  menu with Rename, Move and Delete (a bottom sheet on a phone). "Who can read it" is gone from the rail; each agent's
  access stays on its own page.

### Fixed
- **The chat uses the whole width** beside Info instead of a centred column; each message keeps a readable width.
- **A long topic title** shows three lines in Info › This topic, and its Stop confirm stays inside the panel.
- **The job map fits its space**: in the chat's Graph panel and narrow views it stacks into one column instead of
  breaking its top row; session-log times no longer wrap.

## [3.27.0] — 2026-11-04

### Added
- **Tasks: make, change, move and archive.** "+ New task" by the Tasks heading (what, details, who, which chat, start
  now or later); Edit in a task's panel; the moves that fit its column (Start, Ask for review, Block, Mark done); and
  **Archive…** with a confirm — Hermes keeps no hard delete, so an archived task leaves the board and keeps its history.
- **Runs keep going until you stop them.** Start a run (lead decides) has "Keep going until I stop it", on by
  default: no step or turn limit, the lead keeps working until it's done or you press Stop. A spend cap is required.

### Changed
- **Recipes moved into Settings** (Settings › Recipes). The top bar is Chats, Agents, Knowledge, Tasks, Screens;
  `/run <recipe>` in a chat still starts one, and old links open the new place.

## [3.26.0] — 2026-11-04

### Changed
- **Recipes read like a run's Graph.** The editor lays a recipe out top to bottom: your input, each step as a card with
  its agent, steps that run at the same time side by side, your approval as a light card, branches with their paths.
  **+** between two steps adds one there; a step's settings open beside it (a short sheet on a phone). Deleting a middle
  step joins its neighbours; a step that isn't connected shows under "Not connected". Preview shows each step's state and
  the path taken on the cards. The free canvas, zoom and Arrange automatically are gone.

## [3.25.0] — 2026-11-04

### Changed
- **Results fold into Info.** The chat's side panel is Info and Graph, as the mock-up. Info lists the topic's **Files
  and results** (drafts, changed files, previews, agents' screens; one-to-ones too); opening one shows the Workbench
  viewer over the conversation, and the viewer says when a decision waits in the chat ("1 needs you · Back to the
  chat"). Old Results and Workbench links open there.

## [3.24.1] — 2026-11-04

### Fixed
- **Knowledge, Tasks and Agents follow the window.** Knowledge uses the whole width (no fixed cap): long file names stay
  in their column, the side cards are full width, the toolbar is one row while it fits. Tasks' columns keep a usable
  width and the board scrolls sideways inside itself; the agent chips are one row; below 1280px a task opens as a side
  sheet. Agents has the other pages' spacing and its cards reflow.

## [3.24.0] — 2026-11-04

### Changed
- **Chats, stage 4.** A needs-you card (an approval, a paused exchange, a question, a run's request) now sits **in the
  conversation**, right after the message that asked, as the mock-ups show. Nothing sits above the conversation but its
  header. When a card is out of view, a chip above the message box says how many need you and takes you there.
- **Phone:** the All topics screen and the title switcher are gone. Topics, with their unread counts and a New topic
  field, are in Info; older and imported chats are in the ⋯ menu. Old `?jobs=1` links open Info at Topics.
- The chat header loses "+ Job": start work with **Start a run…** in the + menu, `/run` or `/new`.

## [3.23.0] — 2026-11-04

### Added
- **Chats, stage 3: runs in the chat.** `/run` (lead decides) or `/run <recipe>` starts a run in the chat you're in; the
  run and its topic are created in one step, so a run can no longer exist without its topic.
- A **live run card** after the topic's divider: the run, step N of M, who did or does what, and **Show graph**.
- The side panel's **Graph** tab: the job map with its moving dots and phases and the session log (a recipe run shows
  its live graph). Links to a run open its chat and topic on Graph.

## [3.22.1] — 2026-11-04

### Fixed
- On a phone the context bar under the message box is one line (who and which topic, and the context meter); the model
  and Compact are in the meter's details, which open inside the screen.
- Info › This topic: a long topic or run title wraps instead of running past the panel.

## [3.22.0] — 2026-11-03

### Changed
- **Chats, stage 2.** A chat is one conversation: its topics (what jobs were) appear in time order, each opened by a
  divider, and your message goes to the current topic. The job tabs and filters are gone; nothing sits above the
  conversation but the chat's header.
- **Type `/`** for commands: `/new` a topic, `/rename`, `/done`, `/reopen`, `/lead`, `/add`, `/remove`, `/workspace`,
  plus `/assign`, `/model`, `/usage`, `/compress`. Under the composer: who it goes to, which topic, the model and the
  context.
- **Direct chats** use the same chat view: one conversation with your earlier chats as topics, the privacy label in the
  header, Share to the team room on any reply.
- **The side panel is chat info**: Info and Results. Library is the Knowledge page; runs show in their chat (or Recipes).
- The layout follows the mock-up: edge-to-edge columns, a centred conversation, a compact row of agent rings.
- **Info › This topic**: the current topic's status (rounds, turns), its run or recipe card with Open the run,
  report-back, its Hermes tasks and Stop.
- **The context bar's meter** is the session your message lands in, and opens the context details with Compact;
  `/compress` opens it.

### Fixed
- A chat stays at its newest message when the composer or the needs-you cards change size.
- Theme safety: the needs-you buttons and the composer's Stop stay readable under every built-in theme.
- Knowledge: the note toolbar sticks while you scroll, the phone Files view is reachable, a wide note no longer pushes
  the page sideways. Deleted-message markers show once; focus returns after the older-rooms list.

## [3.21.0] — 2026-11-03

### Changed
- **Chats** (first stage of the chats redesign): the main screen is a messenger. Your group chats and the one-to-one chats
  with each agent are listed on the left (search, "needs you" badges, fold it into a rail for more room); the open chat
  has one header with its owner, members and workspace; the side panel opens on **Info** (members, owner, workspace,
  topics), with Work, Results and the rest one click away. On a phone the chat list comes first and a chat opens
  straight into its conversation. "Room" is now **Chats**.

## [3.19.1] — 2026-11-03

### Fixed
- The top bar stays on one row on a laptop-width window (search shrinks to its icon, the agent rings make room).
- The Knowledge page fits the window: two columns on a mid-width window (folders above the notes), one on a narrow one.

## [3.19.0] — 2026-11-03

### Added
- **Knowledge** has its own page in the top bar: folders, your notes and documents with search, and the open note with
  Share to a chat and Edit. The side panel's Library stays for quick reference and links to the page.
- **Settings › Workspaces**: named folders your agents work in. Tick which agents may use each one; an agent can be in
  several. A room can be set to a workspace (room menu): coding agents ticked for it work there, others in their own
  folder. A Hermes agent can take one of its workspaces as its folder.

### Changed
- **Team is now Agents** (`/b/agents`; old `/b/team` links still work). Top bar: Room, Agents, Knowledge, Tasks,
  Screens, Recipes. On a phone, Knowledge joins the bottom bar.
- Agent pages show their folder read-only; workspaces are set in Settings.

## [3.18.0] — 2026-11-02

### Added
- **Screens** in the top bar: every agent's screen at a glance (its live desktop, or the last thing it worked on), with
  Open screen and, for a running desktop, Take over…. While someone else has taken over a desktop its card shows no
  picture. On a phone the agents are listed as rows.

## [3.17.0] — 2026-11-02

### Added
- **Take over an agent's desktop** from its screen page: **Take over…** on the Live screen, confirmed with your security
  password (or a passkey). While you have control the agent's screen and browser tools pause, your clicks and keys go to
  its desktop (with Type text…, shortcuts, full screen and phone gestures), and nobody else sees the screen. Control goes
  back to the agent when you hand back, leave the page, after 5 minutes without input, after 30 minutes, or if Score
  restarts. Score uses Hermes' own Take over / Hand back and never takes the screen from someone already using it.

## [3.16.0] — 2026-11-02

### Added
- **Tasks** in the top bar: every Hermes task across your rooms on one board, in five columns (Planned, Working, In
  review, Needs you, Done), filtered by agent and by room. Open a task to see its steps and comments, comment, unblock
  it, or answer the approval it waits on. On a phone, what needs you comes first. Agents still move their own tasks.

## [3.15.3] — 2026-11-02

### Changed
- A coding agent runs on a newer Claude Code, Codex or Antigravity version without asking you to confirm it. Score
  checks the new version's help on its own; only if it changed something Score relies on to keep the agent inside its
  workspace does the agent stop, and its page says why (decision 157).

## [3.15.2] — 2026-11-02

### Removed
- Two server routes nothing called (Antigravity's raw usage; a theme's separate stylesheet) and the old add-coding-agent
  form from the classic shell.

### Changed
- Adding a coding agent shows the tool's live quota (what's left this 5 hours and this week), as the old form did.

## [3.15.1] — 2026-11-02

### Removed
- **Obsolete code** (about 2,000 lines): a session-reconciliation module that was never wired in, features only their own
  tests still used (the old Watch side panels, wiki-link conversion, the customizer's menu-row editing, the to-do list
  component, old search, attempt and liveliness helpers) with their tests and styles, and some sixty functions, constants
  and types nothing referenced. No behaviour changes.

## [3.15.0] — 2026-11-02

### Added
- **Update Hermes from Settings › System.** The **Hermes updates** card shows the version and an update channel (stable
  releases or every change on main); **Check for updates** says how far behind you are and what restarts. **Update
  Hermes…** (your security password) waits until no agent is working, lets Hermes back itself up and update (its gateway
  restarts), runs Score's compatibility check, and sends one short test message to the agent you pick. Then: approvals
  come back on by themselves; or, when something differs but the test passed, **Turn approvals on anyway**; or, when the
  test failed, the backup and the two commands that go back. Hermes's own output is one click away. The "Hermes was
  updated" notice on Connections links here.

## [3.14.7] — 2026-11-02

### Fixed
- Checkboxes in the new shell sit level with their labels (Settings › System › Library access and every small checkbox),
  without the uneven gap under each row.
- Settings › Advanced: the search box sits full width under the intro instead of floating beside it.

## [3.14.6] — 2026-11-02

### Changed
- **Hermes v0.22.5+3257 (main 557254fa) is a tested build.** Score's check found only a new session-database table it
  doesn't read; hooks, approval functions, the kanban schema, capabilities and command patterns are unchanged, and a live
  test message ran end to end. Approvals stay on after this Hermes update. The Advanced settings search knows the 9 new
  Hermes settings.

## [3.14.5] — 2026-10-29

### Added
- **Knowledge folders can be renamed, moved and deleted.** Pick a folder in the notes list, or use the Files view (beside
  each folder's name, or for the folder you are in): **Rename folder** moves everything inside, and notes elsewhere that
  link to the moved notes are updated; **Delete folder** works on a folder with things in it after a confirmation that says
  what goes with it and what can't be restored. A file Knowledge doesn't manage (a hidden file, a link, an unknown type)
  stays where it is, and the notice says which.

### Fixed
- The Files table no longer breaks short words like "You" one letter per line.

## [3.14.4] — 2026-10-28

### Added
- **Turn approvals on anyway for an untested Hermes.** When a newer Hermes build changed in ways Score wasn't tested with
  (say, its database layout), the check now offers **Turn approvals on anyway** with your security password, as long as
  Hermes still has the approval functions and bridge hooks Score uses (otherwise approvals couldn't work at all). The
  screen says what changed and that approvals may fail or show wrong details. The override is recorded and lasts until
  Hermes changes again; it never vouches for a later build.

### Fixed
- The Hermes check's table no longer breaks words mid-word on a phone.

## [3.14.3] — 2026-10-28

### Fixed
- **Remote access and security matches the mock-up after unlocking**: two columns with space between the cards (the layout
  only applied under a custom theme before), and "Open the terminal" is a button again, not a full-width bar.
- **The lock follows the theme**: the lock and first-password cards use the theme's own panel and text, its highlight
  colour on the lock mark and Unlock, and its colours for the Unlocked pill, tags and errors. Unlock no longer looks
  disabled before you type.

## [3.14.2] — 2026-10-28

### Changed
- **Remote access and security is locked behind the security password.** The section opens with one card: enter the
  password, Unlock. The server enforces it: until this browser unlocks, it doesn't even list paired devices or passkeys. An
  unlock lasts 5 minutes from its last use (the countdown pill shows it), **Lock now** ends it, and leaving the section,
  signing out or restarting Score locks it again. With no password yet, the section asks you to set one first.
- **The section is tidied** to the approved mock-up: no password box at the top, no "Check password", no "enter the
  password above" hints. Once unlocked, Renew, End, End all other devices, pairing links and passkeys just work; cards for
  Paired devices (scripts like curl are tagged "not a browser"), Pair another device, Passkeys, Where agents run, the
  terminal, the security password (Change password) and HTTPS setup (folded away).

## [3.14.1] — 2026-10-28

### Added
- **A Claude Code agent's own advisor.** On a Claude Code agent's Model card, **Advisor** picks a stronger model (Sonnet,
  Opus or Fable, only above the agent's own) that the agent consults by itself through Claude Code's advisor: when stuck,
  after a failed fix, before a risky change and before reporting work done. It works in chat rooms and jobs alike. The advice
  stays inside Claude Code (encrypted for the agent): Score shows that it asked and how often. Moving the agent's model up to
  the advisor's level turns the advisor off, and the card says so.

### Changed
- **The Job map shows a worker's own advisor on the worker** ("its own advisor · Opus", "asked its advisor 2×"), not under
  the job's Advisor. The job's Advisor is the lead's: it reviews the plan, a repeated failure and "done", for any lead.
- **Start a job no longer asks "on call or checkpoints"**: on-call help is now the Claude Code agent's own setting.

## [3.14.0] — 2026-10-28

### Added
- **The Job map.** A lead-decides job now opens on a graph of its layers: you → the lead (with the advisor on call beside
  it) → the votes → the swarm of helpers → the workers → the check, with the session log underneath. Each layer is one
  node that sums itself up (a long job stays readable); click a node to see only its lines; dots run where work is
  flowing. On a phone the layers stack. The old step diagram is still one click away.
- **The advisor helps the workers too.** With an advisor "on call" (the default), a Claude Code worker that edits can ask
  it itself while it works: when stuck, after a failed fix, before a risky change (at most twice a step), with the exact
  spot it or the helpers found. Each consult and its tokens show on the job. "The lead only" keeps the checkpoints.
- **Vote on every step.** With helpers, the voters can judge each step the lead assigns before it starts. A clear no stops
  it and the lead reassigns; a split goes ahead as the lead chose, or waits for you if you chose "Ask me".
- **Audit every step.** A helper checks each finished step's change; its findings go to the lead.
- **No limit on helper steps** ("until the job ends"); the budget, launches and lead turns still bound the job.
- **Stop this step.** A step quiet for over 5 minutes shows who, how long and its last sign of life, with Stop this step;
  running steps have a Stop too. The lead is told and the job goes on.
- **The advisor in the thread.** Each consult and its advice show in the job's thread.

### Fixed
- **Results and Workbench were empty for jobs started from Start a job**: they now show the run's changed files, from the
  editors' diffs when agents edit with their own tools.
- Tests read times as UTC whatever the machine's time zone.

## [3.13.2] — 2026-10-28

### Fixed
- **Start a job checks the lead has every job tool**, including the check and vote tools added in 3.13. A lead whose
  Hermes still had the older list passed before and would only have failed mid-job; now it asks you to Reload MCP first.
- **A long task is never cut.** "What should the team do?" takes a lead job's full 8 KB (it stopped at 4,000 characters
  without a word), shows how much is used as you near the limit, says why Start is blocked past it, and grows as you type.
- **The real reason when a job can't use an agent.** A coding agent with full access showed "The checks could not be
  read"; now it says which agent and to set its Access to Read only or Workspace write.
- **A coding agent's folder can be changed.** Set folder on its Workspace card said "Coding agents don't have this";
  it now changes the agent's own workspace, so several agents can share one repo.
- **Replace key asks first.** Replacing an agent's Score access key cuts its Hermes off until the new key is in its
  profile, so the card asks before it does, and the setup note gives the command that clears the old key.

## [3.13.1] — 2026-10-27

### Added
- **Who votes.** Under Helpers on Start a job you can pick the agents that answer votes (for example the model you keep
  for small decisions). Votes go only to them; the helpers keep searching, grepping and auditing. Left empty, the helpers
  vote as before.
- **Coding-agent launches.** Lead jobs that use coding agents now have a launch limit you can set. It is prefilled from
  your choices: each helper step, vote answer and advisor consult on a coding agent is one launch, so a job with Claude
  Code helpers or advisor no longer runs out at the old fixed 10.

## [3.13.0] — 2026-10-27

### Added
Four orchestration layers for jobs where the lead decides (decision 150): a lead does the work, cheap helpers do narrow
jobs in parallel, a strong advisor is asked only at checkpoints, and a check, not a model's opinion, decides "done".
- **The oracle: a check before a job finishes.** Give a job a command (such as `pnpm test`) and a folder. The lead can
  run it but never change it, and the job finishes as a success only after it passes in a run that started after the
  last step ended. It can also run after every step (a formatter or linter). The job shows each run with the end of its
  output, **Run check**, and **Finish without a passing check** (two steps) for tests broken for an unrelated reason. No
  shell, its own process group, a clean environment, a folder the Workspace rules allow; your password or passkey is asked
  when you start such a job. At most 30 runs per job.
- **The advisor.** Pick an agent (usually your strongest model). Score asks it before the plan (work waits for its
  advice), when the same failure happens twice, and before a successful finish. Its advice goes to the lead, quoted; it is
  never a veto. The job shows each consult and its advice.
- **Helpers.** Pick up to four (usually cheap) agents. The lead hands them searches, greps and audits in their own slots
  and step allowance, outside its own limits. **Scan the project first** has them read the folder (stack, scripts, risky
  paths) before the lead plans anything.
- **Votes.** The lead can ask the helpers a multiple-choice question. A clear majority (70% or more) is taken; a split goes
  back to the lead, or to you on Needs you if you chose that. The job shows each vote with its shares.

Hermes can't limit an agent's tools for a single turn, so the advisor and helpers are asked to only read: choose agents
set up for reading. Their turns count like any step (gates, budget, and a check pass made before them no longer counts).

## [3.12.1] — 2026-10-27

### Added
- **A screen shortcut in one-to-one chats.** The chat's header has a screen icon that opens the agent's screen (as
  "Look at its screen" on its page). Coding agents have no screen, so neither place offers one for them.

## [3.12.0] — 2026-10-27

### Added
- **Speed figures.** Each finished agent reply shows a quiet line: time to first token, average tokens per second and
  tokens (e.g. "first token 1.2 s · 48 tok/s avg · 1,240 tokens"). Settings › Usage has "Speed by agent" with medians per
  agent for the period. Measured by Score from the stream; Claude Code's own first-token time is used where it reports
  one. Tokens/s is averaged over the whole reply, tool time included. (decision 148)

## [3.11.0] — 2026-10-27

### Added
- **Open live session.** An agent's page has "Open live session": Score's Terminal (same security password or passkey)
  opens the agent's own CLI as a new session of its own — `hermes -p <agent>` for a Hermes agent (type to it directly,
  slash commands included), the coding CLI in its workspace for a coding agent. (decision 149)

## [3.9.0] — 2026-10-27

### Added
- **Effort per agent.** Each agent's model settings have an Effort choice: Hermes agents set their profile's reasoning
  effort (Default, low, medium, high, xhigh); Claude Code agents pass `--effort` (low … max); Codex agents the levels
  their model offers. Default leaves it to the model. (decision 147)

### Fixed
- **Idle Hermes agents no longer show as offline after Score restarts.** An agent list asked for in the first seconds
  after a restart marked every idle agent offline until something changed; it now waits for Score's first look at the
  gateway.

## [3.8.6] — 2026-10-27

### Fixed
- **Library text uses the editor's whole width**, like tables (it stopped at a reading-width column on wide screens).

## [3.8.5] — 2026-10-27

### Fixed
- **Library tables use the editor's width.** On a wide screen only text lines keep a readable length; a table can use
  the whole editor (the "hard border" through the editor is gone). (decision 146)
- **Table sizes fit any screen.** Widths are kept as shares of the space and row heights in text units, so a table
  sized on one screen keeps its proportions on another; sizes saved earlier today reset once.
- **Table cells wrap between words**, never letter by letter; a table too wide for its space scrolls sideways.

## [3.8.4] — 2026-10-27

### Fixed
- **Deleting a run's room no longer blocks new work after every restart.** The startup check now knows the run's
  leftover journal entries belong to a deleted run. The "Starting work is blocked" card's button is readable again in
  the new shell. (decision 145)

### Added
- **Library tables: resize the whole table and each row.** A corner grip makes the whole table wider or narrower; a
  grip on each row's first cell sets its height. Kept on this device per note, like column widths.

## [3.8.3] — 2026-10-27

### Added
- **Library tables: drag a column wider.** Each header has a grip on its right edge (double-click resets). Widths are
  kept in this browser for that note; the Markdown is unchanged. (decision 144)
- **Library tables: select and copy cells.** Drag across cells (or Shift+click, Shift+arrows) to select them and press
  Ctrl+C: they paste into a spreadsheet as cells and into a document as a table.

## [3.8.2] — 2026-10-27

### Fixed
- **Claude Code job steps no longer fail after writing their answer.** Claude Code 2.1.311 sends notices Score didn't
  know (a thinking estimate, a refused tool call, sub-agent bookkeeping); they no longer count as a possible failure.
  When an unknown record does stop a step, the message now names its kind. (decision 143)

## [3.8.1] — 2026-10-27

### Fixed
- **Phone: menus stay on screen.** The room, job and chat ⋯ menus ran off the left edge when their button sat on the
  left; they now open under the button, shifted to fit.
- **Phone: the Library's list folds.** Once you pick a note, the notes list folds to one bar (Notes and files ▾, with
  New note) so the note fills the screen; a tap brings the list back, the next pick folds it again.

## [3.8.0] — 2026-10-27

### Added
- **Archive a recipe.** A recipe that has runs can be archived: it leaves the Recipes list (an Archived filter shows it,
  with Unarchive) and Start a job, and its past runs keep their history. (decision 142)
- **Delete with runs.** When a recipe really should go, Delete with runs removes it and every run of it after you type
  its name; refused while one of its runs is still going.

## [3.7.13] — 2026-10-27

### Fixed
- **Spend by agent keeps a long amount inside the card** ("$0.49 estimated" ran off it); a removed agent with nothing
  spent isn't listed.

## [3.7.12] — 2026-10-27

### Fixed
- **Deleting a run's room also deletes the team-room job that started it**, so its thread leaves the Threads list
  (an ordinary job delete: Undo brings it back; a job still working is left alone). Jobs already left behind by a
  deleted run room are removed once (migration 0096).
- **"Not confirmed as ended" says what happened in plain words**: a turn you stopped that Hermes cancelled says so, and
  the card explains that Stop waiting for this marks the work failed and pauses a running job for you.

## [3.7.11] — 2026-10-27

### Fixed
- **Replies use Markdown, and tables show as tables.** Hermes tells models on its API server to "assume plain text", so
  some wrote tables as bare `|` lines. Every run Score starts now says Score renders GitHub Markdown (tables need a
  separator row), and the chat shows a table written without that row as a table once the reply is complete.
  (decision 141)

## [3.7.10] — 2026-10-27

### Fixed
- **@ in the team room no longer offers removed agents** (nor ones still being set up or deleted); To's Add someone
  matches. An edited old message to a removed agent still shows its name.

## [3.7.9] — 2026-10-27

### Added
- **Reload MCP from Score.** Start a job's tool check (when it isn't ✓) and the agent's Score access card have a
  **Reload MCP** button: it restarts that agent's Hermes inside the shared gateway (only that profile; for `default`
  the whole gateway, which Hermes refuses while any session is live), so it fetches Score's tools again. It asks first,
  and Score refuses while it sees the agent working, with a turn queued or waiting on an approval. (decision 140)

## [3.7.8] — 2026-10-27

### Fixed
- **Start a job checks the planner's MCP tools on live.** "Score cannot see which MCP tools the lead has" showed every
  time. Score now remembers the tool list its own MCP server hands each agent's Hermes: every `orch.*` tool → ✓; an
  older list → "Reload MCP" (a real failure); never asked since its key was set up → one reload asked for. (decision 139)
- **The composer's `/` and `@` lists show every option** instead of one row (a style left over from the classic shell).

## [3.7.7] — 2026-10-27

### Added
- **Score checks a new Claude Code or Codex version itself.** These CLIs update themselves; a version Score hadn't been
  told about used to stop the agent taking job steps ("Score hasn't verified what … reads on its own"). Now Score reads
  the new version's help (never a prompt, no quota) and accepts it when every flag Score relies on is still described
  the same way. If one changed, the message names it. (decision 138)

## [3.7.6] — 2026-10-27

### Fixed
- **Claude Code 2.1.311** (the version that updated itself on this machine) is verified for orchestration and recipe
  steps: what it reads on its own is unchanged from 2.1.302, so Score can say what a step could reach again.

## [3.7.5] — 2026-10-27

### Fixed
- **Coding agents can lead a room again.** Team lead… and New team offer Claude Code, Codex and Antigravity agents
  (they lead the room's messages and hand-offs, as they could before 3.1.0). In a room a coding agent leads, Start a
  job's "lead decides" asks **Who plans it** among your Hermes agents, since planning still needs a Hermes agent.

## [3.7.4] — 2026-10-27

### Fixed
- **Removing an agent whose Docker sandbox left root-owned files.** Hermes can't delete such a folder, so the removal
  preview now says so before anything starts and gives the exact command (`sudo chown -R <you>: '<folder>'`, which
  hands the files back without deleting anything). If a removal still stops on them, the panel names the folder and
  the same command instead of "The CLI refused or didn't confirm this step".

## [3.7.3] — 2026-10-27

### Changed
- **Stop is an icon**: a red rounded square, in the message box and on a reply that is being written (screen readers
  still hear "Stop"). It is a protected control, so no theme can hide it.

### Fixed
- **Removing an agent that Hermes didn't finish deleting.** Hermes can fail a profile delete when its gateway recreates
  the profile's folders while they are being removed. "Delete profile" now offers Retry, but only on the very folder
  the removal began on (a new profile with the same name is never deleted).

## [3.7.2] — 2026-10-27

### Fixed
- **A job that wouldn't stop.** Hermes can accept a Stop and never end the run (one stuck on an approval it forgot).
  Pressing Stop again at least 5 seconds later now ends it in Score as stopped, so the job and the agent are free; the
  Remove panel offers "Stop … anyway" for the same case. (A second Stop means "stop it now": a run that was only slow
  to finish is ended in Score too.)
- The Stop button in a one-to-one is a pill that fits the word.

## [3.7.1] — 2026-10-27

### Fixed
- **Removing an agent that still has work.** Remove agent… now offers **Stop <agent>'s work** when running or queued
  work is what holds the agent: queued messages end (with a note in their job) and running work is asked to stop, then
  the panel checks again. A run Hermes no longer has is ended in Score as stopped, so it can't hold an agent forever.
- The name you type to confirm ignores capitals and spaces (tablet and phone keyboards capitalise the first letter),
  and the panel says when it doesn't match.
- An agent whose setup stopped partway can be removed from the panel, as 3.3.0 intended.

## [3.7.0] — 2026-10-26

### Fixed
- **Tablets.** Held upright (about 600–860 px wide), the team room now uses the whole width with its header lined up
  with the jobs and the message box; a one-to-one's messages and box fill the sheet; Usage shows two cards per row.
  On a touchscreen tablet held sideways, buttons, chips, links and message actions are big enough for a finger
  (44 px), and message actions always show (a touchscreen has no hover).

## [3.6.1] — 2026-10-26

### Changed
- **User guide** (docs/USER-GUIDE.md) rewritten for the new shell: getting around, the team room, more teams, one-to-ones,
  runs and recipes, an agent's page and live screen, the Library, Settings and coding agents.
- **README** reworked for Score 3.6, with 22 new screenshots of the demo team.

## [3.6.0] — 2026-10-26

### Added
- **Choosing a team** when you have more than one: a trigger can start its jobs in any team (Settings › Tools and
  triggers, "Starts jobs in"), with that team's lead; "Share to a team" from a one-to-one picks the team and its job;
  "Add someone" and Elsewhere's "Bring into a job" start the job in the team you choose. With a single team nothing
  changes on screen.

### Fixed
- Deleting a room whose jobs had Workbench review notes or trigger calls failed with an error; it works now. A room
  with a question still waiting for your answer counts as busy and can't be deleted until it is answered.
- A trigger whose team is archived or deleted starts its jobs in the first team room.

## [3.5.0] — 2026-10-26

### Fixed
- **Removed agents** no longer show in the dock, the side panel's one-to-ones, Search's "Message …" actions or the
  move-chat picker, and their pages no longer offer Message. Agents that are still setting up stay in the dock but
  can't be messaged yet. An open link to a removed agent's chat still shows its history.
- **Retry and Try another** appear only on replies to your own message. A reply that came from a hand-off between
  agents no longer shows them (the server refused them anyway).
- **An exchange paused for you never loses its held turn**: when another turn can't go on while you decide, the pause
  card names the agents whose turns were dropped, so you can ask them again afterwards.
- **Previewing a session from Elsewhere** no longer creates a room; only "Bring into a job" does.
- **Triggers**: creating a trigger twice by retrying (same settings, within 10 minutes, never called) returns the
  first one instead of leaving an unused twin. A report-back tool whose name suggests it changes things gets a
  warning in the trigger's settings.
- **Themes**: the safety guard no longer switches a theme off when a decision card sits far down a pane that scrolls
  itself (it treated that card as pushed off screen). Hostile layouts stay caught.

### Changed
- Test reliability: recipe names, gate titles, the workspace phone screenshot and file uploads no longer collide or
  race in the full test run.

## [3.4.0] — 2026-10-26

### Added
- **More than one team**: Team room ▾ › **New team…** makes a team room with the agents you choose (an agent can be
  in several teams) and a lead from among them. It works like the team room: jobs, hand-offs, needs-you cards,
  recipes and "lead decides" runs started there. Rename, archive, delete it or change its **Members…** from its ⋯
  menu; switch teams from the Team room ▾ menu. The first team room still holds everyone and is what triggers and
  "Share to the team room" use.

### Fixed
- The agent page header: "Team" sits on the same line as the "/" and the name, and "Remove agent…" and "Look at its
  screen" line up with the Message and Pause buttons.

## [3.3.0] — 2026-10-26

### Added
- **Live screen** on an agent's screen page: a read-only live view of the agent's Hermes Bot Desktop (computer use),
  about once a second. Score reads it from the screen's own local socket and only ever asks for pictures: no keys,
  clicks or clipboard, and it never takes control. While someone has taken over the screen in Hermes, nothing is shown;
  a screen inside the agent's sandbox is reported, not shown. Hide/Show per device.
- **Removing an agent whose setup stopped**: Remove agent… now works on an agent whose setup stopped with a recorded
  error (for example a refused model step whose Retry keeps failing). The stopped setup is abandoned first; if Hermes
  never made the profile, only Score's records are retired. A setup whose last step Score lost track of still asks you
  to confirm what happened first.

### Changed
- **README** rewritten for the new shell, with 17 new screenshots of the demo team.

### Fixed
- A run's approval card and its Pause / Stop buttons use the new shell's pill buttons.
- Search shows a job's agent instead of a blank square.
- The default theme passes its own contrast check in dark and light (agent names on result cards, unread badges, the
  replay's Live label, the screen's empty text).
- The agent page keeps "needs you" and its facts on one row.

## [3.2.0] — 2026-10-26

### Added
- **Room tools** for rooms other than the team room (⋯ menu): Rename…, Pin / Unpin (pinned first in the room list),
  Archive / Unarchive (archived rooms hide behind "Show archived"; an open archived room shows a badge with Unarchive),
  Project… (choose, create with a colour, or clear; the list groups by project) and **Export as JSON** (also on the team
  room).
- **Recent runs** on an agent's page: filter by outcome and see each run's cost.

### Fixed
- A room whose messages were all deleted can show them again ("Show deleted messages" appears when something was
  deleted).

## [3.1.0] — 2026-10-26

### Added
- **Team lead** in the team room's ⋯ menu: choose which agent leads (gets unaddressed messages and lead-decides jobs).
- **Usage**: a custom date range and a per-agent table (jobs done, runs, median time, first-time pass, cache hits,
  spend, an "Unknown agent" row); the CSV and the Journey chart follow the range.
- **Agent memory search** on the agent page, with a confirm before forgetting a note.

### Changed
- **The Customizer's Shape options work in the new shell**: corner roundness, borders, shadows, glass (frosted panels)
  and spacing (compact / airy). Decisions and anything holding one always keep a solid fill; built-in themes that set
  these (Harbour: glass; Ledger: sharp corners and strong borders) now look as designed.

### Fixed
- On a phone, the row of agents in the room wraps instead of running off screen (with a large team it made the theme
  safety check switch the theme off).

## [3.0.0] — 2026-10-26

### Removed
- **The classic view.** Score is the new shell only: the classic pages (Chat, Team, Knowledge, Reports, classic
  Settings, classic Watch, the classic terminal page), the "Use the classic view" switch and their styles are gone
  (decision 132). Every old link still opens the right place in the new shell, with its query and anchor.

### Added
- **The Journey chart** (tasks, notes, skills and memory over time) in Settings › Usage.
- **Browser notifications and the "update available" banner** in the new shell (they only ever worked in the classic
  view).
- **Open terminals** are listed and can be closed in Settings › Remote access and security again.
- **Models in pickers** (which models appear in the pickers) in Settings › Connections, and **deleting a routine**.

### Changed
- A task attempt opens inside the new shell (`/b/attempts/…`), with Back.
- The team room opens at its newest message and follows new ones; scrolling up to read stops it, and hover buttons
  no longer make it jump.
- An unchecked Hermes build (approvals paused) is announced across the app, not only in Settings.

### Fixed
- The built-in Harbour theme was switched off on Settings › Look; a shared message's source line could sit unreadable
  on a theme picture; the Settings gear and phone tab were not protected from themes.
- Start a job offered agents being set up, deleted or removed; `/compress` did nothing in a one-to-one; workspace links
  didn't open their file; Usage dropped the "estimated" marker on coding-agent spend; Settings sections didn't open at
  the top; two refusals showed raw wording.

## [2.8.0] — 2026-10-26

### Changed
- **Recipes is its own page** (`/b/recipes`, Recipes in the top bar) with your recipes and saved workflows in one list
  and the editor in the new style: the graph (add, connect, drag, delete, keyboard, undo/redo, preview, the live
  overlay of a running copy, issues), an "As text" step list, step settings, saved versions, duplicate, delete.
  Run opens Start a job with the recipe. Old workflow links open it.
- **Start a job** has the recipe options the old start dialog had, under More options (steps at the same time, an
  estimate per step, most coding steps, quota floor), checked before Start, and says that with a spend cap a step
  whose cost Hermes doesn't report pauses the run.

### Fixed
- The budget, "Ask me before" and More options parts of Start a job are now protected from themes like the rest of it.

## [2.7.0] — 2026-10-26

### Changed
- **The Customizer is part of Settings › Look** in the new style (the last classic settings page). Tabs for Theme,
  Colours, Background, Fonts, Shape, Spacing and Custom CSS; colour groups follow the new screens (ground and panels,
  text, things for you and results, lines, agent screen and code); previews of the Team room, Team, an agent page, an
  agent's screen and Settings. A theme's background picture now shows through the new shell. On a phone the editor
  opens first, with a way back to all settings.
- Dropped with the classic screens: the navigation rail and menu order options, page width, the Chat tab and the Flow
  and Tasks colour groups (older themes keep those values; contrast warnings for them stay, marked "classic view").

## [2.6.0] — 2026-10-26

### Changed
- **Runs live in the side panel** (the last classic run page is gone). Recipe runs and lead-decides runs are listed
  under **Runs**, between Library and Thread; a run opens as its steps, with what each agent did, its status and reply,
  the decisions waiting for you on top, and **Graph** and **Log** tabs, spend, limits and inputs. A lead-decides run
  shows its goal and plan; a recipe run warns when one of its agents was replaced or removed since. On a phone the run
  opens in the side sheet. Old run links open it there.

### Fixed
- A team room whose first read failed no longer loses half-typed fields when it retries.

## [2.5.0] — 2026-10-26

### Changed
- **Watch is now part of the agent's screen page** (the last classic page it used to open). The editor is shown large,
  the terminal and browser as small cards beside it (tap one to swap it in), other screens as chips, and whatever the
  agent asked you stays pinned above its steps. While the agent works, the large screen follows what it is using; your
  pick holds until it moves to another screen. Replay from any step or time, newest steps first with the full history
  on request. Old Watch links open the screen page.

## [2.4.0] — 2026-10-26

### Added
- **Try another reply.** On an agent's finished reply, **Try another** asks it for a different answer to the same
  message. The versions stay together as one message with a pager (‹ 2 / 3 ›); on a phone, swipe it sideways. The
  newest is shown; your pick is remembered on this device. The agent remembers its earlier answers (it says so under the
  message) — nothing is rewound in Hermes. A failed reply keeps **Retry**, and its retry joins the same versions.

## [2.3.1] — 2026-10-26

### Changed
- **A conversation deleted in Hermes is noticed at once** (bridge plugin, `on_session_delete`): Score moves that room's
  agent to a fresh conversation straight away and says so in the room when you deleted it; Hermes' own tidy-up of
  empty conversations is followed silently. Before, Score found out on the next message.
- **Hermes compacting a conversation is logged** in the agent's activity (`post_compaction`).

## [2.3.0] — 2026-10-26

### Added
- **Agents can ask you questions.** When an agent stops to ask something (Hermes' clarify tool), the question shows up
  under Needs you, in the team room, in your one-to-one with that agent and on the dock: answer in writing, pick an
  option, or pick several. Before, the agent waited silently for up to an hour. Answered and ended questions leave a
  short line in the conversation.

### Fixed
- **A conversation deleted in Hermes no longer stalls the room.** Hermes never lets a deleted conversation id be used
  again (also when it tidies up empty ones). Score now starts a fresh conversation for that agent, says so in the room
  and sends your message again once.
- **"Ran out of steps"**: a turn that used up its tool calls keeps its summary and says how to carry on ("continue"),
  instead of "This run failed".
- New Hermes 0.22.5 events (queued, steered, tool progress) are recognised instead of counted as unknown.

## [2.2.0] — 2026-10-26

### Added
- **Agents with eyes** (new shell): every agent glyph has big blank white eyes shaped for its silhouette, and they show
  what the agent is doing: looking around and blinking when idle, flat line eyes when thinking, half-lidded while
  working, big round shocked eyes (and a shake) when it needs you, happy ^ ^ when done, sleepy when paused or offline.
  The big glyph on an agent's page, Add agent and first run follows your pointer and says hi when tapped. Nothing
  moves with reduced motion; the classic shell keeps its eyeless glyphs.
- **Two new shapes**, ball and flower.

## [2.1.3] — 2026-10-26

### Added
- **Terminal icon** beside Settings (when the server's terminal is on): opens the terminal inside the new shell, Back
  returns; Ctrl+` (Cmd+` on a Mac) toggles it, also from inside the shell.
- **Folders in the Library's notes list**: New folder next to New note; folders collapse (with their subfolders), empty
  folders show, a picked folder is where new notes go, "Notes" takes you back to the top level.

### Changed
- **One-line composer placeholders** ("Message the team"); the @/command hint shows while you type and is read by
  screen readers. Long messages grow the box, then scroll.
- **Finished jobs fold** to one row in the team room (Show/Hide); a job stays open while anything in it needs you, is
  pinned, or waits to be sent back.

## [2.1.1] — 2026-10-26

### Fixed
- **Approvals work again with Hermes 0.22.5.** Its session authority sends approval requests with a new id
  (`prompt_id`) and accepts answers only with the run's current execution generation; Score read the old shape, so
  approvals for runs Score started never reached Score after the upgrade. Score now reads both shapes, answers in the
  one Hermes expects, and treats an answer for an older generation as already settled.

## [2.1.0] — 2026-10-26

### Changed
- **Hermes Agent v0.22.5** (the owner's install, main `d778246c`) is a tested build: Score's compatibility check
  passes again, so approvals relay through Score as before. Score's session readers were checked against Hermes's new
  session database layout; Advanced config lists the settings of the new version; three new dangerous-command
  categories are known to Rules (they ask first).
- **Score's agents keep every tool visible**: Hermes 0.22.5's Tool Search (which hides plugin and tool-server tools,
  including Score's own, behind `tool_search`/`tool_call`) is turned off for Score's agents; new agents get the same
  setting when they're set up.

### Fixed
- The composer's **+** menu opened off the left edge of the window in the new shell; it now opens beside the +, fully
  visible (team room, one-to-ones, job threads).

## [2.0.12] — 2026-10-26

### Changed
- **Editing a message no longer asks first**: press Edit, change the text and send. Score rewinds the agents and posts
  the correction by itself. A dialog appears only when it can't: an agent is still working, an agent's session can't
  be rewound, or the room has a live share link (which still shows the old message and can be revoked there).
- **Long lists on an agent's More fold**: memories, skills, tools, plugins, channels and rules show the first few with
  "Show all N"; inputs and decision buttons always stay visible.

## [2.0.11] — 2026-10-25

### Added
- **Message actions everywhere**: Edit (your own messages; the agents rewind to before it), Copy, Save to Library,
  Retry, Pin and Delete now work in one-to-one chats and job threads too, not only in the team room, with the
  versions of an edited message (‹ 2 / 3 ›) and Show deleted.
- **Delete chat** for a chat you started with an agent (undo for 10 seconds), and **Clear chat** for a one-to-one's
  main chat. Both are Score-side: the agent's Hermes session may still remember.
- Deleting a message shows Undo and says when a delete failed.

### Fixed
- Retry is offered on every agent reply to your message (also when two agents answered), not just the first.
- Edit from a job thread on a phone closes the thread and puts the message in the composer.

## [2.0.10] — 2026-10-25

### Added
- **API keys for local models**: the "Add a local model" form takes an optional key, and each local model's row has
  Add key / Change key. The key goes to Hermes for every agent; Score never keeps, logs or shows it. A local model
  shows "Key set" when it has one. An agent that picks a keyed local model without the key is told so.

### Fixed
- The room dropdown's Elsewhere list no longer overlaps when a preview is long: rows grow and the preview stays on one
  line (the full title shows on hover).
- The Library on desktop: the notes list sits beside the note; Backlinks, Links, Properties and History form a column
  beside a wide panel, or a two-column grid under the note on a narrower one; the editor toolbar wraps.

## [2.0.8] — 2026-10-25

### Added
- **Reuse a removed agent's name**: Add agent says the name belonged to a removed agent and asks you to tick "Use the
  name … again" (its old messages, runs and reports keep the name). The new agent starts fresh.
- **A stopped setup or removal shows on the agent page** with Retry or Confirm right there, and the Remove panel shows
  the stopped step instead of a greyed-out button.

### Changed
- **More on the agent page** is a grid of compact cards in the new design (Remembers, Skills, Can use, Workspace,
  Repeating jobs, Delete, then Goes ahead without asking, Never rules, Plugins, Channels, Looks, Name and role, Recent
  runs, Score access, Todo) instead of the old tabs.
- Pause/Resume is hidden while an agent is being set up or removed.

### Fixed
- Removing an agent clears its pause, so an agent of the same name doesn't start paused.

## [2.0.5] — 2026-10-25

### Changed
- **Remove agent…** opens a removal panel right on the agent page, in the new design: what's still going, any reason
  Hermes can't remove it yet, where the private copy goes, then the agent's name to confirm and the removal's progress.
  Coding agents get the same panel. (2.0.3 only jumped to the old Danger zone.)

### Fixed
- The agent page no longer runs off the right edge of a phone screen.

## [2.0.4] — 2026-10-25

### Fixed
- Settings › Tools no longer offers to remove `score`, Score's own tool server: agents reach Score through it. Revoke
  one agent's access on its page instead.

## [2.0.3] — 2026-10-25

### Added
- **Remove a connection** in Settings › Connections and Tools: a model provider (a local one leaves every agent's
  Hermes profile; a hosted one loses its stored sign-in or key), a tool server, or a messaging channel. Each asks first,
  runs through Hermes's own commands, and checks Hermes afterwards. A provider an agent still uses is refused, naming the
  agents. Channels and tool servers drop out of a running gateway when it restarts.
- **Remove agent…** on the agent page takes you to its delete step.
- **The v1 pages inside the new shell**: workflows, run pages, Watch and the Customizer open under `/b` with the new
  shell around them; old links (including `/chat/<room>`, with any `#anchor`) redirect. Recipes shows each recipe's last
  run instead of linking to the old runs list.

### Changed
- **A local model provider (LM Studio, Ollama, …) added in Score reaches every agent**: it is copied into each agent's
  Hermes profile, and picking its model for an agent copies it there first, instead of refusing.
- Agent pages show Hermes's own reason when a change is refused.

### Fixed
- Settings › Rules was dark on dark in the dark look; the Watch approval bar was unreadable in dark and under a theme
  that fails contrast.

## [2.0.1] — 2026-10-25

### Fixed
- **Add an agent** says why it can't add one (the server's blockers and any missing field), instead of a greyed-out
  button. Live servers need `SCORE_BRIDGE_INSTALL_URL` and `SCORE_BRIDGE_INSTALL_REF` (docs/SETUP.md) to create agents.
- **Coding agents are in the team room** and can be its lead; the room's members follow the team as agents are added,
  become ready or are removed (a removed lead is unseated and its queued turns end).
- **Recipes** no longer shows the first-run page through its backdrop while the team room has no lead.
- **Pair another device** explains why it's off (type the security password, or set one first; `scripts/score pair`
  needs neither).

## [2.0.0] — 2026-10-25

The new Score: one team room instead of separate destinations. Built in Phase 11 (docs/PLAN.md); the old pages that the
new shell replaces are gone.

### Added
- **The team room** (`/b`, now the default): every agent in one room, work split into **jobs** with their own tabs,
  threads and sessions. Agents hand work on with **exchanges** (ask, review, hand off, approve, send back) instead of
  @mentions, within turn budgets, job turn limits and spend caps; when one is reached the job pauses and asks you.
- **Needs you**: one protected strip in the room for everything waiting on you — approvals, paused exchanges, a lead's
  question, run safety (quota, spend, unconfirmed ends), report-back, blocked Hermes tasks and the "starting work is
  blocked" review — with a count on the phone's Room tab and announcements for screen readers.
- **A job's thread**, **Results** (what each job made) and the **Workbench** (files with who wrote each line, review
  notes, an agent's screen as an event replay).
- **One-to-ones** with each agent (private by default; share a message to a job, add someone, take a thread aside).
- **Start a job** with a recipe, limits and checks; **recipe editor**; **Library**; **Search** (jobs, messages, notes,
  commands, settings, routines).
- **Team** and **agent pages** (how it works, where it runs — this machine, Docker or SSH — with an honest "separated"
  label), **Add an agent**, **Settings** (connections, look, notifications, system, usage, team rules, security).
- **Webhook triggers** that start jobs from other apps (signed calls; each trigger's jobs start with a $5 spend cap,
  at most 10 open and 100 a day) and **report-back** of a job's result to where it came from.
- **Job menu**: rename, close and reopen, delete with undo, share a read-only link, export.
- **Phone layout**: a job list, full-screen job chats, sheets, a tab bar.
- **Themes** on the new shell, with the protected layer and the contrast fallback covering every decision.

### Changed
- `/` opens the new shell. The classic Chat, Team, Library, Reports, Settings, Watch, workflows and orchestration runs
  stay reachable ("Use the classic view"); orchestration runs moved to `/runs/:id`, workflows to `/workflows`, Watch to
  `/watch/:agent` (old links redirect).
- Older rooms and one-to-ones route with exchanges (migration 0086).
- Agents are colour + shape everywhere; motion is Calm or Still.

### Removed
- The Now page (Score timeline, Flow graph), the Tasks board, the chat-first `/u` view and its admin switch, the room
  stage, pop-out windows, pet packs and portrait looks (Cut-out, Ring, eyes, moods) and Lively motion. Blocked Hermes
  tasks are answered from Needs you; the tasks themselves stay in Hermes.

### Upgrade notes
- Database migrations 0080–0087 run on the first start (rehearsed on a copy of a live database). Back up first.
- The Hermes plugin `score_bridge` gains the exchange tools: update it on each profile and restart the gateway.
- Stored pet packs (`~/.score/packs`) are no longer used.

## [1.14.0] — 2026-10-20

### Added
- **Setup offers the service.** The first `scripts/score start` in a terminal asks whether to run Score as a service
  (starts at boot, restarts after a crash). Yes installs it with the settings you started with; no is remembered and
  `scripts/score service install` does it later. Scripts and anything without a terminal are never asked.
- **Settings › About says whether Score runs as a service**, with the command to turn it on.

### Changed
- **Limits left** (coding agents) is easier to read: each limit is a block with its name and "% left", the bar, and
  the reset time, and the notes sit apart below.

### Fixed
- The launcher only drives the installed service for the data folder it was installed for; commands for any other
  folder (tests, a second home) act on that folder only, and installing or removing the service from another folder is
  refused.

## [1.13.0] — 2026-10-20

### Added
- **Run Score as a service.** `scripts/score service install` installs Score as a systemd user service: it starts at
  boot (with linger) and restarts after a crash (up to 5 times in 5 minutes). Your `SCORE_*` settings and `PATH` are
  kept in a private file (`~/.config/score/score.env`). `service status` and `service uninstall [--purge]` go with it.
  Once installed, `scripts/score start|stop|restart|status|pair|logs` work through the service, and the launcher never
  runs a second copy beside it. New `scripts/score restart` and `scripts/score run` (foreground). See SETUP.md step 9a.

## [1.12.2] — 2026-10-19

### Changed
- **The agent icons next to each room in Chat's sidebar now show who is busy there right now** (a reply in progress,
  or an approval waiting for you), the same as the room stage and its header, instead of everyone who wrote in the
  last 10 minutes. They update live, and only when something changes.
- The stage shows "waiting for you" only while the approval can still be answered (not after Hermes's approvals go
  quiet or are switched off for compatibility).
- **OpenCode is no longer offered** as a coding agent; it was never supported (Claude Code, Codex and Antigravity are).

## [1.12.1] — 2026-10-19

### Fixed
- **A pet pack could vanish.** Score's own test runs (on the same machine) could clear uploaded pet packs from the live
  data folder, so an agent fell back to its mark after the next reload. Tests now never touch the real data folder, and
  Score only tidies its packs and staged ZIPs in the data folder its own database lives in.

## [1.12.0] — 2026-10-19

### Added
- **Room stage.** Under each chat room's title, a strip where the room's members live: agents with a pet pack play it
  (with their mark as a badge), the others are their marks. While resting they wander, stop, and take breaks (coffee,
  stretch, read — whatever the pack has); after 5 quiet minutes they nap. The stage shows what is happening in the room:
  the one writing works, the one that has started but not written yet thinks, the one waiting for your approval steps
  forward with "!", and a hand-off turns the two toward each other. Click a member to @mention it (and see its wave).
  "Hide stage" is remembered per device; Settings › Look › Agents (Lively / Calm / Still) and reduced motion apply; on
  phones up to 5 members show, then "+N".

### Changed
- The room header's status line now says what members are actually doing in the room ("Thinking…", "Working…",
  "Waiting for you"), from the same source as the stage, instead of listing everyone who wrote in the last 10 minutes.

## [1.11.1] — 2026-10-19

### Changed
- Pet avatars (Team card, agent page) stand on a soft shadow under their feet instead of a grey floor band with a line.

## [1.11.0] — 2026-10-19

### Added
- **Agents with a pet pack look like their character everywhere**: in the side list, chat, Now, Tasks, Flow and
  mentions, a round portrait from the top of the idle animation, with a ring in the agent's colour and its mark as a
  badge (at the smallest size, the portrait inside the agent's shape). It plays when you point at it; never under Still
  or reduced motion. The Team card and agent page keep the full animated pet.
- **Upload progress everywhere**: agent import (up to 200 MB), chat attachments (each file), workspace uploads (each
  file) and theme ZIP installs show "Uploading · 42% · 84.0 MB of 200.0 MB", then what the server is doing.
- **Big files in Knowledge**: files up to 256 MB (were 25 MB), ZIPs that unpack to 1 GB. Files over 25 MB are kept and
  downloadable, but not searched or previewed ("Too large to preview (over 25 MB). Download it to open it.").
  Downloads stream from disk.

### Changed
- **A previewed ZIP goes up once**: Knowledge keeps the ZIP it previewed, so Keep, Unzip and an "already exists" retry
  don't send it again (kept for 30 minutes; at most 8 ZIPs, 1 GB).
- **Pet-pack errors name the file**: "luna.zip wasn't accepted:" above the reasons, each reason names the file inside
  it, and an animation that breaks off says where, e.g. "idle.webp: This WebP breaks off: its header says it ends at
  1.8 MB, but the file is 5.1 MB, so only its first 35 frames would play. Export it again."

## [1.10.1] — 2026-10-19

### Changed
- Pet packs can be much bigger: up to **32 MB per animation and 256 MB per pack** (were 8 MB and 64 MB), as a ZIP or
  as files.

## [1.10.0] — 2026-10-19

### Added
- **Agent marks.** Every agent is its shape in its colour, now with 20 shapes (cloud, cylinder, heart, drop, bolt,
  moon, leaf, blob, shield, octagon, bubble and gem join the original eight) and two looks: **Cut-out** (solid, eyes
  cut through; the default) or **Ring** (an outline with solid eyes). Marks breathe and blink at rest, pulse while
  working, look up while thinking and ripple when they need you; their eyes follow your pointer.
- **Pet packs: animated avatars.** On an agent's page (Look, colour and shape › Pet pack), upload a ZIP or the files of
  a pack: looping animations named by activity (`idle`, `work`, `think`, `needs`, `sleep`, and optional `walk`,
  `stretch`, `coffee`, `read`, `greet`, `happy`) as animated WebP, APNG or GIF, plus an optional `pet.json`. The agent's
  Team card and page header play the animation for its mood, with a crossfade; missing activities fall back to `idle`
  with Score's overlays. Point at it for "hi!", click it for a heart. The mark stays as its badge and in lists. "How to
  make a pack" in the panel has the naming table and rules. Upload shows its progress.
- **Settings › Look › Agents:** Lively, Calm or Still (per device; Still also follows reduced motion).

### Security
- Packs are checked from their bytes (type, size, 64–2048 px, the image structure to its end) and ZIPs go through the
  same rules as theme packages; files are stored under activity names only and nothing in a pack is ever run.

## [1.9.5] — 2026-10-19

### Fixed
- Knowledge uploads show their progress: the file, "file 2 of 3", percent and megabytes sent, and what happens after
  ("Checking the zip…", "Unzipping…"). A big zip no longer uploads in silence.
- Uploading at the top level of Knowledge says so ("Added pack.zip at the top level"; the drop hint names the top
  level), so it isn't mistaken for the folder called Knowledge.

## [1.9.4] — 2026-10-19

### Fixed
- Terminal: copying inside **tmux** (and vim or other programs that copy with the standard OSC 52 sequence) now puts
  the text on your clipboard. A program can only do that right after your own key press or mouse release in the
  terminal, never read your clipboard, and "Copied." shows each time. Holding Shift while dragging still selects in
  the browser terminal itself, past tmux.

## [1.9.3] — 2026-10-19

### Fixed
- Terminal: copying works on the LAN address too. Ctrl+C (with text selected), right-click (with text selected) and
  the Copy button copy through the browser's own copy event, which needs no clipboard permission; "Copied." confirms
  it. Before, copying relied on a clipboard permission the browser can refuse on a self-signed address.

## [1.9.2] — 2026-10-19

### Fixed
- Terminal clipboard, the Windows Terminal way: **Ctrl+C copies** when text is selected (and is still the interrupt
  when nothing is), **Ctrl+V or Ctrl+Shift+V pastes**. The key bar has Copy and Paste buttons for the mouse and phones.
  ⌘C/⌘V on a Mac work as before.

## [1.9.1] — 2026-10-19

### Fixed
- Terminal: the security password field sat right against its label; it now has the label above and a full-width field,
  like the other password fields.

## [1.9.0] — 2026-10-19

### Changed
- **Settings is one page per section** instead of one long column: Models and keys, Connections, Rules and approvals,
  Look, Notifications, Knowledge, Shares, Advanced, Backup, Logs, About (plus Remote access and Terminal when they
  apply), each at its own address such as `/settings/logs`. The list on the left is the navigation; on a phone the
  Section picker switches pages. ⌘K finds each section ("Settings: Logs"). Old `/settings#…` links still work.

## [1.8.2] — 2026-10-19

### Fixed
- Themes with a side navigation (Harbour, Dense, Studio, …): the terminal button and your avatar now sit side by side at
  the foot of the rail, and the avatar menu fits inside the rail, so its Light / Dark / System choice is no longer cut
  off.

### Internal
- A coding-process test that failed early under load no longer leaves its fake worker running.

## [1.8.1] — 2026-10-19

Fixes from an overnight cross-audit of 1.8.0 (Codex and Gemini 4 Argon) and a verification pass.

### Fixed
- **More consent screens are protected from themes:** starting an orchestration or a workflow (approval policy, spend
  confirmations, what each coding agent can reach), MCP access, Settings › Remote access (password, pairing, paired
  browsers, passkeys) and the pair page. Each is checked as a whole when you act on it.
- Protection starts the moment a custom theme is on the page, before the theme list has loaded.
- The Customizer has a protected way back to Settings (also on its error page) and the command palette (Ctrl+K).
- A reset you make (Ctrl+Shift+0) before the theme list loads is kept; the chat-first view shows its way back at once.
- **Two windows editing one theme:** pictures and fonts are tied to the theme's version, so a stale window can't mix
  two versions; "Save as new" after a conflict keeps the version you had open, pictures and licence included.
- Import › Replace no longer overwrites a newer save made elsewhere.
- "Save as new" takes its new name and isn't left marked unsaved.
- Saving the theme in use updates other open devices; a replaced picture or font reloads.
- Theme storage: no symlink is followed anywhere on a theme file's path; deleting a theme is journaled and leftover
  folders are swept at start; swaps and rollbacks are flushed to disk in a safe order; a zip entry with extra bytes is
  refused, as in the browser; a theme may be called `constructor`.
- Knowledge: a Git failure no longer reads as "saved to history".
- A failed quota refresh no longer holds work on an old reading.
- A coding agent's personality draft survives a refresh of its settings, with "Reload theirs / Overwrite with mine".
- The Customizer checks chat-first contrast against that view's own background.
- **Chat on phones** keeps the newest lines in view when the context ring appears.

### Internal
- Flaky tests fixed at their causes (Chat phone screenshots, the model picker racing the model-list test).

### Known issues
- A Customizer copy of Paper or Dense differs slightly from the original (corner sizes, Dense's spacing and rail).

### Upgrade notes
- No database migration.

## [1.8.0] — 2026-10-18

Phase 9 is complete: a CMS-style theme system with no theme code running.

### Added
- **Customizer** (Settings › Look › Customize…): build a theme live next to a preview of the real app (any page,
  light or dark, desktop/tablet/phone). Sections for colours (every public colour, in plain words), fonts, shape, layout
  (navigation, width, a menu editor), the Now arrangement, chat, a background picture and custom CSS (with what the
  safety filter dropped). Drag or use the keyboard to reorder; undo and redo; Save, Save as new, Export and Import (an
  install preview before anything changes); **Use on this device** or **for every device**. Live contrast checks name
  every hard-to-read pairing — including text over pictures and glass — and approvals stay readable regardless.
- **Three new built-in themes:** **Harbour** (frosted glass over a dusk harbour, left navigation, chat bubbles),
  **Ledger** (flat, sharp, compact, monospace headlines, one menu button), **Studio** (airy, serif, right navigation,
  Needs you first). The style picker shows every theme in its own colours.
- **Theme author guide** `docs/THEMES.md` and an example theme in `docs/themes/example-theme/`.
- Theme packages may carry their font licence (`LICENSE`, `OFL.txt`); exports keep it.
- **Paper, Night shift and Dense** are full theme packages too, so the Customizer's "Start from" copies them.
- The Customizer saves a theme with a picture or a font in place (no re-import needed).
- **Ways back** from a broken theme: `?look=safe`, Ctrl+Shift+0, the command palette, Settings › Look › Reset and
  `scripts/score look reset` (which also clears each device's own choice, including light/dark). The chat-first view
  has the command palette and its own protected way back.
- User guide sections for Look and themes, the Customizer, the chat-first view, the quota guard and coding agents'
  personality and sub-agents.

### Changed
- **Theme CSS is visual-only** (decision 102): colours, backgrounds, borders, corners, shadows, font family/weight/
  style, underlines and opacity. Anything that moves, sizes, clips, hides, animates or changes text spacing is dropped
  by the Customizer and refused on import, with the reason shown. Layout comes from the theme's options instead.
  Ledger and Studio lost their letter-spacing and line-height tweaks.
- Approvals, answers, permissions, passwords, the Settings link and the ways back are **protected**: a theme can't
  hide, fade, cover, clip or make them unreadable. If one does at the moment you act, Score refuses the action, turns the
  theme off and says nothing was sent. A decision (an approval's request and its buttons, the add-coding-agent form)
  is checked as a whole, every field and label included, and reads in Score's own fonts. Theme CSS can't style text selection or other highlights, and
  agent glyphs and Needs-you dots keep a contrasting plate or edge under a theme.
- Theme menu labels must show something: a blank or invisible label falls back to the destination's own name.
- The browser and the server check theme packages with one shared rule set.
- Saving a theme that is already in use says **Save and apply**: it changes every device that uses it.
- Replacing a theme from a file checks it wasn't changed meanwhile (`If-Match`), so two editors can't overwrite each
  other.
- A theme you installed under the name Harbour, Ledger or Studio is kept as "… (yours)".

### Fixed
- Chat keeps the newest lines in view when the message box finishes laying out after the page loads.
- Watch nests a sub-agent's steps under the right Agent call even when two calls have the same caption.
- Knowledge keeps showing "Save to history again" after a reload until the note really is in history, and says a note
  isn't versioned when Git isn't available.
- Dark mode: Chat's "Start plan" button was white on near-white; the Customizer no longer warns about the main buttons
  of themes with a light dark-mode text colour.
- Replacing or deleting a theme while an interrupted swap is still being recovered is refused instead of mixing two
  versions; so is reading it.

### Internal
- Flaky tests fixed at their causes; a test run that leaves a test agent behind now fails.
- Test workers are capped (`SCORE_TEST_WORKERS`, `SCORE_E2E_WORKERS`, default 4) so parallel runs can't exhaust memory.

### Known issues
- Two editors on the same theme: after one saves new pictures under the same file names, the other's preview and
  "Save as new" can pick up the newer pictures. Fixed in 1.8.1; until then edit a theme in one window at a time.
- A Customizer copy of Paper or Dense differs slightly from the original (corner sizes, Dense's spacing and rail).

### Upgrade notes
- Three database migrations (0075 theme licence files, 0076 theme revisions and the swap journal, 0077 Watch
  sub-agent parents); back up first.

## [1.7.0] — 2026-10-18

### Added
- **Theme layouts (Phase 9, part 2):** a theme can now change Score's whole layout, not only its colours —
  navigation at the **top**, as a **left** or **right** rail, or as a single **launcher** menu button (⌘K stays);
  content width **narrow / wide / full**; the **menu** order, labels and hidden pages (Settings always stays); the
  **Now** cards' arrangement (columns, spans; Needs you is always there); **chat** as bubbles or plain, and the room
  list left, right or hidden until opened; card **elevation**, **glass** surfaces, borders, corner radius and
  density; a **background image** with fit and dim; and separate settings for the chat-first view. Approvals,
  decisions and other protected parts stay solid and readable in every combination. Phones keep a simple top bar.
- **Watch** groups a coding agent's sub-agent steps under "Sub-agent · N steps".
- The chat-first view shows a **workflow header** (title, steps done, Pause, Stop, See full details) and answers a
  workflow's questions in the chat.

### Fixed
- **Coding workers with long home or workspace paths** could fail to start in orchestrations ("policy snapshot larger
  than 4 KB"); the limit is now 64 KB.
- Settings › Look's display-currency fields match the other inputs.
- Unsent text, attachments and recipients in Now's message box survive a theme change.

## [1.6.1] — 2026-10-18

### Changed
- **Agent pages share one cleaner layout** for Hermes and coding agents, following the design: a header with
  **Message** and **Pause/Resume** (Watch and pop-out beside them), consistent gaps between cards, a three-column card
  grid, long lists capped with "Show all N". A coding agent's page has a Personality card with its CLI, workspace and
  quota, then **Limits left**, **Model** and **Access** cards that are edited in place. The limit-floor field is
  left-aligned.

### Fixed
- Cancelling an edit of a coding agent's access no longer keeps the chosen level and the typed security password for a
  later save; a save sends only what changed.
- If pausing an agent partly failed, the retry button repeats the pause instead of offering Resume.
- **Tasks:** choosing two filters quickly (for example Needs you, then a room) no longer drops the first.
- Claude Code 2.1.302 is listed in the coding-worker safety declaration.

### Internal
- Test runs cap their worker processes (`SCORE_TEST_WORKERS`, `SCORE_E2E_WORKERS`, default 4) so parallel runs can't
  exhaust the machine's memory.

## [1.6.0] — 2026-10-17

### Added
- **Themes, part 1 (Phase 9):** Score stores themes and can import and export them as `.zip` packages (`theme.json`,
  sanitised CSS, woff2 fonts, images; no scripts). Settings › Look always shows the style cards; pick a theme for every
  device, or a different one for this device only. Approvals, decisions, password prompts, permission settings, the
  Needs-you items and agent shapes can't be hidden, covered, relabelled or made unreadable by a theme. Ways back from a
  broken theme: `?look=safe`, Ctrl+Shift+0, "Reset look on this device" in the command palette, and
  `scripts/score look reset` on the host. The Customizer and the new layouts follow in the next releases.
- **Sub-agents of coding agents:** a Claude Code turn that used its own sub-agent no longer ends as "not cleanly
  finished"; the sub-agent's steps show nested under its card in Chat and Flow ("Sub-agent · List files · 1 tool call ·
  done"), and Watch marks them.
- **Role and personality for coding agents:** a Personality card on the coding agent's page (role and Markdown
  instructions). Score hands it to the CLI each session (Claude Code as an added system prompt; Codex and Antigravity at
  the start of a session, again only after you change it). Nothing is written into the agent's workspace.

### Changed
- Claude Code **2.1.302** is a tested version.

### Upgrade notes
- Three database migrations (0072 themes, 0073 sub-agent nesting, 0074 coding-agent instructions); back up first.

## [1.5.0] — 2026-10-17

### Added
- **Quota guard for coding agents:** a coding agent whose 5-hour or weekly limit is below its floor (default 10%, set on
  the agent's page or per run) gets no new steps. In an orchestration the lead is told why and picks another agent; if
  it can't, the step waits with "Use it anyway", "Wait until it resets" or "Stop the run" (also in the chat-first
  view). Workflows wait with the same card. Steps already running are never interrupted, and a missing or expired
  reading never blocks. The quota bars mark the floor.

### Changed
- Adding or importing an agent ends on a clear "<name> joined the team" view with Open, Add another and Close, instead
  of a status line under the form.

## [1.4.1] — 2026-10-17

### Fixed
- **Adding an agent with a capital letter in its name** (often added by a phone keyboard) showed "Couldn't read that
  request". The name fields of Add agent and Add coding agent now turn what you type into lowercase, don't
  auto-capitalise, and say "lowercase" in their label; the browser's own check on these fields and on the model name
  works again (its pattern was silently ignored by current browsers).

## [1.4.0] — 2026-10-16

Phase 8: a chat-first view, theme packs, quota meters, a model picker for coding agents and memory notes from compaction.

### Added
- **Chat-first user view** (`/u`): a chatbot-style screen with your rooms and agents in a sidebar, one conversation at a
  time and a large message box. Start an orchestration from chat ("+" or `/orchestrate <goal>`), follow it as short
  status lines between the messages, and answer everything it needs — step approvals, questions, limits — right in the
  chat, with Pause and Stop at the top. Reports, Team and Settings stay in the full (admin) view; switch views from the
  avatar menu. Optionally ask for the security password before this browser opens the admin view (Settings › Look; a
  convenience for a shared screen, not access control).
- **Theme packs** in Settings › Look: Score (default, unchanged), Paper (warm, serif headings), Night shift (deep
  blue-black, navigation on the left) and Dense (neutral, Inter, tight spacing). Each has light and dark variants and
  passes WCAG AA contrast checks; the choice is remembered per browser and applied before the page appears.
- **Usage limits as meters** on each coding agent: Antigravity per model group, Claude Code and Codex from their last
  turn ("as of …"), with % left and reset times in your timezone. No extra CLI calls.
- **Model picker** when you add or edit a coding agent: Antigravity's models from `agy models`, Codex's from its own model
  cache (model fields only), Claude Code's aliases; "CLI default" and "Other…" are always there.
- **Memory notes from compaction:** compacting a room session saves the summary Hermes wrote as a Knowledge note under
  `Memory/<agent>/<year>/<month>/`, with a weight (1–5, default 3) and a monthly index sorted by weight. Notes are never
  overwritten; turn it off in Settings › Knowledge. Only compactions started from Score produce notes (Hermes doesn't
  tell plugins about its own automatic ones).

### Changed
- The avatar in the top bar opens a menu (switch view, theme, log out this browser).
- The Hermes plugin returns the compaction summary (redacted, capped at 32 KB).
- **Antigravity 1.4.0** is a tested version (agy updates itself; checked with a real read-only turn). Its new weekly-only
  "Gemini 4 Argon" limit shows as one meter.

### Fixed
- A long agent description no longer spills over the next lanes on Now or the next entries in the @mention menu: it
  stays on one line, with the full text on hover.

### Upgrade notes
- Two database migrations (0069 quota readings, 0070 the memory-notes setting); back up first as usual.
- Update the Hermes plugin (`hermes_private.py`) on profiles that use Score and restart the gateway while agents are idle.

## [1.3.4] — 2026-10-16

Fixes from two audits of 1.3.2, cross-referenced: a Gemini 4 Argon audit (8 findings, 6 fixed, 2 rejected after checking;
`docs/reviews/2026-10-16-argon-audit.md`) and a fifth external audit (6 findings plus 1 candidate, all fixed;
`docs/reviews/2026-10-16-external-audit-5.md`). Every fix has a regression test that failed before it.

### Fixed
- **Score could freeze all agent work after a restart:** daily journal upkeep dropped the record of a step that was
  stopped before it launched, and the next start then took the journal for truncated. Those records are now kept.
- A settings change that started before you lowered a coding agent's access can no longer raise it back to full access
  without your password.
- After an agent edited a note, two images with the same description and size could swap places. Agents now see
  numbered placeholders like `[image 2: alt, 69 B]`; an ambiguous older edit is refused instead of guessed.
- **Knowledge history status is truthful:** each save reports committed, unchanged, not versioned (ignored folder), Git
  unavailable or failed; a save is never called versioned when Git isn't working; saving unchanged text after a failure
  repairs history, and the editor offers **Save to history again**. Documents, uploads and ZIP imports follow the same
  rules, and wrongly labelled document records are corrected at start.
- A Claude Code or Codex turn that keeps working after its final result no longer counts as completed.
- Shutting down while **Check again** was starting the coding listener could leave the listener running.
- A coding run cut off mid-save could leave a permanent charge on Score's memory budget for coding runs.
- MCP errors now give agents the details they need to retry (for example the current version of a note after a conflict).
- The MCP rate-limit log no longer grows without limit; storage figures for coding steps count every retry.
- Claude Code workers' deny rules name every file tool explicitly (their settings fingerprints change once).
- The Hermes plugin's Knowledge tool descriptions explain the numbered images and the history field.

## [1.3.3] — 2026-10-16

### Changed
- Claude Code **2.1.301** and Antigravity **1.3.6** are tested versions, so agents using them no longer ask you to
  confirm the version (each checked with a real read-only turn; Antigravity on Gemini 4 Argon). To use Gemini 4 Argon,
  set an Antigravity agent's model to `gemini-4-argon-low`, `-medium` or `-high`.

## [1.3.2] — 2026-10-15

Fixes from a fourth external audit of 1.3.1 (seven findings plus one to verify; `docs/reviews/2026-10-15-external-audit-4.md`).
Every fix has a regression test that failed before it.

### Fixed
- Leaving a page while it was refreshing could lose an update and later show old data as current; the page now
  refreshes properly when you come back.
- Upgrading could delete the only record of an unfinished Knowledge move if writing its new copy failed; the old record
  is now kept until the new one is safely on disk.
- **Notes in a folder your `.gitignore` excludes** are saved and now clearly marked **Not kept in history** (badge,
  reason in History, a warning before overwrite or delete). Score never adds them to Git against your rules. When saving
  works but history can't be updated, Score says so instead of hiding it. A note Git already tracks keeps its history
  when its folder later becomes ignored (decision 80).
- A share now keeps the images in its snapshot until the share itself ends, even when the original message is deleted.
- Rejected connections to the coding supervisor socket are closed at once and can't use up its connection slots.
- **Check again** for coding agents now retries starting Score's listener instead of repeating the old error.
- Two simultaneous starts of the same coding turn share one run (not reachable through Score's own callers, fixed anyway).
- Score cleans up its bookkeeping for finished coding runs, so it no longer grows without limit.
- Agents are told that Knowledge writes in ignored folders have no history (Hermes plugin text).

## [1.3.1] — 2026-10-14

### Added
- **Settings › About:** Score's version, build, database schema, contract, Hermes and Node versions, and a **Check for
  updates** button. Score asks GitHub for the list of released versions only when you press it (nothing in the
  background, nothing about you is sent); when a newer version exists it shows the steps to run yourself — Score never
  updates itself (decision 79).
- A coding step waiting for room says so ("waiting for room: other coding steps of this run hold their inputs until they
  are sent or finished"); running workflow steps now show their waiting reason too.

### Fixed
- Four tests that failed only under load now have their real causes fixed (a media fixture that wasn't unique, a fixed
  sleep, the editor's undo grouping by wall clock, and a crash test that watched the wrong process). None was a product
  bug.

## [1.3.0] — 2026-10-14

Stage 3 of coding agents in orchestration (PLAN 7.7c): **workflow steps can be Claude Code or Codex agents.** Design
accepted after two adversarial rounds; Codex code review, a fix round, a verification and a second fix round; every fix
has a regression test that failed before it. Checked live with a real two-step workflow (Claude Code, then Codex).

### Added — coding agents in workflows
- The workflow editor offers Claude Code and Codex agents for step nodes (with their badge); Antigravity
  are shown as unavailable with the reason. **Validate**, saving and starting all report coding problems the same way.
- The run dialog explains in plain words what each coding agent can read and asks for one acknowledgement; it sets the
  coding step limit and which programs may keep going when their cost is unknown. A **rerun asks again**.
- A step's verdict is read only from the CLI's own complete, validated final answer.
- A coding step blocked by changed settings or the step limit keeps its place: **Use the new settings** or **Raise the
  limit** resumes the same try (never a duplicate). **Try again** for a coding step that kept being held back is its
  own small allowance (3), separate from retries. A step whose inputs were withdrawn waits for you instead of hanging.
- The live workflow view shows the CLI badge on coding steps and the new decision cards.
- Workflows without coding agents are unchanged.

### Fixed
- **Coding workers never run with `full` access through "Use the new settings"** (orchestrations too, since 1.2.0): a
  remap to a `full` agent is refused, and a stored `full` policy can't start.
- A restored backup keeps the count of coding Try agains; preflight reserves storage for the concurrency you chose.
- The workflow run dialog says "1 step" (not "1 steps").

## [1.2.1] — 2026-10-14

### Fixed
- An orchestration's coding step no longer overwrites Chat's saved CLI session for that room and agent, so a later Chat
  message there can't resume the step's session (found by the 7.7c design review; 7.7b promised it).

## [1.2.0] — 2026-10-14

Stage 2 of coding agents in orchestration (PLAN 7.7b): an orchestration's lead can give **worker steps to Claude Code
and Codex agents**. Designed over four adversarial reviews, built in three sequential parts, then a Codex code review and
two verification rounds; every fix has a regression test that failed before it.

### Added — coding workers in orchestrations
- Claude Code and Codex agents (read-only or workspace-write) can take worker steps; the lead stays a Hermes agent.
  Antigravity, `full` access and hosts without supervised units aren't workers yet; workflows still refuse coding agents
  (stage 3).
- **The settings you approved are the settings that run.** Starting an orchestration takes a snapshot of each coding
  worker (CLI program, version, permission, workspace, environment fingerprint and the CLI's own config files, by file
  identity only: Score never reads them). Right before a step's CLI starts, Score checks all of it again; anything
  changed holds the step as "Settings changed", with **Use the new settings** to approve the new ones.
- Workers run with the CLI's own extras switched off where the CLI allows it (Codex `--ignore-user-config`,
  `--ignore-rules`; Claude Code `--strict-mcp-config`).
- The start dialog explains in plain words what each worker can read and asks for one acknowledgement.
- A step only starts if the orchestration still allows it at that moment (Stop, pause, deadline, budget, limit); a step
  held back provably never ran and costs nothing. Each retry is a separate try with a fresh CLI session.
- Results are the CLI's own validated final answer, complete up to 32 KB, and only with proof the run ended.
- **Coding step limit** (default 10), counted from the launch journal so restores can't lose it; unknown cost is tracked
  per CLI and can be accepted per CLI.
- Coding steps show a **Claude Code** or **Codex** badge in Flow and the log.

### Changed
- Owed Stops are delivered in the background; shutdown waits up to 5 s for them, the rest stay owed.
- Claude Code 2.1.296 is a tested version.

### Fixed
- Live mode: a coding agent created a moment ago now shows up straight away in rooms and orchestration screens (the
  agent list's cache only knew Hermes profiles and hid coding agents until its next refresh). Found by the live check.
- A refused readiness check in the new-orchestration dialog now blocks Start.

## [1.1.0] — 2026-10-13

Stage 1 of coding agents in orchestration (PLAN 7.7a): every coding turn now runs as its own supervised systemd user
service. Reviewed in seven Codex code reviews and two verification passes; every fix has a regression test that failed
before it.

### Added — coding runs as supervised services
- On hosts where systemd user services work, each Claude Code, Codex or Antigravity turn runs as a transient
  `score-<id>-c-<launch>.service` with a small supervisor. The supervisor talks to Score over a private socket with a
  single-use signed token, starts the CLI only after Score says go, and ends it if Score disappears (watchdog), so a
  crash or restart of Score never leaves a CLI running unseen.
- A turn counts as completed only with proof: the CLI's own success record (validated per CLI), every output line
  received and saved, and the supervisor's final receipt. Anything a CLI sends that Score can't vouch for (an unknown or
  contradictory record, a failure followed by a "success", output lost or cut off) makes the turn fail clearly instead.
- Once a host has run units, coding pauses with a clear note if they stop working, rather than silently falling back.
  Hosts where units never worked keep the 1.0.3 engine.
- A launch journal outside the Score folder records every launch, so a turn is never sent twice, also across crashes,
  restarts and database restores.
- Team › agent shows which engine runs that agent's coding turns.

### Added — installation identity and the freeze
- Each Score folder has an installation identity. A moved folder is confirmed with
  `scripts/score installation confirm-move`, a copy with `confirm-copy`.
- Rare states (a copied folder, a lost or cut-back journal, a database restored over a newer journal) **freeze** all
  agent work: nothing is dispatched, no chat reply or approval goes out, no inherited run is stopped or signalled. Score
  says why, and `scripts/score installation reset-history` (Score stopped; asks first) retires everything unfinished and
  starts a fresh history. Coding runs this Score started itself can still be stopped while frozen.

### Fixed
- Now › Score › Room renders messages as Markdown, like Chat (tables, lists, code).
- A Claude Code `commands_changed` notice (sent by current versions on every turn) is understood.

### Known limitations
- While frozen, Score's own deadline Stop reaches only runs it started in this session; the supervisor's watchdog still
  contains the rest.
- Rolling back both the database and the external journal together to the same older point can't be detected.
- A failed final-receipt sync combined with systemd collecting the unit under the same manager can still be read as a
  clean end.

## [1.0.3] — 2026-10-12

Fixes from a third external audit of 1.0.2 (6 findings; `docs/reviews/2026-10-12-external-audit-3.md`) and from the
adversarial design reviews of 7.7 (coding agents as orchestration workers), several of which found bugs in today's
coding-agent support. Every fix has a regression test that failed before it.

### Fixed — Knowledge
- Moves use one atomic kernel call (`renameat2` with `RENAME_NOREPLACE`): a move can no longer delete a file another
  program put at the destination or lose the original; filesystems that can't do it refuse instead of risking it.
- An interrupted move keeps its plan through errors that can be retried, shows "move pending" on the Knowledge page, and
  is finished only with proof that the destination is the moved file.

### Fixed — coding agents (Claude Code, Codex, Antigravity)
- A run ends as completed only with proof that every process it started is gone; otherwise the reply says tools may
  still be running and that agent waits, with a **Release** action when Score can't tell whose processes they are.
- Stop says what really happened; a failed session resume can't run the CLI twice; a finished run's result is kept and
  retried until saved, also across a restart.
- Signals reach only Score's own processes: kernel-checked group absence, recorded identities, and pidfds (never a
  process number that may have been reused); the CLI dies with Score and starts only after it is recorded; only a
  verified native executable runs.

### Fixed — orchestration journal and locks
- Journal records are written whole with every required sync (file, folder and new parent folders), or the action they
  would permit doesn't happen.
- The journal and the security password use kernel-held locks (never stolen after a crash); the journal can't live
  inside Score's home, and where it lives is recorded outside both, so a restore can't make Score forget work it did.

### Fixed — live data
- A page reopened after it missed updates refreshes before trusting its data; a failed refresh shows an error instead of
  stale data as current.

### Changed
- Coding agents and Knowledge moves now need `python3` (present wherever Hermes runs) for these kernel calls.

## [1.0.2] — 2026-10-11

Fixes from a second external audit of 1.0.1 (27 findings; `docs/reviews/2026-10-11-external-audit-2.md`), each with a
regression test that failed before it, plus the owner's requests since 1.0.1.

### Added
- **New room** works: pick a name, a lead and other agents (it was a placeholder).
- One writing standard for every word in Score (`docs/WRITING.md`): plain, consistent wording across the app, server
  messages and the tools agents read; British spelling; "step", "room", "try", "Knowledge", "access key" throughout.

### Changed
- Agent replies written with "•" bullets show as real, nested lists.
- Adding a coding agent shows a short note about what that CLI can read; Antigravity asks for the read acknowledgement
  only at full access (its sandbox keeps it in its workspace below that).
- Orchestrations and workflows refuse coding agents with a clear message for now (their steps couldn't reach them);
  coding agents as orchestration workers are planned next.

### Fixed — coding agents
- A child process is supervised before anything is recorded, and is stopped if recording fails.
- Stop and the time limit reach tools a CLI left running after it exited; a run ends only when all of them have.
- The model you chose for a turn is the one the CLI runs; Stop before launch means it never starts; a result that
  couldn't be saved is retried instead of left "running".

### Fixed — Knowledge
- Moves, uploads and ZIP imports never replace or delete a file another program wrote meanwhile; a file saved mid-move
  stays where it was; filesystems without hard links are refused instead of risking it.
- Linked Git worktrees work; an interrupted move always finishes on restart, durably recorded first; the move tells you
  which notes still link to the old name.
- ZIP notes get the same checks as saved notes; `.markdown` files become `.md`; an unreadable file is never shown as
  deleted; removed documents are announced; a rebuild keeps Git-tracked documents versioned.
- Links inside code in lists and quotes are left alone, and finding code is linear (large notes no longer stall Score).

### Fixed — everything else
- Workflow step and input names like `constructor` work everywhere.
- The context meter no longer shows "Compacting" forever after a compaction from another browser; page data requests are
  really cancelled when replaced or no longer needed.
- The media check covers the whole store over time; the browser and `scripts/score password` share one lock; a reloaded
  bridge plugin sends what its previous instance had queued; shutdown waits for task-hold recovery.

## [1.0.1] — 2026-10-11

Fixes from an external audit of 1.0.0 (34 findings; report in `docs/reviews/2026-10-11-external-audit.md`). Every fix has
a regression test that failed before it.

### Fixed — data safety
- Media: storage cleanup can no longer delete the file behind a just-uploaded attachment that shares its bytes with an
  evicted one; reads verify the content hash and a sweep re-checks stored files.
- Knowledge: creating or moving a note never replaces a file that appeared meanwhile; link updates during a move apply only
  to the version they were planned from (outside edits are kept); an interrupted move finishes after a restart.
- Workspace: moving a file never deletes a newer version that replaced the original mid-move.

### Fixed — security
- Security password: concurrent changes and host resets are detected (compare-and-swap, re-check after hashing); a
  damaged or unreadable password store fails closed instead of looking unset; failed writes no longer block retries.
- Passkeys are created as discoverable credentials so sign-in can always find them.
- Local mode checks the Host header on every request; workspace path checks treat `.git` in any letter case as protected
  and accept names that merely start with `..`.

### Fixed — reliability
- Live data in the browser: resets while a page is closed, failed first loads, slow or stuck snapshots and long-kept
  handles now recover correctly with bounded buffering and request timeouts.
- Knowledge index: same-size, same-time outside edits are picked up; unreadable folders no longer look like deletions;
  note responses are built from one version; reads are bounded; links inside code examples are left alone.
- Orchestration caches are only updated after a successful save; MCP concurrency slots are held until tools finish;
  shutdown waits for background work before closing the database.
- Bridge outbox: recovery tells a reused process id apart from the original producer, unchanged files are no longer
  rewritten on every append, and directory changes are synced to disk.
- Uploads: text files starting with "PK" are accepted; Office files with unusual ZIP comments are detected; long Unicode
  download names no longer cause an error; files with a NUL byte after the first 8 KB are treated consistently.

## [1.0.0] — 2026-10-11

The first release: a local-first web app for running a team of [Hermes Agent](https://github.com/NousResearch/hermes-agent)
profiles. Tested with Hermes v0.21.x on Linux.

### Now: see the whole team at once
- **Score**, a live timeline with one lane per agent: work in progress, the lead's plan, hand-offs drawn between agents, and
  what is waiting on you.
- **Flow**, the graph of one run (your message and everything it caused), with an inspector, live log and stats.
- **Routines** (Hermes cron jobs): create, pause, run now.
- "Needs you" cards for approvals, gates and questions; **Pause everyone** stops all agents at once.

### Orchestrations and workflows
- **Orchestrations**: give a lead agent a goal; it plans and hands steps to the agents you allow, through Score's own
  orchestrator tools. Approve every step or only what the lead asks, set a budget and deadline, Pause/Stop at any time.
- **Workflows**: draw a pipeline in Flow (agent steps, approval gates, branches on verdict/outcome/output, joins, ends),
  placing nodes freely (drag, snap to grid, arrow keys, or "Arrange automatically"), with live validation, versions and
  scrubbed export; run it with inputs and approvals, and watch it in the layout you drew.
- Both show a **live diagram** with moving dots, a plain-language log and replay at 1×/4×/16×.
- Safety built in: a restore journal kept outside Score's folder, one admission authority, frozen agent mapping with a
  remap decision, honest "not confirmed ended" states, spend shown as provisional unless Hermes proves it.

### Chat
- Rooms and direct conversations; `@mention` hand-offs, `/assign`, `/routine` and other slash commands, Plan first.
- Markdown replies with code blocks, tool cards and thinking; inline approvals; files in play; Stop a reply.
- Message actions: edit, delete, copy, retry; **rewind** (editing or deleting hides the agent's memory of that turn too);
  ChatGPT-style **‹ n / count ›** versions with read-only older branches; "Show deleted messages".
- Room tools: rename, archive, pin, projects, `#tags`, search, export, read-only share links, **delete room**.
- **Context meter** per agent (a ring beside Send) with what is using the context, and **Compact** (Hermes's own
  compressor, through Score's bridge).
- Attach images and documents (PDF, DOCX, XLSX, CSV, HTML, text); room summaries for long rooms; pop-out window per agent.

### Tasks, Team and coding agents
- **Tasks**: a Kanban board (Planned, Working, In review, Needs you, Done) over Hermes's Kanban, with a drawer for steps,
  activity and approvals; Kanban attempts shown as runs.
- **Team**: every agent's personality (SOUL/AGENTS), model and fallbacks, skills, memory, tools and MCP, plugins, workspace,
  routines, channels, permissions and history; create, clone, import, export and delete agents.
- **Coding agents**: Claude Code, Codex CLI and Antigravity (`agy`) work in rooms next to your Hermes agents, using your
  own login and quota, with read-only / workspace-write / full-access levels, version checks, Stop and Watch.

### Watch, Knowledge, Reports, Settings
- **Watch**: replay what an agent did (terminal, files changed, pages visited) on a scrubbable timeline.
- **Knowledge**: a shared Markdown vault (git-versioned) with an Obsidian-style live editor, toolbar, editable tables and
  images stored inside notes; upload PDFs, Word files and zips (searchable by you and your agents); export notes,
  folders or the whole vault as a zip. Agents read and write notes through knowledge tools and MCP.
- **Reports**: tasks finished per day, where each agent's time goes, approvals, spend, CSV export.
- **Settings**: models and keys (including browser sign-in), connections and messaging, rules and approvals, every Hermes
  setting, look, notifications, Knowledge, backup, logs, remote access.

### Access and platform
- Pairing instead of accounts; remote mode over **HTTPS only** (Score's own certificate authority or Tailscale);
  passkeys and a security password; a **web terminal** behind a second factor.
- Installable on phones (PWA) with notifications; a responsive layout with a menu drawer on phones and tablets.
- An MCP server for agents (read-only by default, per-agent tokens).
- Calm motion for state changes (with anime.js), fully off when your system asks for reduced motion.

### Under the hood
- Contract-first API with zod validation at every edge; Score's own SQLite database with forward-only migrations.
- Hermes is reached only through its CLI, its gateway API and Score's bridge plugin; Score never reads Hermes credential
  files and never writes Hermes databases.
- The Hermes bridge plugin keeps its own protocol version (0.1.0), which Score checks for compatibility; it is not the
  app version.
- Licensed under PolyForm Noncommercial 1.0.0; commercial licences on request ([COMMERCIAL.md](COMMERCIAL.md)).

[1.0.3]: https://github.com/kohz87/score/releases/tag/v1.0.3
[1.0.2]: https://github.com/kohz87/score/releases/tag/v1.0.2
[1.0.1]: https://github.com/kohz87/score/releases/tag/v1.0.1
[1.0.0]: https://github.com/kohz87/score/releases/tag/v1.0.0
