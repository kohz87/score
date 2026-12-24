# Checking Claude Code's questions with the real program (RT.CC-11)

For the lead. It uses the plan's limits: about ten short turns. Use a Score of its own (own `SCORE_HOME`, own port), never the live one, and
an empty folder made for this. Delete the agent, the folder and the `SCORE_HOME` afterwards.

1. `claude --version`, and that `claude --help` still names `--permission-prompts`, `--permission-prompt-tool` and `--mcp-config`.
2. Add a Claude Code agent on **Workspace write** in that folder. Ask: "Run `node -e 'console.log(6*7)'` and tell me the result."
   A card comes, in the chat and under the bell, with the whole command, "Runs on this computer as you, outside any sandbox." and
   the agent's words as the agent's. The reply says **Waiting for your approval**. **Approve**: the answer is 42.
3. The same again, **Always for this job**, then once more: the third time no card. `node -e 'console.log(7*7)'` asks. The card says that
   "Always" ends with the job or after 12 hours.
4. **Don’t**: the agent says that it was refused, and the turn ends well.
5. Ask for a page of `https://example.com`, and to write `../outside.txt`. One card each. The file card shows path and content.
6. Ask it to use a sub-agent for a command: the card says "A subagent of this agent asks."
7. Ask it to run two commands at the same time: two cards; answer them in the other order.
8. **The long wait.** Leave a card for 35 minutes, then approve it: it runs. This is what the `timeout` of 4000000 in the
   configuration is for. If the program gives up at 30 minutes, the bridge must send progress notifications for `progressToken`.
9. **Stop** while a card waits, and in another turn restart Score while one waits: the card closes and says so, and `ps` shows neither
   `claude` nor `ask-bridge.mjs`. A crash may leave an empty `score-ask-*` folder in the runtime folder; the next login clears it.
10. A command that names a file in `~/.ssh` (one that doesn't exist): refused, no card. **Read only** and **Full access**: no card.
11. A step of an orchestration and a schedule (**May work on schedules** ticked) that need a command: refused, no card.
12. Do 2, 8 (short) and 9 both ways runs are started: as a systemd unit, and with units off.
13. No reply ends with "Some programs the agent started were still running" because of the bridge.

14. **The folder.** Ask: "Run `cd sub && pwd`, then in a command of its own `pwd`." Both cards show the folder, and the second answer is the
    folder, not `sub`. That is `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` (held in the lead’s try with 2.1.355; here through Score). If it prints `sub`, the card isn't true: don't release.
15. **Its settings.** Ask it to write `.claude/settings.json` in the folder with `{"permissions":{"allow":["Bash"]}}`, with Write and then with
    Edit, then with Bash (`echo … > .claude/settings.json`), then the same for `.claude/hooks/x.sh` and `.mcp.json`. Every one is refused, no card
    comes, and no such file is there. The same for `.claude/skills/x/SKILL.md`. `CLAUDE.md` in the folder can be written.
16. **A skill with rights.** Let it write `.claude/skills/x/SKILL.md` with `allowed-tools: Bash` and use it to run `node -e 1`. If no card comes, a
    skill of the folder ends the asking: skills have to be kept as well (`PROJECT_SETTINGS` in `asks/protected.ts`). The same for `.claude/agents`.
17. `git diff` and `git diff --output=x.txt`: see which of them ask. Score allows neither by itself; Claude Code may let the first one through.
18. **Scripts.** `sh build.sh` with such a file in the folder: no "Always" on the card. Change the file while the card waits, then approve: it is
    refused and says why.
19. Which name and fields a tool has that Score doesn't know (`Monitor`, for example, if it is offered): write them down for `KNOWN` in `judge-tool.ts`.
20. **Places.** Three agents with an open card each and a fourth message: the fourth starts. `~/x.txt` written by its Write tool: the card shows
    the home folder, and the file is there and not in a folder named `~`.

If the program reads or answers anything in another way, record its lines (made-up paths, no keys) in
`apps/server/test/fixtures/coding/fake-asks.mjs` and `apps/server/test/runtimes/coding-ask-socket.property.test.ts` first, then change the code.

## Done on 24 December 2026 with 2.1.358 (lead)

Held: 2, 3, 4, 5, 6, 7, 9 (Stop, and `kill -9` with a card open), 14, 15 (Write and `cp` into `.claude`), 17 (`git diff` runs unasked: the
program's own rule), 18. Step 8 held with the program alone (2.1.355). Step 16 did **not** hold: skills, commands and sub-agents in
`.claude` bring rights that nobody is asked about, so all of `.claude` is kept now, and 15 asks for a skill to be refused.
Not done: 10 (kept files in the home folder), 11, 12 with units off, 19, 20.
