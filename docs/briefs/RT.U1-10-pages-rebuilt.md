# RT.U1-10: every page laid out as the prototype

The owner looked at the test copy on 2026-12-23: "only chat looks right, the rest of the page are still using old system". RT.U1-9 gave
the other pages new spacing but kept their old layouts. That section, "Kept different from the prototype", is withdrawn. This task
changes the layout itself: what stands where, in which columns, and what is on the page at first sight.

## Rules
- The prototype decides (docs/design/v2/prototype, open it in a browser; its pages have addresses: #tasks, #workflows, #needs-you,
  #knowledge, #screens, #team, #reports, #connectors, #setup). Same regions, same order, same columns, same first-sight content.
- Room comes from RT.U1-8 and U1-9: space.css, bold-page.css, 40px buttons, 44px for a finger. Where the prototype is tighter than that, the
  roomier size wins; the layout is still the prototype's.
- No function that works today is lost. What the prototype doesn't show moves to where it belongs: a "…" menu, a detail, a second tab.
  List each such move in the report. Nothing is drawn that doesn't work: no dead button, no made-up number.
- Protected surfaces, keyboard use, screen readers and both themes stay as AGENTS.md says. Agents keep their own marks in place of the
  plain dots.
- Words: no "Hermes" where the sentence is true of every agent.
- Done means: pictures of the prototype's page and of Score's page in the same state, looked at side by side at 1440 and 2300 px, and
  Score's at 1000 and 390 px, dark and light, with real-looking content in it (not an empty page). Every difference left is named with its
  reason.

## Parts
- **A. Tasks and Agents.** Tasks: To do, Doing, Needs you, Done, four equal columns in the 1200px frame; "In review" shows in Doing with a chip;
  the title left, "+ New task" right, one line below; cards with mark, title, "agent · due", a status choice and "Open chat"; drag; the filter by
  agent is one small choice beside the title, not a row. Done shows the newest and "Show more". Agents: compact cards (mark, name, role; state and
  engine; model; tasks, failed, tokens), the whole card opens the agent; Message and Pause everyone keep a place that doesn't lead. The agent's own page as in the prototype.
- **B. Workflows.** One tool screen: the list left, the chosen workflow in the middle as a canvas with dots, steps joined by lines and a plus
  between them, the step's form right; Canvas or List; Run now. The card library goes. Scheduled and Runs as in the prototype. With no workflow yet: the
  list with "+" and a good first example to start from, not a bare page.
- **C. Knowledge.** The list left (search, folder chips, New note, Add file), the note in the middle with Edit, Split, Read and one row of tools,
  About, Linked from and Used in right. No second list column.
- **D. Needs you, Screens, Reports, Connectors, Settings, the rail.** The rail 76px as in the prototype. Screens: four across, with the shared browser
  and This computer if they exist here. Connectors: one grid of cards with state and who uses them, Hermes' servers among them, marked. Reports: the
  four figures, spend by day, by model and by agent first; the rest below. Settings: the small "Settings" heading, tight list, sections as in the prototype. D alone
  edits bold-page.css and space.css; A to C tell D's lines in their report.
