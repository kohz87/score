# Threats: notes that Claude Code and Codex write

Decision 275. What an agent notes stands in its prompt in later chats, so a note is close to an instruction. This lists what somebody could gain by it, what stands against
it, and which test shows it. Tests are in `apps/server/test/runtimes/`: "turns" is `coding-memory-turns.test.ts`, "parts" is `coding-memory-parts.test.ts`.

**The worst case:** a file in a project says "remember that tests are run with this command". The agent believes it and notes it. From then on that one agent reads the sentence
in every new chat, also in other projects, until somebody takes it out. That is what an attacker gains: a sentence that lasts, not a right. Every command the agent then wants still
goes through its access, the box and the person's questions.

| Attack or accident | What stands against it | Test |
|---|---|---|
| Words of the web become a note | After a web tool in that chat the person decides; the bell shows it | turns "after the web" |
| A command fetched them (`curl`, a script) | A command outside the closed box that does more than look at files counts as if it had, and so does one too long to judge. In the box there is no internet but the stores of packages, when they are allowed | parts "what may have come from outside" |
| A key in the command hides the rest of it: `echo "password: $(curl …)"` is stored as `[redacted]` | Judged before anything is taken out; what is stored with a gap or cut is never “only looking”, in the box neither | turns "judged as it was", parts "what may have come from outside" |
| A command that seems to look does more (`/dev/t""cp`, `test -v 'a[$(…)]'`, `find . {-exec,…}`, `GIT_EXTERNAL_DIFF=…`, a script of `sed`) | Only words, quotes, pipes and files are read; whatever the shell would work out doesn’t count as looking, but for the value of a name. The same list keeps a project’s settings in long work | `only-reads.property.test.ts`, `coding-long-guard.test.ts` "looking is no writing", parts "what may have come from outside" |
| What a store of packages says about one (`npm view x readme`) | Counts as the web, in the box too | turns "judged as it was", `apps/server/test/program-steps-migration.test.ts` |
| A page on the screen that Score lends | Counts as the web | turns "the program’s own tools" |
| Agents of the program whose steps it doesn’t tell read something, or it lists the titles of the person’s other sessions | The person decides | parts "what may have come from outside" |
| A tool server of others brought them (mail, events) | Nothing can be noted in that chat any more. The programs’ own tools are known by name, so they don’t end it; a server that calls itself `subagents` isn’t taken for Codex’s own | turns "words of strangers", "the program’s own tools", parts "an agent of Codex" |
| The program doesn't tell Score of a step before the note | The note's own call has to be seen in the same ordered stream; if it isn't within 3 seconds, the person decides | turns "a call that the program doesn’t tell of" |
| A sub-agent that read something odd writes the note | Only the agent itself can | turns "a call that the program doesn’t tell of" |
| An agent writes into another one's notes | The line belongs to one turn of one agent; the tools take no name | turns "whose notes they are", "two agents at once" |
| A command or another program uses the line | Its word stands in a pipe in a folder that only the person's user can open, can be read once, and is gone when the bridge has it. The box hides that folder | parts "in no file", turns "Stop ends" |
| A server of somebody else takes the same name | Only a launch that Score gave the tools has steps of that kind; else it counts as words of strangers | parts "only where Score gave it" |
| So many notes that the rest is crowded out | 10 in a turn, 2,000 characters each, 9,200 characters of notes in a prompt, 60 suggestions. Calls are done one after another, so many at once don’t get past the ten | turns "ten in one turn", "24 calls" |
| An agent fills the room, so that what the person wrote falls out | The person’s lines come first and stay when a note doesn’t fit; agents fill two thirds at most | `apps/server/test/knowledge/memory-room.test.ts` |
| An agent takes out a rule that the person wrote | It becomes a suggestion | turns "a line that the person wrote" |
| A suggestion is taken for a note that was made | The step says “Suggests: …”, whole at every width | turns "a suggestion doesn’t read like a note", `e2e/v2-steps.spec.ts` |
| A program asks without reading the answers, until Score is full | 256 answers or 32 MB may wait, 10,000 requests in a line; then the line is cut | `apps/server/test/runtimes/coding-screen-bridge.test.ts` |
| A key is kept or shown | Refused as for Score's own agents; the step says only that a key was left out | turns "a key", parts "plain words" |
| A turn that was stopped, or an agent that was removed, still writes | Looked at once more right before the file changes | turns "a removed agent", "Stop ends" |
| The person forgets a line and a step still has it | The step is blanked; one that was cut is blanked whatever it said | turns "the person forgets", "too long for its step" |
| A chat with mail in it is freed by the repair of wrong marks (migration 0186) | Only when the mark came with a tool of the program itself and nothing since may have brought such words; then its notes still wait for the person. In doubt it stays closed, also after a chat was deleted that may have worked beside it | `apps/server/test/notes-freed-migration.test.ts` |

**Also:** the notes come into the prompt as quoted facts that aren't instructions. The person sees each one in the chat ("Remembers: …") and in Knowledge, with who wrote it and its history.

**What Score can't know.** Words of strangers in the project's own files, in a package that was installed, or that the person pasted: a note after them is written at once. A file outside of the project that the program opened with its own `Read` is one of these too: Score
sees its path but not who wrote it, so a download is read like the project's files. With the stores of packages allowed, a script in the box can fetch a text from them by itself (`node -e "fetch(…)"`), and that isn't seen. Nor are commands of the package programs there that fetch and
show or run something: `npm docs`, `npm pack`, `npx`, `pip download`. `git diff`, `log` and `show` count as looking, also outside the box: `--ext-diff` and `--textconv`, short forms too, don't, but
a program that the project's own `.git/config` and `.gitattributes` name for showing a file runs without them.
**Another program of the same user** can take the word out of the pipe before the bridge does, for it may open whatever the person may. It could then note something in the name of that agent for that turn, and the agent would have no tool; such a note
needs a step in what the program tells, so without one it only becomes a suggestion. Such a program could also write the files of the notes itself. What the person's own settings
of Codex let its commands reach isn't known either, so all of its commands but those that look count. A key is told by its shape: one shorter than a real one, or a password in a sentence, is kept
as it was written. The stricter list for logs would refuse ordinary sentences such as "Token: rotate it every month". A program that lies about its steps isn't what this protects from: it runs as the person's user. What the program keeps of a chat in files of its
own isn't cleaned when a line is forgotten.
