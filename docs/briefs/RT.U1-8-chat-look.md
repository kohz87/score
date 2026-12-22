# RT.U1-8: the chat, rebuilt to the prototype (owner's feedback of 22 December)

The owner looked at v2 and said: "the whole thing looks very cramped; not spacious and clean. It still generally shows old layout." They are right. Tasks 1 and 4 put a new frame round the old chat: the old job block, bubbles, cards and weights stayed. This task replaces the look INSIDE the chat and the chat list. `docs/design/v2/prototype` (chat.js, style.css) is binding; where it and today differ, the prototype wins, also for the look of approval cards. This replaces "Contradictions" 2 in the overview.

## What is wrong, measured at 1440 and 2300px
| Today | Must be |
|---|---|
| Chat names 15px bold; section names bold capitals; the search box pushes the list down | 14px weight 400 names (500 for the open or unread chat), rows 40px, "Rooms" and "Direct" 12px weight 500 in sentence case, 24px between the two sections |
| "needs you" as a white bold pill on up to four rows at once, beside a pink count | one small amber "you" tag (prototype `.tag`), the unread count as quiet grey text; the name gets the space and is not cut at 236px for names of 16 letters |
| Job block 108px tall: JOB, title, status, "+1 more open", a white "Needs you" button, Stop job, ⋯ | one line of 44px without a filled box: status dot, title 14px 600, status 13px muted, "+1 more" as quiet text, then "Stop job" as a quiet outline button and ⋯. No "Needs you" button while the card is in view; when it is out of view, a small amber "Show what waits" link |
| Name above the message, a bubble under it, the avatar beside the bubble's foot; a time on every message | avatar 22px at the first line, then name (600, agent colour) and text in one column, no bubble for agents, 15px text with line height 1.6. The person's own message keeps a bubble at the right. Time shows on hover and keyboard focus and stays readable to screen readers |
| "Waiting in Needs you" bubble directly above the very card | not drawn when the card follows |
| Approval cards white, 640px wide, indented, heavy black buttons | prototype card: full column width, dark amber ground, thin amber edge, "builder needs you · Command" in amber, the command in its own dark box, reason in muted text, a filled amber main button and quiet outlines. The same family for questions, exchanges, run and report-back cards. In the light look the same idea on a pale amber ground |
| Topic line with a big round ⋯ between two rules | 12px muted text on a hairline; its ⋯ appears on hover and focus, always on touch |
| Fade over the cards under the job block | none: the line has a solid ground and a hairline |
| Message box: one line and a round button; a mono line under it with five facts | prototype box: a first row (who gets it), the text with two rows of height, a last row with + at the left and send at the right; under it one line of at most three quiet facts (agent and model, context %, cost when known). Subagents and the rest live in the panel |
| Head: name chips with borders, ⋯, a filled "Chat info" | prototype head: 70px, chips with 18px marks, quiet icon buttons |

## Space
Message blocks 24px apart; 12px between a person's name line and what belongs to it; cards 16px inside and 16px apart; the column is 820px, with at least 24px of side room, and everything in it shares both edges. Never more than one filled button in view per card and none in the head or the job line. No text in capitals. Weight 700 only for the chat title. If something is not in the prototype and not needed to act now, move it to the panel or its ⋯ menu; list what you moved.

## Must hold
Everything a person can do today can still be done, by mouse, touch and keyboard, and takes at most one more step. Protected cards keep their protection: the sanitiser's list, the hostile-theme specs, focus, announcements, 44px touch targets on coarse pointers, 4.5:1 text and 3:1 edges in both looks. Their look changes in `protected.css` as an addition for the shell's own look; no guard rule is weakened and no protection assertion is dropped. Agent marks keep colour and shape. Phone (390) and 1000px follow the same rules.
