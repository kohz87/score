# The size of a chat and shortening it: what the real Claude Code does

Tried on 31 December 2026 with Claude Code 2.1.358 and `claude-haiku-5-5` in a made-up folder, started with the arguments of Score's
driver. It cost 2.82 dollars at list prices, over the limit of 1 dollar that was set: two long chats were filled at the same time
without a look at the use in between. Fill one chat at a time, and look after each turn.

| Question | What happened |
|---|---|
| It shortens by itself in the middle of a turn | `system/status` "compacting", `system/status` with `compact_result: success`, `system/compact_boundary` (`trigger: auto`, `pre_tokens`, `post_tokens`), the summary as a `user` record with `isSynthetic: true`, then the next message. Three times in one turn, and the turn answered rightly |
| The size right after | The next message's usage: 17,781, 18,000 and 18,596. `post_tokens` said about 8,000: it isn't the size |
| `/compact` with words | As the prompt of a start with `--resume`: `trigger: manual`, the summary, a `result` without text and with zeros as usage, and the totals of the session. The session keeps its id |
| A chat that is too short | `compact_result: failed`, `compact_error: "Not enough messages to compact."` A chat of 7,400 tokens was compacted |
| `/context` | Free, about a second: the size after compacting without a message |
| Where it happens | 33,000 before the number: `--autocompact 100000` (the smallest) at 67,000. With 400,000 it had 374,567 and 371,319 when it did; without the flag 375,795 and 372,708. So 400,000 is this model's own point |

**Not seen:** a refusal of the model to sum up; Stop in the middle of it; `/compact` as a message in long work with this version of the
arguments (the older recording `long-work/commands.jsonl` has it); any other model, and a model that holds less than 400,000, where the
number is cut to what it holds by the documentation. Score's compacting only looks, so its list of tools differs from the turn before, and
the program probably reads the chat without its cache: the cost of that wasn't measured.

Recordings, without paths and account: `apps/server/test/fixtures/coding/context/`.
