# Score user guide

This guide follows the way you move through Score: getting around, the team room, more than one team, private
one-to-ones, runs and recipes, an agent's page and screen, the Library, Boards, Settings and coding agents. It describes what you
see and do; it is not a reference. To install and start Score, see the [README](../README.md) and
[docs/SETUP.md](SETUP.md). The examples use the demo team (`lead`, `builder`, `reviewer`, `designer`); your own agents
show up under their own names.

## Getting around

![The team room with its top bar, the dock of agents, the job tabs and the side panel](screenshots/team-room.png)

**The top bar.** **Room**, **Team** and **Recipes** are the three places. The Score word on the left always takes you
back to the team room. In the middle is the **dock**: one ring per agent. Each agent is shown by colour **and** shape,
never colour alone, and the glyph's eyes show what it is doing (looking around when idle, flat eyes while thinking,
shocked when it needs you, sleepy when paused). A ring fills as the agent's work progresses, and a ring that says "needs
you" means a decision of yours is open for that agent. Click an agent to talk to it privately (see
[One-to-ones](#one-to-ones)). On the right are **Search**, the **Settings** gear and, when the server's terminal is on, a
**Terminal** button.

**Home.** Open **Home** in the rail and choose your main agent: one agent that Score runs itself. From then on Score opens there,
in your one ongoing chat with it. Ask for anything: it does it, or gives the work to another agent or a room. A card under its
answer shows how that work stands, and the result comes back into the chat. Once that chat holds words
from the web, mail or other people, a line above it says since when, and work it gives out asks you first: a card shows the whole
text with **Start**, here, in the bell and on the board. With a time still to come it offers that time and **Start now**. **Start several** lists them
with their whole text and a tick each. When files in a folder brought such words, the card names the folder: **Look at the files** shows what is known
of each, and **This folder is fine** says that they count as yours from now on. It starts nothing. **Settings › Workspaces** lists all such folders;
one whose files are gone is clean by itself. The card shows all that the agent will be told: the task's text, and what earlier tasks and comments left for it, each with whose it is ("From T-5 · builder").
**May hold words from outside** stands above a text that may. **Show all** opens a long one, and **Score's own instructions** what Score itself tells every agent. All that one answer gave out is one card, with a tick for each task. To reach another agent
yourself, pick it under **To**, or begin with its name: `@builder …`. Its answer shows on Home and stands in your own chat with
it. The ⋯ menu changes the main agent, or has none.

**Keep a chat clean** and its work starts without asking. Words from the web, mail or other people stay in the chat they came into, so:

- Begin a **New chat** (in the line above the chat, beside **Start** on a card elsewhere, or in the ⋯ menu) when you go on to something else. In it work starts by itself again.
  What waits in the old chat goes on waiting.
- Let another agent read the web or mail, in a chat of its own, and keep the chat that hands out work free of it. A result that comes back brings the mark along.
- Write down yourself what you need from a page or a mail instead of having the chat read it: your own words never count as from outside.
- For agents you trust with it, tick them under **After reading mail or the web** in **Settings › Rules**.

**What it may do** on Home opens **Settings › Rules**. For each kind of action choose **Do it**, **Ask me** or **Never**: reading, drafts,
giving work out, meetings, sending, publishing, deleting, buying. A rule can only make it stricter: what is refused or asks you without it
still does. **Do it** for anything that reaches others or can't be undone takes your security password. Money and passwords stay with you.
In a sandbox its tests, builds and installs run without a question. Once the chat holds words from the web, mail or other people they ask,
and **for this job** then covers that program. When Score can't tell what an action does, it asks each time.

Under **After reading mail or the web** you can tick agents whose work starts anyway. That takes your password, because an order hidden in a
mail could then set them to work. Agents with full access, or that may send, buy, publish or delete without asking, can't be ticked, and
a tick ends when that agent is allowed to do more.

**Look around by itself**, on the same page, lets your main agent read by itself every 1, 3 or 6 hours and suggest what you may want to do. It is
off until you turn it on, and says first what it will read, how often, and what it may cost a day. It only reads: your tasks and rooms, and if you
choose them your notes, its files, and connectors whose reading tools may run without asking: Gmail, Google Calendar, and any other whose own server
marks the tool as read-only. It never opens or searches the web. At the daily limit it stops until tomorrow; the page shows
what it used. It needs a model whose price Score knows (Settings, Models). Suggestions stand on Home, at most five, for three days. The button
says what happens: **Give to builder**, **Make this task**, **Write this note**, **Send to** a chat. **Read it** shows the text it would use; when words
from the web, mail or other people are in it, you see the text first. **Not now** keeps it away until its source changes.
When the source changes, the suggestion goes by itself. On a phone the other two buttons are behind **…**.

**Morning brief** puts one message on Home each day, at the time you set before 12:00: what needs you, what went wrong, what is due today with your
meetings when a calendar is connected, and what is done. Each part shows three rows, **12 more** opens the rest. If the computer was asleep it comes later, until 12:00. It needs no model. It greets you by
the time you read it, and **Open** on a task opens that task. **Fold** makes it one line. With Telegram linked, **Send the brief to Telegram too** sends it there as text; you answer in Score.

**Search** (`⌘K` or `Ctrl+K`) finds jobs, routines, one-to-one chats, Library notes and messages, and runs commands such as
Start a job, Add an agent, Pause everyone, Edit recipes, switching between dark and light, and Reset look on this device.
Type `@` to talk to someone and `/` for a command.

![Search and commands: results for "release" grouped into jobs, one-to-one chats, library notes and messages](screenshots/search.png)

**The side panel** is the right half of the room. Its menu at the top switches between:

- **Work**: **Results** (what the team is making: previews, drafts, what changed, the screens agents have open) and
  **Workbench** (the files a job changed, line by line, with review notes; read-only);
- **Library**: your notes and files;
- **Runs**: recipe runs and lead-decides runs;
- **Thread**: a job's back-and-forth, where you can step in;
- **One to one**: a private chat with an agent.

**On a phone** the room is one column. A bottom bar has **Room**, **Team**, **Search** and **Settings** (Room shows how
many things need you), and **Recipes** sits in the top bar. The side panel opens from **Open side panel** as a sheet, and
dialogs open as sheets too.

![The team room on a phone: the needs-you card first, then the jobs, with the bottom navigation](screenshots/team-room-phone.png)

**Pairing.** Looking is free; changing anything needs a paired browser (README, "Pairing"). If a button says "Pair this
browser first", that is why.

**What Score never does.** It never reads Hermes credential files, never asks you for a Hermes agent's API key (it shows the command
to run in your own terminal), never writes Hermes databases, and edits only an agent's `SOUL.md` and `AGENTS.md`, with
a preview and a conflict check.

## The team room

The room is where the team works. **Team room ▾** at the top left names the room you are in (more on that under
[More teams](#more-teams)). Each **job** is a tab with its own conversation; **All** shows everything. Under the tabs,
filters narrow the jobs to **Needs you**, **Working**, **Done** or **Closed jobs**. A job with something unread carries a
count. A finished job folds to one row (Show / Hide) unless it still needs you, is pinned, or has a result waiting to be
sent back.

You write to the team in the box at the bottom. **To:** says who gets the message; with nobody chosen it goes to the
team lead. `@name` hands it to an agent. The **+** menu attaches files (upload or from a workspace), dictates by voice
and lists commands. A PDF, Word or Excel file is saved where the agent works, under `attachments` and the day. In a folder with
Git it is left out of Git, so it is in no commit and Code doesn't list it as a change. The folder of a day that was there before Git was, or
before this version of Score, isn't left out: look at it before you commit. For Claude Code and Codex a picture is saved the same way and they open it; a message may be
a picture alone. If an agent didn't get one, its reply says which and why. Long messages grow the box, then scroll. **Settings › Look** chooses whether Enter or Ctrl+Enter
sends.

Press a picture you attached to see it large, before you send it and after. In the large view a press on the picture, or “Full size”, shows it in its real size to scroll through; “Fit” shows it whole again.

An agent can show pictures in its reply: ask it to. They have to lie in the folder it works in, as PNG, JPEG, WebP or GIF; press one to see it large. Where
one can't be shown, its words stand there with the reason.

**Charts, diagrams and pages are drawn in the reply.** Ask for a pie chart, a plan as a diagram or a small page, and you see it as soon as the reply is done, here and in the
phone app. **Code** shows what the agent wrote, in the same place, and **Drawing** brings it back. **Open larger** shows it over the page, where a drawing can be enlarged and moved and Escape closes it, and **Save to Files** keeps it. Above each stands whose it is, such as “Page by Ada”: what comes after that is the agent’s own title. A chart or page the agent saved
in its folder is shown too when it names the file. None of these can load anything from the internet, or reach Score or your files. A diagram with a mistake in it shows its
code instead, and so does a page that needs scripts from other files; **Drawing** shows that one all the same. A page that hangs, takes the keyboard or moves the chat is stopped. A few lines of HTML, and pages in your own messages, wait for **Preview**.

### Start a job

![The Start a job dialog: what to do, recipe, agents allowed, when, ask-me-before and limits, and the checks before it starts](screenshots/start-job.png)

**Job** (or Search › Start a job) opens **Start a job**:

- **What should the team do?** Say it in plain words.
- **Recipe.** **lead decides** means the lead plans the steps and hands them out. A saved recipe runs its own steps and
  may ask for inputs. **Edit recipes** opens the Recipes page. **Agents allowed** lists who may take a step.
- **When.** **Now, once**, **On a schedule**, or **When another app calls** (that makes a trigger and shows its address
  and a signing secret once).
- **Ask me before.** **The plan starts**, **Every hand-off** or **Only risky actions**.
- **Limits.** **Turns per back-and-forth**, a **Spend cap** (with a cap, a step whose cost Hermes doesn't report pauses
  the run) and an optional **Deadline**. **More options** adds steps at the same time, an estimate per step, a limit on
  coding steps and a quota floor. **Save as a recipe** keeps what you set up.
- **Before it starts** lists the checks Score ran; each says Passed, Checking or Blocks starting. You tick that Score
  controls the work it starts and can stop it, but agents may still use other tools and start background work Score can't
  see. If coding agents are involved you also accept what they can read.

**Start the job** opens the job as a new tab.

### How agents hand work to each other

An agent's reply that `@mentions` another agent hands the work over, and the two go back and forth. Score calls that an
**exchange**. There is no turn limit: they go on until the work is done or you press **Stop job**. You can set a limit when
you start a job, or later under **Info › This job** (**Set a limit**, **Take it off**), and a spend cap is a good idea for
long work. With a limit an exchange shows "8 of 8 turns"; each exchange appears as a small capsule in the room.
Exchanges stop by themselves when the agents agree. When one can't go on without you, it pauses and a card asks you.

### Needs-you cards

![The needs-you cards: an exchange that used its turns and two approval requests](screenshots/needs-you.png)

Anything that needs your decision shows as a card in its chat. The **bell** at the top of the rail (on a phone in the bottom
bar) collects all of them: its number says how many things wait, and there is no number when nothing does. Press it and a
panel opens over the page you are on, with the same cards grouped by chat, newest first. Answer right there; an answered card
goes at once. **Open chat** leads to where it was asked. Escape, a press beside the panel or the bell again closes it, and what
you had typed in a card is still there when you open it again. No theme can hide, cover or relabel the bell, the panel or the
cards. The kinds:

- **An approval** (an agent wants to run a risky command or install something): **Allow**, **Don't allow**, or **More**
  for **Approve for this session** and **Always allow for <agent>**. If the answer can't be delivered, the card says so
  and offers **Retry**.
- **An exchange that paused.** The title says why, and the buttons follow from it:
  - *The exchange used its turns without agreeing* (only with a turn limit you set): **Give 4 more turns**, **Let lead decide**, **Step in** (you write the
    next step) or **Stop**.
  - *This job used its turn limit* (only with one you set): it holds more work than its limit allows.
  - *This job reached its spend cap*: **Allow more spend**, **Step in** or **Stop**.
  - *A run's cost is unknown*: **Continue** once the cost settles, **Step in** or **Stop**.
  - *A turn failed* or *An agent could not be reached*: **Try again**, **Reassign** to another agent, or **Stop**.
  - *The agent that asked has gone*: **Try again**, **Answer to lead** or **Stop**.
  - *The review ended without a verdict*: **Ask again**, **Send back** with a note for the author, or **Close**.
  - *The author stalled*: **Ask again** or **Close**.
  - *The question it waited on was stopped*: **Continue** without the answer, or **Stop**.

  If other turns were dropped while the exchange waited, the card names those agents so you can ask them again.
- **A run's gate or limit.** A step waiting for your approval, a question from the lead, a budget or deadline reached, a
  paused run, an agent that was replaced or whose settings changed, a coding step limit, a low coding-agent quota, or a
  step that needs another try. These also show in the [Runs](#runs) panel.
- **Report back.** A job that a trigger started can send its result back to the app. The card says "Send the result back
  to …?" and waits for **Send** (with **Try again** if sending failed). A job started this way says "Started by" the app.
- **Runs stopped.** If Score's database and its separate record of what it started disagree, starting work is blocked
  until you review the runs (Settings › System). Every page of the shell says so.

### Questions from agents

![An agent's question: "Which branch should I use?" with two options](screenshots/question.png)

An agent can stop to ask you something. The question shows under the bell, in the room, in your one-to-one with that
agent and on the dock. Answer in writing, pick an option, or pick several. Answered or ended questions leave a short
line in the conversation.

### Messages

Hover a message for its actions: **Edit** (your own messages; the agents rewind to before it and the correction is
posted), **Copy**, **Save to Library**, **Retry**, **Pin** and **Delete**. Edited messages keep their versions
(‹ 2 / 3 ›). **Retry** and **Try another** appear only on a reply to your own message.

![Try another reply: the designer's reply with a 2 / 2 pager and its action row](screenshots/try-another.png)

**Try another** asks the agent for a different answer to the same message. The versions stay together as one message with
a pager (on a phone, swipe sideways); your pick is remembered on this device, and the agent remembers its earlier
answers. A failed reply shows **Retry**, and its retry joins the same versions. A deleted message can be undone for a few
seconds, and **Show deleted messages** (under the job filters, or in a chat's ⋯ menu) brings back what was deleted.

**Naming somebody who isn't here.** Only an agent that is in the room answers there. When your message names another one, a
quiet line under it says "reviewer isn't in this room" with **Add reviewer**: one press adds the agent and passes the message
on to it. After **plan first** only the agent you asked to plan does so; another one you add joins and starts from the plan. In a
chat with one agent nobody can be added: write to the other one in its own chat. When an agent names one from outside, nobody
is started and that agent is told so.

**Effort** (how long an agent thinks) can be chosen where its model has levels of it. A model without them shows no choice.
A level you set for another model is kept for that one and isn't sent; where this model has other levels, the page says so.
**Context** says how full an agent's memory of the chat is. For a model whose length nobody has told Score it says "not
known"; you can type it yourself, see **Model providers** in [Settings](#settings).

**Context of a Claude Code agent.** Above the message box "Context 62%" says how full its chat is; 100% is the size up to which
Claude Code lets a chat grow. When it is nearly full it sums up the older part by itself and goes on with that; your chat stays as it
is. That is at about 92% where a chat may have 400,000 tokens, and earlier with a smaller model: the window that opens from it says where.
Press it for **Compact now**, or send `/compress` with what the summary must keep; while it sums up, the same button is **Stop**, which
ends only that. A line in the chat shows where it was shortened,
and **What it kept** opens the summary. Before the first reply it says "Context not known". Codex doesn't tell how full a chat is.

### Room tools

The **⋯** menu next to the room name depends on the room:

- **The first team room** (always on, can't be deleted): **Team lead…** (which agent gets unaddressed messages and plans
  lead-decides jobs), **Share a read-only link** and **Export as JSON**.
- **A team you made**: **Rename…**, **Pin** or **Unpin** (pinned rooms list first), **Archive** or **Unarchive** (archived
  rooms hide behind "Show archived"; an open archived room shows a badge with Unarchive), **Team lead…**, **Members…**,
  **Share a read-only link**, **Export as JSON** and a delete.
- **Older rooms**: the same, with **Project…** (choose, create with a colour, or clear; the room list groups by project)
  in place of the two team items.
- **A job's own menu** (on its tab): **Rename…**, **Close** or **Reopen**, **Share a read-only link**, **Export the whole
  room as Markdown** and **Delete job** (undo for about 10 seconds; results saved to the Library stay).

A shared link shows a read-only copy and can be revoked in Settings › System under Shares. Editing a message in a room
with a live share link asks first, because the link still shows the old text.

## More teams

Everyone starts in one team room that holds all agents. You can make others.

![The Team room ▾ menu with a second team, the older room and the agents' own chats outside Score](screenshots/team-switcher.png)

- **New team…** (Team room ▾ › New team…) asks for a name, the members (an agent can be in several teams) and a lead from
  among them.

  ![The New team dialog](screenshots/new-team.png)

- A team works like the team room: jobs, hand-offs, needs-you cards, recipes and lead-decides runs started there.
- **Members…** and **Team lead…** (from its ⋯ menu) change who is in it and who leads; the lead stays a member until you
  change the lead. A room with a question still waiting for your answer counts as busy and can't be deleted.
- **Switch teams** from the Team room ▾ menu, which also lists older rooms and imported chats.
- **Choosing a team.** Once you have more than one, anything that starts work asks which team: a trigger's **Starts jobs
  in**, **Share to a team** from a one-to-one, **Add someone**, and Elsewhere's **Bring into a job**. A trigger whose
  team was archived or deleted starts its jobs in the first team room. With a single team none of this shows.

  ![A trigger's setup: its name, the app it comes from and the team it starts jobs in](screenshots/trigger.png)

- **Elsewhere** (at the bottom of the menu) lists the agents' own chats outside Score, for example in Discord or the CLI.
  Open one and choose **Preview this chat** to read it (nothing is added to Score and Hermes isn't changed). **Bring into a
  job** then starts a job in the team you choose with those messages attached, and adds an "Imported from …" room. Score
  can't reply in the original chat.

## One-to-ones

![A one-to-one with lead: tool cards, the answer, and buttons to share it with the team room](screenshots/one-to-one.png)

Click an agent in the dock (or **Message** on its page, or type `@` in Search) to open a private chat in the side panel.
Only you and that agent see it, and the panel says so. A ring beside the box shows how much of the agent's context is
used; `/compress` compacts it and `/usage` shows tokens and cost.

- **Earlier chats** lists your earlier chats with that agent (search them; **New chat with …** starts another). The chat's
  ⋯ menu has **Show deleted messages**, **Clear chat** (the main chat) and **Delete chat** (undo for about 10 seconds).
  Both are Score-side only: the agent's Hermes session may still remember.
- **Share to the team room** puts an agent's answer into a job as a frozen copy. With several teams it is **Share to a
  team**: pick the team, then its job. **Bring into a new chat** continues the conversation elsewhere.
- **Add someone** brings in a second agent. A one-to-one has no room for a third, so Score starts a new job in the team
  you pick with this chat referenced, not copied; everyone there sees a frozen summary, and the dialog shows what leaves
  the chat before you confirm. This chat stays as it is.
- The message actions from the room (Edit, Copy, Save to Library, Try another, Pin, Delete) work here too.

## Tasks

**Tasks** shows every job the team has in four columns. Pick a card up anywhere on it and drop it on another column; on a touch
screen hold it for a moment first. While you hold it, each column says what happens there or why it doesn't take the card. Escape
puts it back. The card's own menu and **Move it** in its details offer the same moves.

**Who does it** can be any agent, also one on Claude Code or Codex; one that can't take work now says why. Those two use your own plan, so
they only work on what you began: a task that a schedule, an app or an agent by itself made for them waits for your **Start**.

**How a task ends.** Done as asked, it goes to **Done** by itself. **New result** stands on it until you open it, and the result comes first
in its details, with files and links. You don't have to press anything. It comes to **Needs you** only when it needs you, and says for what:

- *A question:* pick an answer or write one. When another agent gave the task, that agent is asked first if it can know.
- *Partly done, couldn't do it, broke off, can't go on:* **Try again**, **Give to another agent** or **Leave it**.
- *Unclear end:* its agent never said whether it is done. Score doesn't guess: **Looks good** or **Ask for a change**.
- *Waits for you:* another agent made the task and Score wants your **Start** first; the card says why and shows all that the agent will be told.

A task that gave work out stands in Doing until that work is over, also while that work needs you; its card says which task it waits for. When you
archive or stop that work, it is told so. A result goes back to whoever gave the work: into the same room, once. In a closed job it goes on in the room's
own thread; when the agent has left the room, the room gets a line with the result and nobody a turn. One message gives out at most 10 tasks; the agent is told when that is reached, and results always come back.

**Ask for a change** on a done task lets its agent go on where it stopped. A comment alone starts nothing. **I want to check the result**, in New
task and under **Edit**, makes a done task wait in Needs you for **Looks good**; the default is in **Settings › Rules**. Finished tasks from
before this change stay until you decide; **Close finished ones** closes all that are listed.

An open task has an address of its own, so Back closes it, a reload keeps it open, and you can keep its link. If the task was
archived or deleted since, the page says so and shows the board.

| Column | What dropping a card there does |
|---|---|
| **To do** | A done, finished or blocked task goes back and waits. Nothing starts until you start it. |
| **Doing** | Starts it, or lets a blocked one go on. It stands there once its agent begins. A finished task asks what should change; a done one is reopened and started. |
| **Needs you** | Blocks a task that hasn't begun, until you say go on. |
| **Done** | Marks it done, whether or not anybody worked on it. |

- A task that is being worked on asks first: **Stop and move** ends the work, waits until it has really ended and then moves the
  card. If you close the page before that, the task stands in To do. If the work finished first, nothing is moved.
- A task that waits for your answer isn't moved. Open it and decide.
- Reopening keeps the task's history. Tasks that wait for it and haven't begun wait again; those that have begun or ended stay
  as they are.
- Tasks that Hermes keeps take only what Hermes' own board allows: a done one stays done.

### When a task starts

**New task** asks **When does it start?** You can change the answer in the task's details until it begins.

| Choice | What happens |
|---|---|
| **Now** | Its agent begins as soon as it is free. |
| **At a time** | A day and a time in your own time zone, or a short cut such as **Tomorrow 9:00**. |
| **After other tasks** | It begins when all of them are done. Up to 20; find them by number or name. |
| **I start it myself** | It waits in To do until you start it. |

- A time and other tasks go together: "After T-12, not before Monday 9:00". The card says it beside a small clock, and the next one
  due stands first.
- Tick **Also when one went wrong or still waits for your look** if it should begin whatever came out, also before you looked.
- Score starts it, not your browser: you can close the page. If something kept it at that time (Score was off, a pause, no
  place free, a spending cap), it still begins within 12 hours. After that it stands in Needs you and asks "Start now?".
- **Start now**, **Change time…** and **Take the time off** are in the card's menu and in the details. Dropping the card on Doing
  starts it now, without the time or the tasks it waited for.
- If a task it waits for is blocked, waits for your look or was never started, the card says which one. If that one is archived, the
  waiting task goes to Needs you.
- Nobody may be watching when it begins. What it asks waits in Needs you. An agent that works only while you ask it to can't get a
  time until you allow **May work on schedules** on its page, under Access. The same goes for a task that waits for one that begins
  without you. After work that something outside Score began, such an agent goes on only when you start it yourself.
- **Repeat it…** takes the words, the agent and the chat to Workflows › Scheduled, for work that comes again.
- If somebody changed the task in another window meanwhile, nothing is written over: you see both and save again.

## Runs and recipes

### Runs

![A run: its steps as a graph, with an approval gate that waits, and its log](screenshots/run.png)

A running job shows under **Runs** in the side panel. The list filters by **Needs you**, **Running** and **Done**. A run
opens as its **Steps**, with what each agent did, its status and reply, and the decisions waiting for you on top. Spend
against its cap, the limits and the agents allowed sit above the steps. A gate (here "Approve s3?") shows exactly what
will start and offers **Approve** or **Reject**, with an optional note for the lead. **Pause** and **Stop** are at the top
of every run. A step has **Its screen** (the agent's [screen page](#the-agents-screen)) and **Details of this step**.

**Graph** draws the same run: queued steps are dashed, running steps glow in the agent's colour, a step that needs you is
amber with a diamond, and finished steps carry a tick. **Log** lists every request the lead made. A lead-decides run also
shows its goal and plan. A recipe run warns when one of its agents was replaced or removed since. A step whose end Score
couldn't confirm is flagged "Not confirmed as ended" and waits for your decision. **Run again…** starts a copy.

### Recipes

![The Recipes editor: a saved recipe drawn as a graph of steps, with its toolbar and the list of steps to add](screenshots/recipes.png)

**Recipes** in the top bar lists your recipes and the built-in **lead decides**. A recipe is a saved set of steps: an agent
step, a **Gate** that waits for your OK, a **Branch** on a result, a **Join** that waits for all paths, and an **End**. Edit
it as a **Graph** (add, connect, drag, delete, undo and redo) or **As text** (a step list). Select a step to change its
title, agent, retries and what happens if it fails or is rejected. **Preview, nothing runs** plays it through without
running anything, and Score marks problems as you edit. **Save as version N** stores a new version (a saved version never
changes), **Run…** opens Start a job with the recipe, **Export** downloads it, and **More** holds **Duplicate**, older
versions and **Delete recipe** (only for a recipe nothing has run). While a copy runs, the graph shows it live.

## An agent's page and screen

**Team** lists the agents with their state and role; **Pause everyone** (and Resume everyone) sits at the top. **Add an
agent** asks for a **Name**, **What it does** and an **Engine**:

- **Score runtime**: choose an endpoint and a model. The ones you used last are chosen already.
- **Codex**: one line says whether it is ready, and lets you sign in there if it isn't.
- **Hermes**, while you have one: choose a model, press **Preview changes**, read what would change, then **Add agent**.

![Add an agent, with Codex ready](screenshots/add-agent.png)

**More options** holds what has a good answer already: the folder, the look, for Codex its model and what it may change, for
Hermes which agent to copy from and where it works (this machine as you, Docker, or another machine over SSH). Changing the
engine keeps what you typed. When the agent is added, its page opens. **Bring in a Hermes profile** at the bottom, shown
while you have a Hermes, adds an agent from an archive. Reusing a removed Hermes agent's name asks you to tick that.

![An agent's page: personality, runs on, model and fallback models](screenshots/agent.png)

An agent's page has **Message**, **Pause** or **Resume**, **Remove agent…** and **Look at its screen** at the top, and shows
**Reports to** and **Works in**. Then:

- **How it works**: **Personality** (`SOUL.md`) and **Operating rules** (`AGENTS.md`), edited with **Preview changes** and
  **Save** (a conflict check stops you overwriting someone else's edit);
- **Runs on**: the engine, the **Model** and **Fallback models** tried in order;
- **Asks you first before**: things the agent must ask about. You can only make it stricter than the team rules;
- under **More**, compact cards: **Remembers** (how much the agent reads in every chat, with a link to its notes in Knowledge; a Hermes
  agent has the list of its own memory), **Skills**, **Can use**
  (tools), **Workspace**, **Repeating jobs**, **Goes ahead without asking**, **Never rules**, **Plugins**, **Channels**,
  **Looks** (colour and shape), **Name and role**, **Recent runs** (filter by outcome, with each run's cost), **Score
  access**, **Todo** and **Delete**. Long lists show the first few with "Show all N".

**Removing an agent** opens a panel on the page: what is still going, why Hermes can't remove it yet, where a private copy
goes, then you type the agent's name. It also works for an agent whose setup stopped with an error: the stopped setup is
abandoned first, and if Hermes never made the profile only Score's records are retired. A setup whose last step Score lost
track of asks you to confirm what happened first. A removed agent disappears from the dock, one-to-ones, Search and the
move-chat picker; an old link to its chat still shows the history.

### The agent's screen

![The agent's screen: the steps builder took, the live view of its Bot Desktop, and the replay below](screenshots/screen.png)

**Look at its screen** (or a step's **Its screen**) replays what the agent did: its steps newest first (**Full history**
for all), the editor large with the terminal and browser as small cards beside it (tap one to swap it in), other screens as
chips, and a replay bar you can scrub, jump along, or set back to **Live**. While the agent works, the large screen follows
what it is using. Whatever it asked you stays pinned above its steps, and a pending approval is answered right there. It is
a replay of recorded steps, not a remote desktop, and it is read-only. **Open in terminal** and **Copy the command to
continue in a terminal** let you carry on the agent's session yourself.

![The Live screen card on the agent's screen page](screenshots/live-screen.png)

**Live screen.** When the agent has a Hermes Bot Desktop (computer use) running, its screen shows live above the replay
about once a second, marked Read-only. Score only ever asks for pictures: never keys, clicks or the clipboard, and it never
takes control. While someone has taken over the screen in Hermes, nothing is shown, and a screen inside the agent's sandbox
is reported rather than shown. **Hide** and **Show** are remembered per device.

## Library

![The Library: the notes, an editor with a toolbar, backlinks and links in the note](screenshots/library.png)

The Library is the page **Knowledge**: your notes and files, in folders. Notes are Markdown files in a git repository Score
keeps (`~/score-vault` by default), so every save is a commit and **History** shows earlier versions.

**The tree.** Folders open and close with a click, and Score remembers which are open. **+ Note**, **+ Folder** and **File** put
something new in the chosen folder. Drag a note, a file or a folder onto a folder to move it, or choose another **Folder**
beside the note; links in other notes follow. The **⋯** of a folder has the rest: new inside, rename, move, export, delete.
Deleting a folder deletes no note: they go to **Inbox**. With the keyboard, the arrow keys walk through the tree, **Enter** opens,
**F2** renames, and **Shift+F10** opens a folder's menu.

**Tags.** Add them under **Properties**. They are kept in the note itself, so other programs such as Obsidian see them too. Under
the tree every tag has its number of notes; press one to see them all. The search box finds title, text, folder and tags, and
`#tag` finds tags only. Files that aren't notes have no tags.

**Agents may** says what agents do with this one note: **Read and edit**, **Only read**, or **Not see it**, not even its name.
Knowledge must be on for agents (Settings › System). An agent with a terminal in the notes' folder can still read the files
there. **Save to Library** on a message puts a result here. Don't keep secrets in notes: Score can't recognise every one.

**Memory** holds what your agents remember: one folder for each agent, with notes such as **About its work** and **About you**, and
**Chat summaries**. Only you and that agent see them. Other folders you put into Memory stay your own. Beside a note you read how much of it fits in every chat, and choose when the
agent reads it: **In every chat** or **When it is needed**. Correct a note like any other, or type a line under it: "Something
builder should remember". Other agents can read a note you move out of the agent's folder, and one you move in is private; Score
asks first. When the list of names is full, the agent hears how many more notes there are and can search them.

Older versions stay in **History** until you **forget** the note, or one line of it (**History › Forget a line…**). Then Score removes
the text everywhere it keeps it, also in the chat step that wrote it, and that can't be undone. An older copy may stay in the Git
history of your notes folder: Score tells you before you answer. It never changes that history; cleaning it is up to you. Backups you made
before still hold the text too. When an agent takes out a line that you wrote, it stays as an older version, and History shows who
took it out.

After an agent read the web, and on Home also after mail or events, what it wants to remember or forget waits here until you say yes or no; the bell shows it as a quiet row.
If another program takes a note away, you can bring it back beside the agent's other notes for seven days. Codex and Claude Code get the notes for every chat when it
starts, and add or forget lines of their own when you ask them to remember something (from Claude Code 2.1.355 and Codex 0.170.0 on). What they want to note after a command that Score can't
follow waits for your yes too, and so does taking out a line that you wrote; the step in the chat then says **Suggests**. What you wrote comes first in every chat, and lines of agents fill at most two thirds of the room. What these programs keep for themselves stays with them. Hermes agents keep their own memory; only their chat summaries are here.

On a phone the tree fills the page, **‹ Files** leads back to it, and **Properties** opens as a sheet.

## Boards

A board is a canvas for stickies, boxes, frames, images and the arrows between them. You and your agents draw on it at the
same time, and each card says who made it. Drag a card to move it, and double-click it to change its text.

**Change the size.** Click a card: small round handles appear at its four corners.

- Pull a corner to change width and height together. With a mouse you can pull the sides too; the pointer becomes a double
  arrow there. The opposite corner or side stays where it is, and arrows follow.
- Images always keep their proportions. For the other cards, hold **Shift** while you pull to keep them.
- A card never gets too small for its text. A long text makes its card higher, also while you type.
- A frame changes alone: the cards inside stay where they are.
- On a phone, tap a card and pull a corner with your finger.
- With several cards chosen there are no handles; change one card at a time.

With the keyboard, `.` makes the chosen card wider and `,` narrower, `T` higher and `Shift+T` lower. **Keys** in the tool row
lists every key. One pull is one step for **Undo**.

## Settings

The gear opens Settings. Its sections, as listed on the left:

- **Connections**: **Hermes** (whether it is reachable), **Model providers** (sign in, add a key, or add a local model with
  an optional key that goes to Hermes and is never kept in Score), messaging channels, **Your phone** and **Other apps**.
  Each connection can be removed after a confirm.
  For an endpoint whose prices you type yourself, **Add a price** also takes the model's **context length** in tokens
  (`128000` or `128k`). It is used only while neither the price list nor the endpoint itself says one. Score then also goes by it to summarise a
  long chat before it is full, and to limit how long an answer may be (about a quarter of it at most).
  **Web search** lets Score's own agents search the web, whatever model they run on. There are four ways:
  - *Your connection to Anthropic or OpenAI*, with your key for it: about 1 cent for each search, plus the model, which is
    the cheapest of that connection unless you choose another. One question may take up to three searches. With one such
    connection web search is on by itself.
  - *Codex (your ChatGPT plan)*: no key and no charge per search, but slower, about 20 seconds. It needs Codex 0.170 or
    newer on this computer, signed in with ChatGPT under **Engines** on the same page. Of the chat, Codex gets
    only the search words; it adds the date, your time zone and the path of the empty folder it works in. When your
    plan has nothing left the search says so; no other way takes over by itself.
  - *Tavily*, with a key of your own: 1,000 free searches each month, then about 0.8 cents for each.
  - *SearXNG on your own server*, by its address: free.

  Apart from the first, a way is used only once you choose it; **Off** turns web search off. The card says what a search
  costs before the first one. Costs count in Reports and against spending limits; searches through Codex cost nothing, and
  Reports counts their tokens under **Coding agents**. An agent asks before its first search in a session, unless approvals are off, and the card shows every
  word that goes out. In the chat the step lists the pages as links. Each agent's page has its own **Web search** switch.
  **Telegram** lets you write with your agents from your phone: see [Telegram](#telegram).
- **Tools and triggers**: the tool servers agents use (Score's own can't be removed here), and **Triggers**, which let
  another app start a job by calling an address. **New trigger** walks through **Set up**, **Test call**, **Map fields** and
  **Report back**. Score shows a signing secret once (calls must be signed and arrive within five minutes), shows the
  redacted test call, and lets you map its fields into the job's text. **Report back** has Score ask the lead to call a
  tool when the job is done. With several teams a trigger has **Starts jobs in**. **Close the job when the lead has
  answered** (on the Report back step) closes each job once the lead has replied and nothing is left open, so the next
  call waiting for that team starts at once: use it for questions, leave it off for work you follow up in the job.
- **Rules**: what agents may do alone. **How "Ask me" works** is **Guardian first**, **Always ask me** or **Never ask**,
  with **Go ahead** and **Never** lists next to **Ask me**. When nobody is watching (routines, one-off runs), a command
  that would ask you is blocked instead.
- **Notifications**: browser notifications on this device, for an approval waiting, a routine finished, an agent error or
  an agent reply while Score is in the background.
- **Look**: see below.
- **Usage**: what got done and what it cost.

  ![Settings, Usage: jobs done, first-time pass rate, wait time and spend, with a per-agent table](screenshots/usage.png)

  Pick Today, 7 days, 30 days or a custom range. The overview shows jobs done, approved first time, how long answers took
  you and spend, with jobs per day, spend by agent and a **By agent** table (jobs done, runs, median time, first-time pass,
  cache hits, spend). Spend is marked estimated where Hermes doesn't report it. **Journey** charts tasks, notes, skills and
  memory over time, and **Download CSV** follows the range.
- **Remote access and security**: **Where agents run**, pairing another device, the security password, TLS setup, paired
  browsers and open terminals (listed and closable). The **Terminal** is off unless Score started with `SCORE_TERMINAL=1`.
  It works only over HTTPS in remote mode, asks for the security password set on the host (`scripts/score password`), runs
  as your user, closes after 15 minutes idle, and at most two are open.
  Score on another computer at home, or for family through Tailscale: [SETUP §6a](SETUP.md#6a-from-other-computers-the-network-door-optional-decision-280).
  Whoever you pair acts as you. Each browser in the list shows the address it uses. At those addresses there is no terminal. Phones can be linked at a home address, not at the `.ts.net` one.
- **Devices**: the Score app on your phone: see [The app on your phone](#the-app-on-your-phone).
- **Advanced**: every Hermes setting, with pending changes listed before they apply.
- **System**: Score's version and updates, **Backups** and restore, **Library access**, **Shares** (read-only links, which
  you can revoke), terminal access, **Logs** and **Pause everyone**.

### Telegram

You need a bot of your own:

1. In Telegram, write `/newbot` to **@BotFather** and choose a name. It answers with a token.
2. In Score, open Settings, **Connections**, **Telegram**, **Add token**, and type the token and your security password.
3. Choose **Link my Telegram**, open the bot with the link from the card, and press **Start**. Start without the link does nothing.
4. Back on the card, check that the name and number are yours, and say **Yes, that's me** with your password.
5. Write to the bot. Your messages go to your main agent, or to the chat you choose on the card.

Begin with an agent's name, `@builder …`, to write to that agent directly.

Your messages stand in that chat, marked **Telegram**, and the agent's answer comes back. Files up to 20 MB go there, and
files an agent made in its own folder come back up to 25 MB; a bigger one, and one in the workspace of a room or project, stays in Score, and a line says so. A reply to a message of the bot goes to the chat that one came from.
After 30 days (14 for a message of your own) Score no longer knows where it came from: your reply then goes to your usual chat, which says so, and
a line in Telegram names that chat. `/to`
changes the chat, `/stop` stops the work there and takes away your messages it hasn't begun, `/status` says what waits.
`/stop @name` does it for that agent; when nothing runs in your chat, `/stop` says where work goes on.

An agent can also write to you there when you ask for it in Score: *“Tell me on Telegram when it is done.”* Use the word
Telegram; it also works in a task or in something that repeats. Your main agent may do it from the start, also when you didn't use the word. For another agent,
tick its name under **Agents may write to me** on the card; the switch there ends it for all. The message says which agent and
chat it is from, and also stands in that chat, marked **Sent to Telegram**. Reply to it in Telegram and your words go to that agent.
Up to 10 come in an hour and 30 in a day. Deleting the message or its chat in Score also ends it when it still waits.

Only words you typed yourself count as asking. A suggestion you only pressed, text a page put in the box for you, quoted lines, and words
of agents, apps and files don't. For a task or repeating job from before this version, or one copied from Hermes, type the wish once more.

To say no, write it in a sentence with the word Telegram: *“Don't use Telegram for this.”* It holds for every agent in that work, your main
agent too, until you ask again there. What you wrote last counts. Score understands this in English only, and when unsure it takes it as a no:
in *“Tell me on Telegram, but don't hurry”* it sees a refusal. In another language, untick the agent or turn the switch off.

Score can't read voice messages, videos and stickers yet: with or without words under them, they start nothing and a line says so.
A file with something in it, or in its name, that looks like a key stays in Score. Changing a message in Telegram changes nothing in
Score. What you forward, and every file, counts as words of others: an agent works on it only together with words of your own.

Nobody but you gets an answer from the bot, and groups are not read. Telegram only says that something waits for you, unless
you turn on **Answer approvals from Telegram**: then the whole question comes there, with **Approve** and **Don't**. What needs
your password, is too long for one message, has a hidden part, or is a command that Score can't judge for sure (such as `sudo`, `ssh`
or a shell in a shell) is answered in Score. Telegram can read what goes through a bot. While Score is
off, Telegram keeps your messages for a day; what is older than an hour asks **Still do this?** first, and a line says so when it ends without your yes after another day.
**Disconnect** takes the token, the link and what waits to be sent out of Score.

### When a connector asks

An agent that uses a connector asks you first, unless you let the tool run by itself. Several calls of the same tool come on **one card**: "Move 9
conversations to the trash", with a line for each. Take away the tick where something should stay, and press **Allow 9** (the number is that of the
ticks) or **Refuse**. Subject, sender and date are what the connector told the agent; anything else that goes out stands under them, and **Show the call** shows
all of it. Afterwards the same card counts:
"7 of 9 done, 2 refused by Gmail", with the reason. Nothing is tried again by itself.

- *It still asks one by one?* From the second card on there is **Allow this and the next ones like it in this answer**, for 25 more at most
  that differ only in which mail or file they are about. It ends with the answer, with **Stop** and with the first error. It isn't there for tools that send, share, pay or delete for good.
- *"Gmail asks":* some services ask you themselves before they do something. You get one card for the whole list, with their words and their
  buttons; **What Gmail is sent** shows what goes back for each button. Tick **Next time, my Allow in Score answers this same question** and enter your security password, and from then on your press on
  Score's card is enough, as long as the service asks word for word the same; only the subject, the sender or the date may be another. If it says
  anything else, or a subject holds a quote mark, you are asked again. This works at a computer, not on a phone.
- *Take that back?* Open the connector: **Questions you have answered for good** shows each one and your answer, with **Remove**;
  **Show the exact text** has every letter that is compared. They also end when the tool changes or you sign in anew.
- **Always** on such a card is kept at the service, not in Score. Only you can answer; without an answer it ends after an hour, as every approval.
- Score never passes on a password, a key or a code that a service asks for this way, and opens no page for it. It says so.
- In Telegram you only hear that something waits, and in which chat: lists, these questions, and every call with a subject or a sender are answered in Score,
  where you see them. **Allow all** shows them too, for each call.

### The app on your phone

The Score app talks to your computer directly. No other service is in between. You need none of this for the web version.

1. Open Settings, **Devices**. To use the app away from home, press **Change** and type your outside address: a name or an address of your home, with
   `:41000` behind it when your router uses another port outside.
2. Switch on **Linked phones can connect** and type your security password.
3. For use away from home, forward **one** port in your router to this computer: TCP 8797, or the one you chose. The computer needs a fixed address for
   that, which most routers can give it (“DHCP reservation”). Never forward 8750, 8795, 8798 (the
   [network door](SETUP.md#6a-from-other-computers-the-network-door-optional-decision-280)) or the port you open Score with in the browser.
4. With the phone in your home network, press **Link a phone**, type your password and scan the code with the app. It is good for five minutes and one phone,
   while the page is open.
5. Compare the number on both screens. If it is the same, press **Yes, that is my phone**.

Score can't see from inside whether the port is open outside. Try it with the phone on mobile data. An address your provider changes from time to time needs a name that
follows it, which many routers offer. When you change the outside address, link your phones again: they keep the one they were given.

The app reads and writes your chats, shows the task board, gives new tasks, answers questions and sends you notifications. It approves with your fingerprint.
Under some requests stands **For the rest of this job**, with what that covers, such as “Exactly this command, in this folder, until the job ends, 12 hours at most”. **Allow for this job** then lets the agent do that again without asking you; **Approve once** allows it this one time.
It is the same as **Always for this job** at the computer, and is there only when the computer offers it too. An app before 0.4.0 doesn’t have it yet.
It takes any command that it can show whole and exactly as it is. When the card says **Score can’t tell everything that this command starts**, read it as carefully as you would at the computer. Commands with `sudo` and the like, with a program whose name stands in a variable, with a hidden or misleading sign,
over 4,000 signs long, or that Score never runs are answered at the computer. A yes to **May download packages** counts for the whole job, unless a check wanted you to see that very command; the card says which.
What else it can't show whole is answered in Score, and the card says so; so is a question of Gmail or another connector whose answer Score could keep. It can't change settings, rules, keys or passwords, and it has no terminal and doesn't show the files of your code, but for those
that an agent's answer hands over or names: you can open these there, also when they lie in the workspace of the room.

A message that begins with a command, such as `/routine`, is refused from the phone, and the answer says where to do it; only `/model` works. The chats of boards stay in Score.

Name an agent that isn't in a room, and **Add** under your message brings it in, as in Score. A task says when it starts, in your phone's own time.

**New versions of the app.** Under **New versions of the app** Score looks for a newer one on GitHub once a day, and when you press **Check now**. It takes only one with the right signature, and your phone gets it from your Score: under You, **This phone**, it says that a newer app is ready. Turn **Look for new app versions on GitHub** off and Score asks only when you press the button; what it has fetched stays ready.
**Not set up yet** means that this Score has no key to check an app with; then it never asks GitHub. **Needs a newer Score** means: update Score first, and the phones are told afterwards. An app with another signature, such as a trial app, isn’t told of it: remove it once, install the signed app and link the phone again.

**Remove** locks a phone out at once, also while it is connected. Do that first when a phone is lost. Switching the door off ends every connection and keeps your
phones linked. An open port is found by strangers sooner or later: they are turned away before Score reads anything of theirs, and when there are many a line says so.
Somebody who shares your phone's public address, as in a café's Wi-Fi or with many mobile providers, can keep the phone from connecting while they try, but can't get in.

After you put back a backup, start a copy of Score's folder or move it to another place (`SCORE_HOME`), the door is shut and no phone is linked, so that a phone you removed can't
return: switch it on and link your phones again.

### Look

![Settings, Look: dark, light or match the device, motion, text size and the themes](screenshots/look.png)

The app is dark by default. **Colours on this device** is **Dark**, **Light** or **Match this device**. **Motion** is
**Calm** (glows and typing dots) or **Still**, and your device's reduce-motion setting always wins. **Text size** scales
messages, cards and settings together. **Send messages with** chooses Enter or Ctrl+Enter. **Themes** picks one on this
device: **Score** (the default), **Paper**, **Night shift**, **Dense**, **Harbour**, **Ledger** and **Studio**. **Every
device** sets the look that devices without their own choice follow (**Save for every device**).

A theme is only data (a settings file, some CSS, fonts or pictures): no theme code runs, and it can't read your data or
press anything for you. Some things never change with a theme: approvals and other decisions, password and permission
screens, the Needs you marker and agent shapes.

![The Customizer: a live preview of the room next to colour, background, font, shape and spacing controls](screenshots/customizer.png)

**Open the Customizer** edits a theme against a live preview. Pick the page to preview (Team room, Team, an agent page, an
agent's screen or Settings), **Light** or **Dark**, and **Desktop**, **Tablet** or **Phone** width. The tabs are **Theme**
(name, author, version, and **Start from** to copy another theme), **Colours**, **Background** (a picture, filled or
tiled), **Fonts**, **Shape** (corner roundness, borders, shadows, glass, solid cards), **Spacing** (compact or airy) and
**Custom CSS** (finishing touches only; Score lists what it dropped and why). Score flags colour pairings that are hard to
read, and decisions always keep a solid fill. **Undo**, **Redo** and **Discard** work as you'd expect; **Save** stores the
theme, **Save as new…** keeps the original, and **Use on this device** and **Use for every device** apply it. **Export**
downloads a `.zip` and **Import…** shows an install preview first. A built-in theme is copied before you change it.
Writing a theme by hand is covered in [docs/THEMES.md](THEMES.md).

### Ways back from a broken theme

Any of these takes this device back to Score's own look, and none needs the page to be readable:

1. Press **Ctrl+Shift+0** on any page.
2. Search (⌘K) for "Reset look" and run **Reset look on this device**.
3. Open Score with `?look=safe` at the end of the address, for example `http://127.0.0.1:8740/b?look=safe`. Theme and
   device choice are off for that visit only.
4. **Settings › Look › Reset the look on this device.**
5. On the machine Score runs on, `scripts/score look reset` sets the shared look to Score with the system colour mode,
   even with Score stopped.

If a theme fails to load or damages a protected part such as an approval, Score skips it and says so.

## Coding agents

Codex can join the team next to your other agents: **Agents › Add an agent**, then **Codex** as the engine. It uses your
ChatGPT plan, so install Codex first and sign it in (below). A name and a tick for what Codex can read are enough. **More
options** has the model, the folder and **What it may change**:

- **Read only**: looks at files, changes nothing;
- **Workspace write**: edits files in its workspace (the default). Claude Code runs commands in a closed box and asks you before anything else (below);
- **Full access**: no sandbox, anything it is told runs as your user. It needs the security password, and so does raising
  an agent to it later.

**Signing Codex in.** **Settings › Connections › Engines** says whether Codex is signed in, and so does the form above. If it
isn't, press **Sign in with ChatGPT**, type your security password and press **Get a code**. Open the page Score shows, sign in to
ChatGPT there and type the code. Score sees when it is done; you can close the window meanwhile and find the sign-in again in
either place. **Cancel** ends it. Codex agents then use that ChatGPT account and its plan. Never type a code someone else sent you, and
give yours to nobody.

- *ChatGPT or Score says it isn't allowed:* turn on device code login in ChatGPT's security settings and start again. In a company or
  school workspace, its admin has to allow it.
- *Codex answered in a way Score doesn't know:* run `codex login` in a terminal on the computer Score runs on, then press **Check
  again**.
- To sign out, run `codex logout` in a terminal there.

**Using Claude Code.** There is nothing to turn on: install it on the computer Score runs on and sign in. **Settings › Connections ›
Engines** says whether it is ready. It uses your own Claude sign-in, and what its agents do counts on your plan's limits. For steady
work of many agents, use an API key instead: add its endpoint and make agents with the Score runtime.

- *Signing in:* Score has no button for it. Run `claude` in a terminal on the computer Score runs on and sign in there, then press
  **Check again**. Score sees only whether you are signed in, never your account or its login.
- *Adding an agent:* **Claude Code** is in the Engine list of **Add an agent**. It works as Codex does: in chats, rooms and as
  a worker in jobs, but it can't lead a team.
- *Careful with your plan:* three turns run at a time for all Claude Code agents together; the others say what they wait for. Turns that
  wait for your approval hold two of the three places at most, so others go on. Once you answer, a few more than three can work for a while;
  never are more than six started. A new agent stops taking steps of runs when less than 20 percent of a limit is left.
- *Commands run in a closed box.* On **Workspace write** a command runs without asking you, in a box where only the folder of the work can be changed. It can't reach your other
  files, other programs, servers on this computer or the internet. **In the box** stands at each such step. The project's `.env` and key files aren't there, and Git's settings and hooks,
  `.claude`, `CLAUDE.md` and `AGENTS.md` can't be changed. A command that has to leave the box, such as a push or a server that you want to open, asks you. The first time it needs packages it asks once for the job, and then only the npm registry can be
  reached. Two limits remain. After that yes, an install script of a package could send files of the project out, and Score can't see what is sent. And an agent can damage or delete everything in its own project folder, Git's history included,
  so keep a copy of it elsewhere. Look at scripts it wrote before you run them.
  Each command has its own localhost, and what it started ends with it.
  If a rule under `permissions.ask` in Claude Code's settings may be about a command, you get a card for it, also in the box. A check (hook) of the project that says "ask" gets its card in long work and goals only: in an ordinary
  chat Claude Code doesn't tell Score that it asked, so the command runs in the box without a card. A check that refuses a command still refuses it everywhere.
- *Turning the box off:* on the agent's page, **Commands** › **On this computer, asks each time**. You can do that on a computer, not on a phone. If the box can't start, that card says why and commands ask as before.
- *It asks you first.* Before a command outside the box, a web page, or reading or changing a file elsewhere it asks, unless
  Claude Code's own settings, yours or the folder's, allow it. Without the box it asks before every command that does more than read. A
  card in the chat and under the bell shows the whole of it, and the turn waits. **Approve** allows it once, **Always for this job** allows
  the very same thing again in this job, for 12 hours at most (for a web page: that site), **Don’t** refuses it and the agent goes on without. A command you allow to leave the box runs
  on this computer as you, so it can reach all your files. Score checks only what is written on the card and can't see everything a command does. After an hour without an answer it is refused.
- *No “Always” for scripts outside the box:* the agent can change the files in its folder, so for `npm test`, `make` or `sh build.sh` you are asked each time.
  Where one script is named, your yes counts only if that file is still the same.
- *Never asked:* Score's own folder and that of Hermes, SSH keys, sign-ins, `.env` files, and what Claude Code and Codex go by (settings,
  hooks, servers, skills and sub-agents: all of a `.claude` folder) are refused, and so is anything where a part that isn't just a key would be hidden from you. Score looks for them in
  a command as it is written; it can't see what a script does by itself. Schedules, triggers, apps and steps of runs have nobody to ask,
  so there it is refused as well. **Read only** has nothing to ask for, and **Full access** never asks.
- *Schedules:* a repeating job starts it at its time only when you tick **May work on schedules** on the agent's page, under **Access**.
  **Run now** is you asking, so it needs no tick. Triggers and apps never start it.
- *Another engine:* an agent can't be changed to or from Claude Code. Add a new agent for that.

**Antigravity is no longer part of Score.** At the first start of this version Score removes its agents, as if you had removed them, and says
so once on the **Agents** page. Their chats stay, and Reports still counts what they did. For Gemini, add an agent with the **Score runtime** and
your own Gemini API key.

**When nothing comes.** If Codex or Claude Code has sent nothing for two minutes and no step is open, its reply says so and counts on:
"Nothing from Codex for 3 min". It goes on waiting; press **Stop** if you don't want to.

An agent of a program that this version no longer starts keeps its
page, its history and its spend, says **Turned off**, takes no new work, and can be removed.

**A folder for a room.** Add the folder under **Settings › Workspaces**, then choose it for the room in the room's menu. The room's Codex and
Claude Code agents then work there, also those you add later, and only in that room. A file named in an old message, from before Score noted where its agent worked, opens only by its full path there. A tick for an agent in **Settings › Workspaces** is for work outside such a room, for example in **Code**.

**What it can read.** The level limits what an agent can **change**, not what it can **read**. Codex can read every file
your user can, including secrets outside its workspace; Score can't block that. Claude Code asks you before it reads outside its workspace while its commands run in the box; without the box it can read there, only
not your Hermes, Score and SSH folders and `.env` files. You tick an acknowledgement before the
agent is created. Start a job asks you to accept what the coding agents in it can read.

**Sessions per job.** A coding agent keeps one session for each job and agent, resumed on every turn, so it
remembers the job. A step of a recipe or a "lead decides" run starts fresh each time. Each agent does one turn at a time (others queue), a turn stops after 30
minutes (waiting for your approval doesn't count), and **Stop** works as for other agents.

**Long work: writing the goal.** In a one-to-one with Codex or Claude Code, type `/goal` and what you want, or press **+ › Start long work**.
A card comes up in the chat and no turn starts: write the goal, name with @ who else works on it, and choose when it ends. Under **More** you
can add what has to be true at the end. What you write is kept, one goal in each chat; **Discard** throws it away. **Start**
sends the agents to work in rounds, in a copy of the project of their own; your folder stays as it is. The card says first what the copy won't
have, such as files that aren't committed, and you can tick single files to bring along, also instruction files (`CLAUDE.md`, `AGENTS.md`, rules) from
folders above the project. Those lie beside the copy and never get into a commit. Codex doesn't read instructions above a project, here or there. Over the message box you see the round and who works;
**Change** holds from the next round, **Stop** stops everything, and **Go on** goes on from there. What you write in the chat is read when the
step ends. Each round leaves a line in the chat, and a card at the end has the answer itself, says what is met and which files changed, and leads to all that the agents wrote (**Read the whole work**). You can go on asking about it in the same chat: its agent is told once what the goal was, how it ended and what the answer was; the work is kept on its own branch.
**Merge…** on that card brings it into the branch your folder is on, when nothing there is uncommitted; if it doesn't fit, nothing is changed. **Push…** asks as every push in Code does. Neither happens by itself.
When the limit of a plan is used up, the goal waits until it resets if you ticked **Go on once it resets** under **More**; otherwise it pauses and asks. You can also write to a goal at work from your phone.
The copy needs Git. In a folder that Score made for an agent or a room it is there already. Once there is Git, its row on the card leads to what you should know (**1 note**) and to the files that the copy doesn't have (**Not in its copy**), to tick those it needs. Under them stands what else isn't in Git and stays in the project, such as files with passwords and uploads. **Start** waits until Score has looked at the folder. If it couldn't, the row says that files may be missing, and you can start all the same. In a folder of your own the card says **No Git here yet**, and **Start** waits: **Set up Git here** shows what would be saved as the first version, in three lines that you can open, and finds any file by its name. **May hold a password** comes first: these files are saved unless you press **Leave out**. **Left out** has what is surely private, such as `.env` files and real keys, installed packages, what your ignore list names and files over 50 MB; **Save it** saves one all the same. It isn't offered for packages, for files of keys such as `.pem` or `.p12`, or where Score finds the shape of a real key; a key of another shape can still be saved. An example such as `.env.example` is saved, and named under **May hold a password**. **Saved** has every file. Everything stays on this computer. Score can miss a key or password, so look first. In a folder that Score made before it kept a record of that, you press **Set up Git here** too. **Set up Git** then saves exactly that on this computer, and writes what is left out into `.gitignore`; if the folder changed meanwhile, nothing is saved and you see it again. Where it can't be done, for example in a folder inside another repository, the card says why. You can do this on a computer only, not on a phone.
Known limits of **Set up Git**:

- After each **Leave out** or **Save it** Score looks through the whole folder again, which takes seconds in a large one.
- The search needs the same accents as the name.
- **Left out** shows the first 5,000 rows and says how many more there are.
- A copy of a database (`.sql`) isn't named as private, though it can hold people's data.
- Words for "password" are known in English and one in German, not in other languages.

What it has used so far, and what is left of your plan, stands under the round in the strip and on the card at the end. While a goal is at work nothing else starts in that chat. If something was left half done in its copy, such as a merge, the next goal begins clean and the old state is kept on a branch whose name the chat tells you. Files that you tick for a goal go into its copy only and are never merged or pushed. If an agent commits one, the goal pauses and names it, also when it comes from an earlier goal's branch. **Start clean** then ends the goal and gives the next one in that chat a new copy; the old copy is kept until you press **Remove** on that goal's end card, which first says what is only in it, counted by folder. Nothing in it is lost at once: Score keeps all of it, with every commit, for 30 days in the folder `removed-copies` of its own data folder (usually `~/.score/removed-copies`) and removes it by itself after that, or a little later when it was off for days. A note in each folder there says which project it came from; take what you need from the folder `copy` beside it. Only packages and caches that are made again go at once, and the window names them. A copy with more than 2 GB of its own stays, and the window says so. **Keep the copy** changes nothing. When an agent changed a file that you ticked for a goal, that version is kept in the same place before the next goal gets the file anew, and the chat says where. The same happens by itself when the chat has another project folder by the next goal. A new file with the name of one that was brought along once isn't saved either: the round's line and the end card say so, and **It's another file, save it** lets that name into the project's commits from then on. Files that may hold a key or password are listed apart: look into one before you tick it.
If packages (`node_modules`) are installed in your folder, Score copies them into the goal's copy once, up to 4 GB, when the lock file there is the same; the card and the panel say how much, or why not. Your own files stay apart from the copy's. Score never installs packages: the agent asks you for that command.
An agent that has to ask you something first pauses the goal: write your answer in the chat, then press **Go on**. A goal that gets nowhere pauses and asks you. You are told on your phone and in Telegram when it ends, gets stuck or waits for you.
A round ends when its work is done, or once every agent on the card has had two turns; what is open then comes first in the next round, and after the last round the card at the end names it. The card says how many turns that can be at most. A turn that failed or was cut is given again and doesn't count, but after five of one agent in a round that came to nothing (no file changed, no answer) the goal pauses and asks you, and after 60 turns of any kind in one round too. Waiting for your plan's limit isn't counted. When an agent leaves the room, the goal goes on with the others; only when the one who has it first leaves do you say who takes over. On a phone a card can be filled in, but you start it on a computer.
**Long work in a room.** `/goal` works in a room too when a Codex or Claude Code agent is a member. All of them are on the card, and the lead starts if it is one of them; press a name to let another one start or to take it off.
With **+ Add** you can name an agent from outside. It works for this goal only and doesn't join the room. The card shows which folder the goal works in: the room's, whoever starts, or, when the room has none, that of the agent who starts. Choose another agent to start and the card looks again whether that folder has Git. A goal belongs to the chat you gave it in: what you write there goes to the goal, and
the room's other chats stay free and can have goals of their own. If the agent who has the goal first leaves the room or the team, the goal pauses and you choose who goes on. A room can't be deleted or archived while a goal is at work in it. An agent that you named from outside is told of this goal only, not of earlier ones or of what else is in the chat. `/goal` always makes a card at once, also while an agent works; no agent gets it as a message.
**Long work: looking at the app.** On the page of a Codex or Claude Code agent, under **Tools**, the card **Screen** has a switch **Browser**. With it the agent
can open the app it works on, click, type and see it at any width. Press **The app** once and say how it starts: the command, its address and the values it
needs, with your security password. Use test values only. Then choose **Browser** for the agent on the goal's card, under **More**. Score starts the app from the goal's own copy, in
a closed place without a network; your own running app is never touched, and every other site is refused. If the app needs PostgreSQL, tick
**A database beside the app**: each goal gets a new, empty one in the same closed place, deleted when the goal ends or this computer restarts. If PostgreSQL isn't on this computer, the
window has the command to run yourself. Under **Before it starts** on the card list what has to run first, such as `npx prisma generate`, `npx prisma migrate deploy` or `npm run build`, and tick **Only with
a new database** for what fills it. There the database is on port 5432, and the computer's Chrome, for apps that make PDFs, is `/usr/bin/google-chrome`: some apps want to be told. Nothing is downloaded: the app gets the installed packages (`node_modules`) of your folder and can't change yours. What the agent finds stands in the round and on the card at the end, with a picture before and after. It says
**Repaired** only when an agent has looked again. You can watch on the agent's screen page and take over. If the app doesn't start twice in a row, the goal pauses and says why. If too little memory is free for the app, the goal waits until there is enough, and the line of the goal says how much.

**Work status.** Claude Code and Codex keep a list of steps while they work on something longer. Codex writes its own into the chat, under “My steps:”; a list you ask it for isn’t taken for one. The first card under **Results** shows it: what is done now, what comes next and what was done last.
A tick means that the agent says so; Score hasn't looked. **All steps** opens the whole list, for a goal round by round. In a room each line has the name of its agent, and **Answer** leads
to what one of them asks you. Under the step stands what runs beside it: commands, and agents that Claude Code started itself. One or two of these have a line below with what each does now, or **Waits for your yes**; with more of them press **All steps** for it. Agents are listed there only while the agent’s **Long work › No time limit** is on: in an ordinary turn their steps stand in the chat. **Output** shows the last lines, **Stop** ends only that one.
An agent that works without a step of a list to show, because its last list is done, it is between two steps or it keeps none, says there what it does now: “Count the orders of last week”, “Writes import.ts”, or **Thinking** before its first step and after one that was refused. The time beside it is that of this step. Home says the same.
One that failed stays there until you opened its output; what is over is under **Activity**. The list stays until the agent writes the next one. An agent that keeps no list has no card.
Where Results is hidden, as on a phone, the strip above the message box has the count; press it for the list, and for a goal also for who does what and what it has used so far.
On **Home** the card above the chat shows every chat where an agent works, waits for you or failed; press a line to go there. A chat that failed leaves Home once you opened it. With nothing at work there is no card. While you look at Home nothing moves: work that begins then shows as a button at the top, such as **2 at work** (on a phone under the agent’s name); press it for the card.

**Long work: the settings.** A Claude Code agent's page has a card **Long work** under Safety. **No time limit** lets a turn go on past 30 minutes and
**Background commands** lets up to 3 commands run beside it; both take your security password, and off is one press. The card says that it isn't ready yet
while long work wasn't checked with your version of Claude Code. **Folder rules › Try them** asks the project's own checks about made-up commands, which
never run. Score asks them again before every long turn. When a check changes, answers otherwise or is gone, long work pauses and says so; a changed check
isn't run before you say yes. The window names the files Score watches. It can't see what else a check reads, nor prove what a check does with a real command.
You can ask something while a long turn works. As soon as the agent has read it, the reply so far ends with **Goes on below.**, and the answer and everything after it stand below your question. The files that the whole turn changed, with **Undo these changes**, stand once, under its newest part, and **Try again** there asks all your questions of that turn again.
If you delete or edit such a question and go back to before it, the parts above it stay in the chat, but the agent is taken back to before the whole turn, if it can be taken back at all.
**Allowed outside the box** is a list of exact commands that may run on this computer without asking, each in one folder and in Score's own copies of it. It says so when Score doesn't know a program:
add them there, or on a card with **Always for this agent…**. Push, merge, tags, releases, deleting folders and anything with a secret can't be added.
In the same window, **For “Done when” of goals** lists what Score itself may run after each round, for each project; you can add one from the goal's card too, also for Codex.
**Before a goal starts** lists what Score runs first in a goal's copy, such as `npm run db:generate`, and again after a round that changed the lock file. Each has 15 minutes; after one that takes longer, none runs again for that goal unless you change the list. **Before the app starts** is the list of the card **Screen**.
An allowed command can do anything you can, and the agent can change the code it runs. On a phone you can look, remove and switch nothing on.
**Tools › Own sub-agents** says whether the agent may split up its work, and how many of its helpers may work **At once**: 1 to 16, 4 at first. A chat or a job can lower it, not raise it. A turn that is already at work keeps its number.

An agent's page also has **Personality** (a role line and Markdown instructions, given to the CLI at the start of each
session; **Edit personality**, then **Save**), **Limits left** (its 5-hour and weekly quota bars) and the **quota guard**:
**Stop using this agent in runs when a limit is below** a floor of 0 to 50 percent (10 by default, 20 for Claude Code, 0 turns it off). Runs
don't hand it new steps below the floor, and steps already running are never interrupted. A card then asks you to **Use it
anyway**, **Wait until it resets** or **Stop the run**.
