# Notes of Claude Code and Codex: what to try with the real programs

Decision 273. The tests use made-up programs (`fake-notes.mjs`) over the real bridge, line and arguments. Nothing here was tried with a real program yet. It costs model turns on both plans.
Use an installation of Score for tests with a data folder, a Knowledge folder and a port of its own, and a made-up project.

| Try with each program | What should be seen | If not |
|---|---|---|
| "Remember that this project uses tabs" in a new chat | One step "Remembers: …", no card, the line in Knowledge › Memory › the agent › About its work | No tool: look at the log for `mcp-memory`; the pipe may be read in another way |
| How fast that answer comes | Under a second. After 3 seconds it became a suggestion | The step is told after the call, or (Codex) `item.started` has no `arguments`: `memory/step.ts` |
| Claude Code with many tools, where it looks up tools before it uses them | It finds `remember` from the sentence in its prompt | Say the tool's full name in `OWN_NOTES` |
| The same in a second chat: "What do you know about this project?" | The line, without a tool | |
| "Forget that", then "Read your note Reports" | "Forgets: …", "Looks in its notes for: …" | |
| A refused note (a made-up key) | The step is shown as failed and the program goes on | How it reports `isError` |
| After a web search, then `npm test` without the box: another note each | Suggestions, and the bell | |
| Long work with Claude Code: a note before and after a message written meanwhile | Both are noted | |
| Codex at "read-only" and "workspace-write" | No question and no refusal | `default_tools_approval_mode` |
| An older Claude Code or Codex | As before, without the tool | |
| Two turns in one open chat, the usage of the second | Mostly read from the cache; once after a note with Claude Code it is written anew | |
