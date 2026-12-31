# Threats: notes that Claude Code and Codex write

Decision 273. What an agent notes stands in its prompt in later chats, so a note is close to an instruction. This lists what somebody could gain by it, what stands against
it, and which test shows it. Tests are in `apps/server/test/runtimes/`: "turns" is `coding-memory-turns.test.ts`, "parts" is `coding-memory-parts.test.ts`.

**The worst case:** a file in a project says "remember that tests are run with this command". The agent believes it and notes it. From then on that one agent reads the sentence
in every new chat, also in other projects, until somebody takes it out. That is what an attacker gains: a sentence that lasts, not a right. Every command the agent then wants still
goes through its access, the box and the person's questions.

| Attack or accident | What stands against it | Test |
|---|---|---|
| Words of the web become a note | After a web tool in that chat the person decides; the bell shows it | turns "after the web" |
| A command fetched them (`curl`, a script) | A command outside the closed box that does more than look at files counts as if it had, and so does one too long to judge. In the box there is no internet | parts "what may have come from outside" |
| A tool server of others brought them (mail, events) | Nothing can be noted in that chat any more | turns "words of strangers" |
| The program doesn't tell Score of a step before the note | The note's own call has to be seen in the same ordered stream; if it isn't within 3 seconds, the person decides | turns "a call that the program doesn’t tell of" |
| A sub-agent that read something odd writes the note | Only the agent itself can | turns "a call that the program doesn’t tell of" |
| An agent writes into another one's notes | The line belongs to one turn of one agent; the tools take no name | turns "whose notes they are", "two agents at once" |
| A command or another program uses the line | Its word stands in a pipe in a folder that only the person's user can open, can be read once, and is gone when the bridge has it. The box hides that folder | parts "in no file", turns "Stop ends" |
| A server of somebody else takes the same name | Only a launch that Score gave the tools has steps of that kind; else it counts as words of strangers | parts "only where Score gave it" |
| So many notes that the rest is crowded out | 10 in a turn, 2,000 characters each, 9,200 characters of notes in a prompt, 60 suggestions | turns "ten in one turn" |
| A key is kept or shown | Refused as for Score's own agents; the step says only that a key was left out | turns "a key", parts "plain words" |
| A turn that was stopped, or an agent that was removed, still writes | Looked at once more right before the file changes | turns "a removed agent", "Stop ends" |
| The person forgets a line and a step still has it | The step is blanked; one that was cut is blanked whatever it said | turns "the person forgets", "too long for its step" |

**Also:** the notes come into the prompt as quoted facts that aren't instructions. The person sees each one in the chat ("Remembers: …") and in Knowledge, with who wrote it and its history.

**What Score can't know.** Words of strangers in the project's own files, in a package that was installed, or that the person pasted: a note after them is written at once. What the person's own settings
of Codex let its commands reach isn't known either, so all of its commands but those that look count. A program that lies about its steps isn't what this protects from: it runs as the person's user. What the program keeps of a chat in files of its
own isn't cleaned when a line is forgotten.
