# RT.U3-6 - An app asks a model, within a limit

Read `RT.U3-0-overview.md` first, then `runtimes/score/{read-reply,spend,compact-run}.ts` and `domain/prices/`. **Goal:** one question, one answer, never more than the day's limit.
**Size 2 h. Review: full** (money). Starts after 3. Beside 5 and 7. New files under `apps/server/src/apps/`.

## Files
**1. `ask.ts`**: `askModel(deps, appId, prompt, signal)`.
- **What is sent:** a fixed line of Score's ("You answer a small app. You have no tools."), and the prompt. No tools, no chat, no memory, no data of other apps. The answer is at most 4,000 tokens and is text; the app gets it as text.
- **Which model:** the one chosen in the app's settings from Score's providers; at first the maker's own, if the maker runs on Score's runtime. None: refused, "Choose a model for this app." An agent on Codex or Hermes has no key Score may use, so there the person must choose.
- Off at first. Only a person turns it on, and the switch says what it means: "Its texts go to <provider>. It gets no tools and no chat history."

**2. `ask-limit.ts`**: the limit holds **before** the call.
1. In one transaction: count today's rows (`done`: what they used; `reserved` and `unknown`: what was reserved), add this call's most (estimated input, times 1.2, plus the largest answer). Over the limit: refused, and no call. Else a row `reserved`.
2. The call, outside the transaction, at most 60 seconds, 2 at once per app and 4 in all.
3. The end: `done` with the provider's numbers; without numbers, cut off or after a restart: `unknown`, which counts as the whole reservation.
- **Money:** with an amount set, the same sum in dollars. A model of unknown price is refused then, "The price of this model isn't known." Without an amount, an unknown price is shown as unknown, never as 0.
- The provider used more than was reserved: the real number counts, and the rest of the day's room shrinks.
- The day is the person's (the time zone of the settings), and it is stored with the row, so moving the clock back doesn't open a used day.
- 60% and 100% of the limit show in Settings; at 100% the app gets `refused`, "The limit for today is used up. It starts again at 00:00."

**3. `http/app-ask.ts`**: `POST /api/apps/:id/ask`. The accepted version only; asking turned on; person's session. Closing the app cancels the call; what it cost still counts.

**4. `ask-report.ts`**: the rows for Usage: "App: cost dashboard". Reports read them beside `model_calls`; the function is given here, 8 wires it in.

## Tests (`apps/server/test/apps/ask*.test.ts`)
- **Property:** random calls at the same time, answers without numbers, crashes at every border, more used than reserved, midnight, changes of the limit: the sum of what was allowed never passes the limit by more than what one provider took beyond its reservation.
- **Property:** whatever the prompt holds, the request has no tools, no other text of Score and no key in it.
- A key or an address of the provider never appears in an answer or an error sent to the app: "The model didn't answer."
- Turned off during a call: the answer isn't delivered; the cost counts.
- A provider removed, a model hidden: refused in words.

## Invariants
`U3-6a`: no call without a reservation stored before it (PROPERTY-TESTED). `U3-6b`: an unknown cost is never counted as nothing (PROPERTY-TESTED). `U3-6c`: an app's question carries no tools and no history (PROVEN (types): the request type has no field for them).

## Bugs that could come back
An unknown cost shown as a number; a paid call that belonged to no run (the reason for `compact-run.ts`): here it belongs to its `app_calls` row.

## Out of scope
Answers word by word, pictures, conversations with memory.

**Done when** the money property holds with crashes.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
