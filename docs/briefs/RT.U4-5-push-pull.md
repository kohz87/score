# RT.U4-5 - Push and pull through a clean copy

Read `RT.U4-0-overview.md` first, then `RT.U4-3` and `RT.U4-4`. **Goal:** the only place where the person's Git sign-in meets work of agents, made so that the work can't touch the sign-in.
**Size 2.5 h. The lead. Review: full** (keys and network), alone. Starts after 3 and 4. New files under `apps/server/src/code/remote/`.

## The way of a push
1. The person presses Push. In the box: the branch's id and the remote's address as text.
2. In the box: `git bundle create` of the new commits into `.git/score-transfer/<random>`. Score opens it as `workspace/` opens files (no links), copies it (at most 500 MB) into its own folder and removes it there.
3. In the **clean copy** (`$SCORE_HOME/code/<folder key>.git`, bare, 0700): fetch from that file with `transfer.fsckObjects=true`. The id must be the one of step 1.
4. The card is made **from the clean copy**, not from what the folder says: address, branch, the ids and first lines of the commits, how many files, and what the search for keys found. Then the ask of task 3.
5. After "Allow": `git push --porcelain <address> <id>:refs/heads/<branch>` in the clean copy. Not a word of force. The result is shown in Git's words, cleaned.
6. In the box: the folder's `refs/remotes/<remote>/<branch>` is set, so "commits to push" is 0.

**Pull:** ask with address and branch; fetch into the clean copy; a bundle back into the folder; in the box `merge --ff-only`. Both sides changed: "Both sides changed. Ask builder to bring them together", and nothing is touched.

## Files
- **`clean-copy.ts`**: makes the repository; its `config` is written anew by Score before each use; no `hooks` folder, no `alternates`, no working tree.
- **`remote-git.ts`**, the one new file that may start a process: `git` with an argument list and an environment made from nothing: `HOME`, `PATH`, `SSH_AUTH_SOCK`, `LANG`, `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS=/bin/false`, `-c http.followRedirects=false`, `-c submodule.recurse=false`, `-c push.recurseSubmodules=no`, `-c core.hooksPath=/dev/null`. SSH with `BatchMode=yes` and the known hosts as they are: an unknown host is a sentence, never a yes. 2 minutes, then the whole process group ends.
- The person's own global Git settings stay in force, because their sign-in is set there. 
  - **Two kinds of call, never mixed** (measured, Git 2.53: with only `https:ssh` allowed, Git refuses a bundle, "transport 'file' not allowed"). *Taking over a bundle:* `GIT_ALLOW_PROTOCOL=file`, an empty `HOME`, `GIT_CONFIG_GLOBAL=/dev/null`, no `SSH_AUTH_SOCK`. *Network:* `GIT_ALLOW_PROTOCOL=https:ssh`, with the sign-in.
  - The person's own settings may rewrite an address (`insteadOf`). So the card shows what `git ls-remote --get-url` says in the clean copy, which is where the push really goes.
- **Score never opens the person's Git settings, nor a key, nor asks Git for a password.** Needs a password by hand: "Sign in to Git in your own terminal once, then press Push again."
- **`address.ts`**, pure: `https://host/path` or `ssh`/`git@host:path`. Refused: a leading `-`, a user with a password in it, spaces and control characters, `file:`, `ext:`, other forms. A new or changed address is said on the card in a line of its own: "This address is new for this folder."
- **`find-keys.ts`**: the patterns of Score's redaction and the secret names of `policy.ts` over the new commits (at most 50 MB; more: "Not all of it was searched"). It shows file and line, never the text found.

## Tests (`apps/server/test/code/remote/*.test.ts`), on repositories in the test's folder; for the network call `file` is allowed only through a parameter the server never sets (static check)
- **Traps:** a folder with every setting and hook of task 4's list, `insteadOf`, `pushurl`, `alternates`, `.gitmodules` with bad names: no mark file, and the pushed address is the card's.
- **Property:** the folder changes at any moment between press and push: what arrives is what the card said, or nothing.
- **Property:** random addresses: what is allowed has a host and one of two forms.
- The remote is ahead; refuses; hangs; answers with 10 MB and control codes; redirects elsewhere.
- Bundle: broken, too large, replaced by a link, with an object whose path is `.git/config`.
- A restart in each step: the ask is spent or closed, never open and half done; a push whose end isn't known says "Look at the remote before you push again."

## Invariants
`U4-5a`: a push needs one fresh answer of a person (PROVEN (database), with U4-1b). `U4-5b`: address, branch and id pushed are those on the card (PROPERTY-TESTED). `U4-5c`: no setting, hook or file of the folder is read by the Git that has the sign-in (PROPERTY-TESTED with the traps). `U4-5d`: Score starts this Git in one file (PROVEN (static check)).

## What stays open, said plainly
An agent with a shell of its own on this computer (Hermes, Codex without a sandbox) could change the person's global Git settings already today. U4 neither opens nor closes that. It goes into the ledger as COUNTEREXAMPLE (OPEN).

## Out of scope
Force, tags, creating remotes, pull requests, large files (LFS: said on the card).

**Done when** the traps leave no mark and the push property holds.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
