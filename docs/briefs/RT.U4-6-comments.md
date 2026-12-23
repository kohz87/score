# RT.U4-6 - Comments on lines, who is in a file, Review

Read `RT.U4-0-overview.md` first, then `domain/exchanges/workbench-replay.ts` (how comments move) and `domain/watch-read.ts`. **Goal:** what the person writes on a line reaches the agent, its answer comes back to that line, and Review is work in a chat like any other.
**Size 2 h. Review: full** (stored data). Starts after 1. Beside 2, 3 and 4. Paths are under `apps/server/src/`.

## Part A: new files

**1. `code/comments.ts`**, with `comment-place.ts` (pure).
- A comment keeps folder, path, line and the **text of the line** with two lines before and after. When the file changes: the same text nearest to the old place is `moved`; not found: `gone`, and it stays under the file with its old line. Never on another line without the word "moved".
- **It reaches the agent as a message** in the Direct chat: "Comment on `src/rooms/feed.ts`, line 5: … The line: `…`". For an agent's folder that agent; for a project the person chooses among its agents, the last one first. It goes out once, with the comment's id as its idempotency key; the agent works: into the line, as every message.
- The agent's answer to that message appears under the line as its comment (`answerTo`), at most 2,000 characters with a link to the chat. The answer comes from the run that this message started, never from a guess at the text.
- "Resolve" by the person. A comment without "Send" is a note only for the person.

**2. `code/presence.ts`**: `whoIsIn(folderKey, now)`: from `editor` frames of the last 2 minutes of runs that are active, `{ agentId, path, line }`. A run that ended: gone at once. The line is that of the last change; not known: no line is shown, none is made up.

**3. `code/reviews.ts`**: "Ask reviewer" for a branch.
- Makes an ordinary message in the reviewer's Direct chat, naming folder, branch, base and commit id, with the unified diff attached as a file (at most 1 MB; more: the list of files and "read them in the folder").
- State from the run: asked, reading, answered, failed. Its findings `path:line: text`, when the answer has such lines, become comments by `reviewer`; the rest stays in the chat.
- The branch has moved on since: "reviewed at 4f2a91c, 2 commits ago."

**4. `http/code-comments.ts`**: the routes for all three.

## Part B: edit
`domain/watch-read.ts`: one question, `editorFramesSince(folder, time)`.

## Tests (`apps/server/test/code/{comments,presence,reviews}*.test.ts`)
- **Property:** random edits of a file: a comment is on the same text, or says `gone`; it is never silently on another line.
- **Property:** lost answers, double clicks and restarts: one comment is one message to the agent.
- Frames of a removed agent, of a run that crashed, with a path outside: nobody is shown.
- A comment whose text holds orders or marks for the agent: sent as the person's text, and the line's text as a quoted block that can't end itself.
- An answer that names lines that don't exist or files outside: stays in the chat only.
- A deleted chat: comments stay.

## Invariants
`U4-6a`: a comment reaches its agent once (PROPERTY-TESTED). `U4-6b`: a comment never moves to other text without saying so (PROPERTY-TESTED). `U4-6c`: "is in this file" is only shown for a run that is active (PROPERTY-TESTED).

## Bugs that could come back
A draft sent into another conversation (`fixed-bugs-1` #28); guarded reads (NEW U1-14c).

## Out of scope
Seeing an agent's cursor move live, comments by several people, reviews on GitHub.

**Done when** a comment goes to a scripted agent and its answer stands under the line, after the file changed above it.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
