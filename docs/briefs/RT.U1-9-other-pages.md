# RT.U1-9: the roomy look on every other page

Decision 196: the owner found v2 "very cramped; not spacious and clean". RT.U1-8 rebuilt the chat; this task gives every
other page the same room. Looks only: no route, data or behaviour.

## Rules
- Spacing comes from `space.css` (`--s1` to `--s7`), corners from `--r-card` (16px) and `--r-in` (12px). Each step carries
  the Customizer's density, each corner its radius.
- `bold-page.css` holds what pages share, is loaded first, and is the only place for it (`bold-page.test.ts`).
- A title is 28px, one line of a button's height, centred on the line the chat's head is centred on (`--page-top`).
- Pages: one 1200px column with 40px side room (24px, 16px on a phone); Needs you and a Settings section 860px; Workflows,
  Knowledge and the Customizer use the whole width.
- Cards: 20px 24px inside, 20px apart; page parts 24px apart. Card titles 16px in Settings, 18px elsewhere, weight 600. No capitals.
- Buttons 40px, 44px for a finger. Weight 700 only for page titles and large figures.
- What waits for the person is amber, as in the chat.

## Kept different from the prototype
- Tasks has five columns and an agent filter; Workflows keeps its card library; Agents keep their marks.
- New parts of Agents and Settings are U1-7 and R2-13. The approval on an agent's screen keeps its light protected card.
