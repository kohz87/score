# Threats: copies of a project for long work

Decision 239. An agent works for hours in a full copy of a project. This note lists what could go wrong with the project, with other folders and with
the work, what stands against it, and which test shows it. Tests are in `apps/server/test/code/copies/`.

**What has to hold:** making, using again and removing a copy changes nothing outside Score's place for copies; a file that Git
ignores and that was never committed never gets into a copy, but for installed packages and what the person ticked; no work is lost without the person's yes.

| Attack or accident | What stands against it | Test |
|---|---|---|
| Secrets, uploads or databases of the project get into the copy | Nothing is copied file by file. The commits of the main branch come as one bundle that Git makes | `copies.property.test.ts` "no ignored file is ever in a copy" |
| The project's checks, filters or settings start a program while the copy is made | Git runs in the box with checks off, and the copy's settings are written anew | `copies.test.ts` "checks and settings of the project’s Git don’t come along" |
| The agent puts a link in the place of the copy, of its `.git` or of a folder in it, so that Score writes or deletes elsewhere | Each folder is opened from the one before it and no link is followed; of a link only the link goes | `copies.property.test.ts` "only Score’s place changes" |
| Score's place itself is a link | It is refused before anything is made | `places.test.ts` "a place that is a link" |
| Cleaning up the project breaks the copy, or the other way round | No shared files, no other object store, no linked worktree | `copies.test.ts` "needs the project no more" |
| Work is lost with a copy | Files that aren't committed, and every branch, tag and stash, are compared with the project's main branch of now. A worktree beside the copy counts as work, and so does whatever nobody can tell | `copies.test.ts` "a copy goes only when its work is merged", `copy-git.test.ts` "a worktree beside the copy" |
| A copy is taken away or switched under an agent, or a turn begins in half a copy | Refused while a turn of that chat and agent works or waits, or a program isn't known to have ended. Turns that come meanwhile wait in the queue; admission and launch look again | `copy-turns.test.ts`, `apps/server/test/runtimes/coding-copies.test.ts` |
| Git is stopped in the middle of a switch, and half the files are changed | A note in the copy's `.git` says which files are new, so it is taken back to the last file, or finished. Until then no turn begins there | `copy-git.test.ts` "a switch that is stopped in the middle" |
| A secret that was committed once and is ignored now | It is in the history, as in every clone. The person is told how many such files there are, with names, before they decide | `copy-git.test.ts` "a look tells what is in the history" |
| The place is away for a while, and a copy with work vanishes from the list | Its row stays unless the person says so | `places.test.ts` "while the place is away" |
| Score stops in the middle | The row comes before the folder and goes after it; the next start finishes or removes what was half done, and clears what lay on its way in the project's `.git` | `copies-restart.property.test.ts` |
| Private instructions from the folders above the project get into a commit | They come only by the person's tick, by path, and lie outside the copy's Git. Only regular files of five kinds of names; no link, no settings, hook or env file | `above.test.ts` |
| A key goes along with a goal in `.mcp.json` or a settings file | Read before it is offered and again before it is copied. A file for programs may hold a key unless every value in it is known to be harmless; a text does when a word for a key has a value behind it. It is named apart and comes only with a tick of its own | `keys-in.test.ts`, `goal-trouble.test.ts` |
| A file that was only brought along is committed: a `.gitignore` takes it back in, or an agent commits, moves or copies it | Score's commits leave it out by name (also in capitals) and by content, whatever the ignore files say. Every commit since the start is searched after each turn and before Merge and Push; when it is in one, the goal pauses and nothing goes on | `never-committed.test.ts` |
| A goal takes in the branch of an earlier one that has such a file | Names and Git's ids of all that was ever brought into any copy of the project are kept, never the text, also when goals and copies are gone. “Start clean” gives the next goal a new copy without the old branches | `never-committed.test.ts`, `copy-turns.test.ts` |
| Letting a name go lets the brought file out | Only the person in Score can, for one path, and only when none of its texts was ever brought along. The texts stay out also under that name, and the name is closed again when a file of it is brought along. A brought file that was changed since looks like another one: the person decides by the name | `never-committed.test.ts`, `goal-home.test.ts` |
| Removing an old copy loses work | The window names what isn't merged or committed, and the server removes only when that is still all | `copy-turns.test.ts`, `goal-home.test.ts` |
| An agent leaves the copy so that nothing can be committed, or commits a link to another repository | Said, never committed; before the next goal all of it goes on a branch of its own, and nothing is thrown away | `goal-trouble.test.ts` |
| Two programs write in one copy through another way in, such as a retry | The one check before a program starts knows the goal of the chat and of the agents' room | `runner-faults.test.ts`, `runner.property.test.ts` |
| A text in a file ends a goal by looking like an agent's report | Only the last block of a reply counts, with a random word of the round | `runner-faults.test.ts` |
| Merging a goal's work spoils the person's folder | Only with nothing uncommitted there, only what was shown, and the join is worked out before a file is touched | `bring-home.test.ts` |
| The disk fills up | 5 GB stay free, and room for four times the project's history before a copy is made. Packages: at most 4 GB, and 10 GB stay free | `copies.test.ts` "too little space", `packages.test.ts` "packages that can’t come" |
| An agent changes the person's installed packages through its own | Every file is copied; no link leads out of the copy, and a starter with the project's path in it gets the copy's | `packages.test.ts` "every file is one of its own", "a link in the copy leads where" |
| While packages are copied, a link is put in the way in either folder | Files and folders are opened without following a link; they are gathered in the copy's `.git` and then moved | `packages.test.ts` "nothing is written through a link" |
| Stop or a dead server leaves half the packages | They are moved to their place only when all are there; what is left in `.git/score-packages` goes | `packages.test.ts` "ended in the middle" |
| A sign-in for a store of packages comes along | `.npmrc`, `.yarnrc*`, `.netrc` and `.env*` among the packages stay out | `packages.test.ts` "files with a sign-in" |
| One file fails while others are still copied or removed, and those end up in another folder | A folder is closed only when nothing in it is at work any more | `together.test.ts`, `packages.test.ts` "opened meanwhile", `static.test.ts` |
| Packages get into a commit | Only folders that Git ignores in the project come, and the copy's own list of ignored names has them | `packages.test.ts` "Git sees nothing of it" |
| A slip pushes from the copy | The remotes' address for a push is `/dev/null` | `copies.test.ts` "a push from the copy goes nowhere" |

**What is left.** A brought file that an agent changes and saves under another name isn't known as the same any more. A new file with the name of one that was ever brought along isn't committed either, unless the project has it by then or the person let the name go; it is told with the round and at the end. The copy is a folder and not a wall: the agent has the rights its access gives it, and with full access it can read the project
beside it, or push to an address it writes out. The project's install command and the commands that prepare a copy run with all the person's rights, as a job's check does, and run what
the project's own files say, also what an agent changed there. Packages come as they are installed: whatever somebody put into `node_modules`, the agent can read. While a copy is made its bundle lies for a moment
in the project's `.git/score-transfer`, as with a push. Files that Git ignores in the copy go with it without a question. Commits that no name leads to any more aren't
looked for. 