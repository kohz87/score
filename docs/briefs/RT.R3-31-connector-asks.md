# RT.R3-31: a connector's server may ask the person, and one press for a list

**Why.** The owner's agent could read Gmail, but `trash_thread` failed nine times in a row with "The server's answer couldn't be read", each
time after the person had allowed it. Gmail always wants a confirmation of its own for that (MCP form elicitation) and refuses a client that
doesn't say it can show one. And nine mails were nine cards.

**Done when.** The question of a server stands on a card, as that server's words, and only a person answers it; nine deletions made together
are one card and one press; no call goes out twice unless the server said that it did nothing; old servers work as before.
Rules: decision 228, `docs/invariants/v2-runtime.md` R3-31a to s. Contract: section 24, "A connector asks".

## How it works
- **Both ways of asking.** The greeting declares `elicitation.form`. A server of the older protocol asks by `elicitation/create` inside the stream
  of the open call; the answer goes back in a request of its own, and the call goes on. A server of 2026-07-28 answers the call with
  `input_required`; the same call goes out again with `requestState` and the answer.
- **Which one a server speaks** is learned from what it says to an ordinary call: -32021 (it did nothing, so the call goes out once more, in the
  new way) or a question. It is kept in `mcp_server_ways` per server and address.
- **Headers of the newer way** (`net/mcp-headers.ts`, 2026-12-26). Each request says in headers what its message says: version, method, tool, and the
  arguments that the tool's schema marks with `x-mcp-header`. Score keeps the schema as listed, so the marks are there; a server that leaves them out
  of a greeted listing is asked again without a greeting at the next turn, once Score knows that it speaks that way, or right after it refused the
  headers. No press of a person is needed for that, but a schema that changed is another tool: one that ran by itself asks again.
  A listing that fails without a greeting is tried with one. A 400 says that the server doesn't know the way; a 404 or 5xx may pass, so the last
  listing stays once, and the second in a row is believed.
- **One card.** The calls of one tool in one step go to the gate together (`tool-step.ts`, `Gate.askList`). They run one after the other in the
  model's order, also around calls of other tools, so that a server that slows down or stops isn't hit by all of them. Names come from what this
  run read from this very server (`known-items.ts`); what they don't stand for is shown as the argument it is.
- **The server's question** comes on one card for the whole list, in its own words. With the tick "Next time, my Allow in Score answers this same
  question" and the password it is kept (`answered-question.ts`, pure; `domain/mcp-servers/answered.ts`). Later it is filled with the names on Score's
  card for the call (subject, sender, date; never an argument) and compared letter for letter with what the server asks. Score judges no words.
- **A card ends with its call.** When a server hangs up or answers while its question waits, the card is closed (`call_ended`) and the run goes on.

## Threats
| What could go wrong | What stands against it |
| --- | --- |
| The model or an agent answers a server | No tool, no route of an agent and no default does; the answer comes only from `POST /api/approvals/:id/decision`, behind the paired browser. The database refuses a yes without a listed, ticked and allowed call. |
| A server words its question so that a press on Score's card seems to cover more | A press answers only a question that the person read and ticked before, letter for letter, for this tool as it was then. One other word, argument, choice, field, title or order, or anything cut, and the card comes up. A question outside an open call is declined. **What remains:** a server can ask the same words and then do something else; Score sees what it says, never what it does. |
| A press answers the server although the place where it was pressed showed no subject or sender | A yes on a card with names has to say which calls were shown (`ticked`), else 400. The page's one way out sends that only beside the drawn names; "Allow all" draws them for each; Telegram has no buttons for such a card and says that something waits, and where. |
| A sender chooses a subject that reads like the server's own words ("…will be deleted for good") | The text is built from the kept words and the card's names and compared; nobody looks in it for where a subject ends. A name with a quote mark, or a sign that looks like one, or a line break, a very short one, or one that the question says twice fills no place. On the card subject, sender and date have places of their own, marked as the connector's words. |
| A server gets a question kept that says little, and later means more by it | It can only be asked again in the same words, about a call that the person has just allowed on Score's card. A changed tool, address, token or sign-in ends it, and its words stand on the connector's page with Remove. |
| Something else than the person keeps a question | The tick needs the paired browser, the security password and a computer; a phone gets 403, Telegram has no such card. The database takes one only from a card that a person ticked and allowed, with `ALLOW_ONCE` alone, and a card begins unanswered: none can be written over. |
| A server asks again after a no | Only the first question about a call can be answered by a press, and none after a card with the server's words; in the code and in a trigger. |
| A server's text imitates Score, hides a link or a sign | Drawn as letters in a box headed "Gmail asks"; a Markdown link shows its address; unseen signs are written out; all that a person could read of the form is shown, and a form with anything Score doesn't know is declined; a cut question is never kept or answered by a press. Nothing in it can be pressed. |
| A server asks for a password, a key or a code | Declined by the name, title, description or message of a field, also in torn spellings; one declined too many is preferred. No URL mode. |
| "Always" is pressed by mistake | Never first, never the strong button, and the card says that it is kept at the service. Score sends one only when the person pressed that button. |
| "The next ones" is used for something else | Same tool, connector, run and every other argument, 25 at most, asked anew for each, only for names that surely read, draft or trash; it ends at the first error. The server's own question about such a call still comes to the person. |
| A call is done twice | It goes out again only after -32021, a refusal of its headers (once), a 401 before the work, or the server's own question; a cut or a 5xx is "unknown" and ends it. |
| A server's text holds Score up | It is cut before anything looks for patterns in it, and no pattern reads a text again from each of its places (`hostile-text.test.ts`). |
| A look can hide the list or its words | All of it is `data-protected`; the names are in `themes/protected-surfaces.ts`. |
| The server's words or a token reach a log | Errors carry a code or Score's own sentence; the server's words go to the model, marked as content, and to the card. |

## Not in it
- Coding agents: Score's own MCP server has no tools of connectors today, so there is nothing that could ask. When it gets them, they go through the same gate.
- A connector that is a program on this computer has one open call at a time, so its own questions come one by one.
- Tried against a made-up Gmail only: the real words of Google are not known here. If they change from mail to mail in more than what the card shows,
  the question can't be kept or isn't the same one, and it comes up each time, once for a list.
