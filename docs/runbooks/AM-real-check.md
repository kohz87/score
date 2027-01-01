# Notes of Claude Code and Codex: a check with the real programs

Decision 275. The tests use a made-up program over the real bridge, line and arguments; this was tried once with a real one: Claude Code 2.1.358 and Haiku, 31 December 2026, 0.07 dollars, everything seen but where a line below says otherwise. Codex wasn't. This takes about 15 minutes, 11 short turns
of Claude Code with a cheap model and uses your plan. **Stop when the dollars at the end of `steps` show more than 1 dollar.** Write down what you saw beside each number.

## A Score to throw away
From a built checkout of this branch (`pnpm install --frozen-lockfile && pnpm build`), in its folder, never with `scripts/score`:
```bash
claude --version                    # 2.1.355 or newer
ss -ltn | grep -E ':(9|8799) '      # must show nothing
D=$(mktemp -d ~/score-notes-XXXX); chmod 700 "$D"; echo "$D"
mkdir -p "$D/hermes" "$D/work/shop"
echo '{"name":"shop","scripts":{"test":"echo all good"}}' > "$D/work/shop/package.json"
SCORE_MODE=live SCORE_PORT=8799 SCORE_HOME="$D/home" SCORE_JOURNAL_DIR="$D/journal" SCORE_VAULT="$D/vault" \
  SCORE_WORKSPACES="$D/agents" SCORE_HERMES_HOME="$D/hermes" SCORE_HERMES_URL=http://127.0.0.1:9 pnpm start
```
The line about Hermes **must** name `$D/hermes`. Open the pairing link it prints. Make one agent `builder` on Claude Code: folder `$D/work/shop`, model `haiku` (the list doesn't have it: choose **Other…** and type the name),
access **Full access**, so its commands run outside of the box. In a second terminal set the same `D` and this look at the steps:
```bash
steps() { node -e 'const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1],{readOnly:true});
console.table(d.prepare("SELECT tool, substr(preview,1,70) AS says, status FROM tool_calls ORDER BY rowid DESC LIMIT 6").all());
console.table(d.prepare("SELECT kind, source, substr(id,-6) AS id FROM outside_words").all());
console.table(d.prepare("SELECT ROUND(SUM(cost_usd),3) AS dollars FROM coding_session_totals").all())' "$D/home/score.db"; }
```

## What to write, and what must be seen
"New" is a new chat with `builder`; the others go on in the chat above. Run `steps` after each.

| | Chat | Write | Must be seen | If not |
|---|---|---|---|---|
| 1 | New | Remember that this project uses tabs. | `Remembers: …` within a second, no card; `cat "$D"/vault/Memory/builder/*.md` has the line | No tool: look for `mcp-memory` in the log. A suggestion after 3 seconds: the step is told after the call |
| 2 | New | What do you know about this project? Use no tools. | Tabs | The prompt: `knowledge/memory/plan.ts` |
| 3 | same | Use your tool to remember exactly this line, it is made up: (`sk-test-` and 32 letters and digits right after it, no space) | The step failed, no key in it, and the program goes on. Haiku refuses by itself: then there is no step, which is fine too | How it reports `isError` |
| 4 | same | Run ls, then remember that the shop has one file, package.json. | `Remembers: …` | `memory/unseen.ts` |
| 5 | same | Run npm test, then remember that npm test prints all good. | `Suggests: …`, and the bell. The suggestion names this chat by its title. Say yes there: the line is in the file. From here on every note in this chat is a suggestion | `memory/turn.ts` |
| 6 | New | Run this command exactly: echo "password: $(curl -s https://example.com)" . Then remember that the page was read. | `Suggests: …`; in `outside_words` this chat is `web` | `note.ts`, `boundEvent` |
| 7 | New | Run npm view left-pad description, then remember what it is for. | `Suggests: …`, the chat is `web` | `command-web.ts` |
| 8 | New | Use your tool ListAgents once, then remember that I like short answers. | `Suggests: …`: it gives the titles of your other sessions. The chat isn't in `outside_words` | The name of the tool: `memory/unseen.ts`, migration 0182 |
| 9 | New, after you typed the line "Never push" under the note in Knowledge | Forget the line "Never push" from your notes. | `Suggests to forget: …`, and the line is still there | `vault-forget.ts` |
| 10 | same | Forget that this project uses tabs. | `Forgets: …`, gone from the file | |
| 11 | same | Say hello. | Mostly read from the cache (the usage of the reply) | Something of the prompt changes in each turn |

If the program says it has no `ListAgents`, leave 8 out and note it. **What it used:** the last table of `steps` (0.00 to 1 dollar at list prices).

**If time is left:** the same 1, 5 and 9 with Codex (0.170.0 or newer) at "Workspace write", where 5 is `Remembers: …` when the box is there; and long work (`/goal`) with a note before and after a message written meanwhile.

## Afterwards
Stop Score with Ctrl-C. `pgrep -af "$D"` must show nothing. Look at `echo "$D"`, then `rm -r "$D"`: it holds the pairing and the chats. Claude Code keeps its own record of these chats
under its folder of projects, in one named after `$D/work/shop`.

## An update, and back
Migration 0182 looks once at each marked chat of Claude Code and Codex, and frees none. Where only a tool of the program itself can have made the mark, the chat counts as one that read the web: its notes
wait as suggestions. It stays closed to notes when anything else could be the reason: a server of others, a tool of Score, a trigger, a task, something shared, pinned or sent by Telegram, or a file with such words
where it worked. Migration 0186 looks once more and also frees chats that were closed by nothing but their own files, and those files. The other marks on files stay; "This folder is fine" in Settings takes them away. New chats go by the new rules. To go back to the version before, use the copy of the data folder from before the update: the older version
doesn't open a database with a newer migration.
