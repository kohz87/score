# RT.U1-8: the chat, rebuilt to the prototype (owner's feedback of 22 December)

The owner looked at v2 and said: "the whole thing looks very cramped; not spacious and clean. It still generally shows old layout." They are right. Tasks 1 and 4 put a new frame round the old chat: the old job block, bubbles, cards and weights stayed. This task replaces the look INSIDE the chat and the chat list. `docs/design/v2/prototype` (chat.js, style.css) is binding; where it and today differ, the prototype wins, also for the look of approval cards. This replaces "Contradictions" 2 in the overview.

## What is wrong, measured at 1440 and 2300px
| Today | Must be |
|---|---|
| Chat names 15px bold; section names bold capitals; the search box pushes the list down | 14px weight 400 names (500 for the open or unread chat), rows 44px, "Rooms" and "Direct" 12px weight 500 in sentence case, 32px between the two sections |
| "needs you" as a white bold pill on up to four rows at once, beside a pink count | one small amber "you" tag (prototype `.tag`), the unread count as quiet grey text; the name gets the space and is not cut for names of 16 letters |
| Job block 108px tall: JOB, title, status, "+1 more open", a white "Needs you" button, Stop job, ⋯ | one line of 56px without a filled box: status dot, title 14px 600, status 13px muted, "+1 more" as quiet text, then "Stop job" as a quiet outline button and ⋯. No "Needs you" button while the card is in view; when it is out of view, a small amber "Show what waits" link |
| Name above the message, a bubble under it, the avatar beside the bubble's foot; a time on every message | avatar 22px at the first line, then name (600, agent colour) and text in one column, no bubble for agents, 16px text with line height 1.65. The person's own message keeps a bubble at the right. Time shows on hover and keyboard focus and stays readable to screen readers |
| "Waiting in Needs you" bubble directly above the very card | not drawn when the card follows |
| Approval cards white, 640px wide, indented, heavy black buttons | prototype card: full column width, dark amber ground, thin amber edge, "builder needs you · Command" in amber, the command in its own dark box, reason in muted text, a filled amber main button and quiet outlines. The same family for questions, exchanges, run and report-back cards. In the light look the same idea on a pale amber ground |
| Topic line with a big round ⋯ between two rules | 12px muted text on a hairline; its ⋯ appears on hover and focus, always on touch |
| Fade over the cards under the job block | none: the line has a solid ground and a hairline |
| Message box: one line and a round button; a mono line under it with five facts | prototype box: a first row (who gets it), the text with two rows of height, a last row with + at the left and send at the right; under it one line of at most three quiet facts (agent and model, context %, cost when known). Subagents and the rest live in the panel |
| Head: name chips with borders, ⋯, a filled "Chat info" | prototype head, with chips with 18px marks, quiet icon buttons |

## Space (the owner said it twice: "the spacing is lacking, it shouldn't be so cramped")
Here the prototype is the LEAST, not the target: be roomier than it. When in doubt, more room and fewer things.
Spacing comes only from one scale, as tokens for the whole v2 shell: 4, 8, 12, 16, 24, 32, 48.

| Where | At 1181px and wider | 601 to 1180px | Phone |
|---|---|---|---|
| Rail | 88px wide, items 56px high, 8px apart | 76px, 52px | bottom bar as today |
| Chat list | 280px wide, 20px side room, rows 44px, 4px apart, 32px between sections | hidden, as today | hidden |
| Head | 80px, 32px side room | 72px, 24px | 60px, 16px |
| Chat column | 860px, at least 40px side room, 32px above the first block | full width less 24px | less 16px |
| Between two people's blocks | 32px | 28px | 24px |
| Name line to its text, step to step | 8px | 8px | 8px |
| Cards | 20px 24px inside, 20px apart, 16px between text and buttons | the same | 16px inside |
| Buttons | 40px high, 16px side padding, 12px apart | the same | 44px high |
| Message box | 20px inside, 24px above and below it | 16px | 12px |
| Text | 16px, line height 1.65; quiet facts 13px | 15px | 16px |

The panel beside the chat must never push the column under 640px: below that the panel opens over the chat instead of beside it.
Everything in the column shares both edges. Never more than one filled button per card and none in the head or the job line. No text in capitals. Weight 700 only for the chat title. If something is not in the prototype and not needed to act now, move it to the panel or its ⋯ menu; list what you moved.
The rail, the list and the tokens apply to every page; the insides of the other pages (Tasks, Workflows, Needs you, Reports, Connectors) get the same scale in the next task, so make the tokens reusable and named in one file.

## Must hold
Everything a person can do today can still be done, by mouse, touch and keyboard, and takes at most one more step. Protected cards keep their protection: the sanitiser's list, the hostile-theme specs, focus, announcements, 44px touch targets on coarse pointers, 4.5:1 text and 3:1 edges in both looks. Their look changes in `protected.css` as an addition for the shell's own look; no guard rule is weakened and no protection assertion is dropped. Agent marks keep colour and shape. Phone (390) and 1000px follow the same rules.
