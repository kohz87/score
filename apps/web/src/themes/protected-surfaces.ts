// What a theme may never restyle or hide (design §4.3). The class names are the components' own; `data-protected`
// marks the same elements in the markup. The CSS sanitiser drops any theme rule that names one of these, and
// styles/protected.css re-asserts their look from a cascade layer.
export const protectedClasses = [
  // Approval and decision cards: tool approvals, gates, limits, unknown cost, coding reach
  'chat-approval',
  // RT.R3-16: a Score agent's question: the whole call, why it asks, where it would run, the answers and what they cover
  'score-approval',
  'score-approval-call',
  'score-approval-open',
  'score-approval-fact',
  'score-approval-why',
  'score-approval-place',
  'score-approval-until',
  'score-approval-answers',
  'score-approval-grant',
  // RT.R3-31: the calls on one card, their ticks, what a connector's server asks, and its small form
  'score-approval-list',
  'score-list-tick',
  'score-list-words',
  'score-list-thing',
  'score-list-what',
  'score-list-who',
  'score-list-when',
  'score-list-argument',
  'score-list-call',
  'score-list-said',
  'score-list-whole',
  'score-list-choose',
  'score-list-sent',
  'score-list-form',
  'score-list-field',
  // What counts for good: the tick on the card, and what was answered, on the connector's page
  'score-list-good',
  'bold-connector-answered',
  // RT.R3-16: where an agent works, a tool server's password and tools, and changing an agent's engine
  'bold-place-form',
  'bold-place-warning',
  // RT.U1-21: a folder for an agent that has none, with the security password where it is needed
  'bold-make-folder',
  'bold-connector-form',
  'bold-connector-tools',
  // RT.R3-11: what a program on this computer would run, and a person's yes to it
  'bold-connector-program',
  'bold-program-approve',
  'bold-engine-change',
  // RT.R7-6: moving an agent from Hermes, back to it, and leaving it there: the dialog, what stays behind, what starts
  // strict, the commands for Hermes, jobs that would run twice, and what "Remove agent" does in Hermes
  'bold-move-dialog',
  'bold-move-stays',
  'bold-move-reset',
  'bold-move-commands',
  'bold-move-twice',
  'bold-move-instead',
  'orch-decision',
  'orch-needs',
  'orch-fence',
  'reports-approvals',
  'watch-approval',
  'orch-ack',
  // The consent forms: starting a run (policy, reach, spend, limits, the button), MCP access, remote access, pairing
  'orch-workers',
  'orch-approvals',
  'orch-spend',
  'orch-limits',
  'orch-start',
  'team-mcp-access',
  'settings-remote',
  'pair-card',
  // Needs-you markers
  'needs-you-dot',
  // PLAN 11.3: the bold shell's dock ring of an agent that needs you
  'bold-needs',
  // PLAN 11.12c: the phone tab bar's count of everything waiting in the room
  'bold-tab-count',
  'bold-nav-count',
  // RT.U1-30: the bell that opens what needs you, and the panel that holds it
  'bold-bell',
  'bold-needs-panel',
  // 3.21.0: the chat list's "needs you" pill and a folded-rail tile of a chat that needs you (the rail is gone)
  'bold-chat-needs',
  'bold-info-needs',
  'bold-chat-rail-item',
  // RT.U1-4: where the list is hidden the chat picker is what names the chat that needs you
  'bold-chat-select',
  // 3.24.0: the jump chip ("2 need you ↑") above the composer; replaces the pinned box's "N more below" cue
  'bold-needs-jump',
  // 3.25.0: the viewer sheet's "N need you · Back to the chat" cue (a decision waits under the sheet)
  'bold-viewer-needs',
  // 3.24.0: the slots a needs-you card is drawn into inside the conversation, and the host that wraps the card
  'bold-needs-slot',
  // RT.U1-9: the slot in the side panel, where the cards are while the panel lies over the chat
  'bold-panel-needs',
  'bold-needs-host',
  // PLAN 11.12c: a replay cannot answer an approval, so it hands the person back to the live screen
  'bold-screen-needs-live',
  // PLAN 11.10b: first run asks for the lead, the service choice and the starter recipes
  'bold-first-run-decision',
  // PLAN 11.10c: Start a job's checks and acknowledgement, and the trigger secret shown once
  'bold-start-dialog',
  'start-checks',
  'start-secret',
  'start-limits',
  'start-ask',
  'start-more',
  // 3.13: the oracle's command and folder in Start a job, and the person's "finish without a passing check" choice
  'start-check',
  // SA.3: Start a job's subagents (the lead's own helpers, their total) and its voters
  'start-subagents',
  'start-voters',
  'orch-check-waive',
  'orch-check-waived',
  // 3.14: a step quiet for over 5 minutes, with its Stop
  'orch-stuck',
  // PLAN 11.9a: bold credential panels, the Add tool server form, and trigger secrets / rotate-delete decisions
  'bold-connect-panel',
  // RT.R2-13: a key for Score's own endpoint, with everyone who could read it
  'bold-key-panel',
  // RT.U5-2: the bot in Telegram: the code, whose account it is, unlinking, disconnecting, answering approvals there, and who
  // may write there
  'bold-telegram-ask',
  'bold-telegram-approvals',
  'bold-telegram-writers',
  // Decision 232: the door for the app on the internet; its questions and the code are `bold-telegram-ask`
  'bold-devices-switch',
  // RT.CX-1: signing Codex in: the address, the one-time code and the security password
  'bold-sign-in',
  'bold-tool-add',
  // 2.0.3: the inline confirm before removing a provider, tool server or messaging connection
  'bold-remove-confirm',
  // RT.R4-10: what a folder would become as a skill, before it is added or replaces one
  'bold-sk-preview',
  // 3.15.0: Update Hermes (the dialog, the progress and the results that ask for a decision)
  'bold-hu-dialog',
  'bold-hu-run',
  'bold-hu-result',
  // 2.0.5: Remove agent… on the agent page (preview, typed name, progress)
  'bold-remove-agent',
  // 2.0.6: what an agent that is setting up, stopped or being removed says, with Retry / Confirm
  'bold-agent-status',
  'bold-trigger-card',
  'bold-trigger-secret',
  'bold-trigger-confirm',
  // 3.39.0 (decision 187): "Close the job when the lead has answered", a setting that decides what happens to jobs
  'bold-trigger-close',
  // TR.2: Tasks › Repeating: the move / "still has it" / delete notes and a recipe's missed or failed run
  'bold-rj-note',
  'bold-rj-problem',
  // TR.2: a recipe schedule's missed / failed run and the Stop repeating question (Recipes › a recipe › Repeats)
  'bold-rs-note',
  // 3.8.0: Delete a recipe with its runs (typed name)
  'bold-rp-confirm',
  // 2.5.0: a run's step that waits on the person, and the Runs list's Needs you count
  'bold-run-wait',
  // RT.U1-3: the Runs table's "Needs you" chip
  'bold-wfp-chip-wait',
  // RT.U1-6: a run of no chat that waits for an answer, one line in the bell's panel
  'bold-needs-run',
  'orch-pill',
  'orch-node__flag',
  'bold-request',
  // RT.U1-20: the requests that wait behind the card, and the step before "Allow all"
  'bold-queue-row',
  'bold-queue-list',
  'bold-queue-all',
  'bold-subagent-setup',
  // 2.3.0 (decision 128): an agent's question to the person, a decision like an approval
  'bold-question',
  // PLAN 11.11b: the shell-wide notice that starting work is blocked until the person reviews the fence
  'bold-fence-notice',
  // PLAN 11.4d: the room and job menus make destructive or exposing choices; deleting a room asks for its name.
  'bold-room-menu',
  'bold-job-menu',
  'bold-room-delete-dialog',
  // PLAN 11.12b: a job's lifecycle (rename, delete confirmation, undo, still-working notice) and report-back
  'bold-job-rename-dialog',
  // 3.2.0: renaming a room and choosing its project
  'bold-room-rename-dialog',
  'bold-room-project-dialog',
  'bold-job-delete-dialog',
  'bold-job-undo',
  'bold-job-lifecycle-notice',
  'bold-report-back',
  // PLAN 11.7: the privacy label, the share chooser, Add someone, and a shared one-to-one copy in the team room
  'bold-dm-privacy',
  'bold-dm-share-menu',
  'bold-dm-add',
  'bold-shared',
  // 3.3.0: the live screen's "someone has taken over" privacy line
  'bold-screen-human',
  // 3.7.3: Stop is a red icon now; the control that halts a run must stay visible under any theme
  'chat-send--stop',
  'chat-stop-reply',
  // PLAN 11.9d: a trigger-started job's "Started by" card in the team room
  'bold-source',
  // PLAN 11.4c: the thread's confirmation before stopping a job
  'bold-thread-stop-confirm',
  // 3.28.0 (decision 164): one job per chat. The job bar (Stop job), the queued trigger call (Next up, Skip) and the
  // dialog that asks what to do when work starts in a chat that already has a job
  'bold-job-bar',
  'bold-job-bar-needs',
  'bold-next-up',
  'bold-busy-dialog',
  // 3.17.0: taking over the agent's desktop (the confirm card, the red control pill, the status lines, Hand back)
  'bold-to-confirm',
  'bold-to-pill',
  'bold-to-handback',
  'bold-to-bar',
  'bold-to-status',
  // RT.R6-9: which page stands on a screen's picture, who drives the shared browser, the dialog that takes the password for
  // it, and the switch that gives an agent a screen
  'bold-screen-address',
  'bold-sb-driver',
  'bold-sb-dialog',
  'bold-screen-switch',
  // decision 245: the switches of long work on an agent's page, and "Always for this agent" on a card
  'bold-lw-card',
  // Decision 266: where a coding agent's commands run
  'bold-box-card',
  'bold-lw-always',
  // Decision 249: the switch of a coding agent's browser, and how the app starts that it looks at
  'bold-cs',
  // 3.16.0: the Tasks board's count of what needs you, its needs-you cards and the panel's needs-you block
  'bold-tb-pill',
  'bold-tb-need',
  'bold-tb-needs-block',
  // 3.27.0: the Tasks page's Archive confirm
  'bold-tb-confirm',
  // RT.U1-40: the question before the work on a task is stopped to move it
  'bold-tb-stop',
  // 3.18.0: the Screens page's "Someone has control" control badge and row line
  'bold-sc-control',
  // 3.35.0: the warning before an agent's model changes while repeating jobs follow it
  'bold-model-jobs-warning',
  // Decision 186: a coding agent below its quota floor, in the composer and in Chat info
  'bold-quota-floor',
  'bold-quota-floor-note',
  // RT.U2-13: what an agent wants to remember after words from outside, and the questions before a note leaves or enters an agent's
  // memory, or is forgotten
  'kn-mem-asks',
  'kn-mem-decide',
  'kn-mem-says',
  // RT.U2-4: two wrote on one card, or it was deleted under one's hands: both texts, and whose stays
  'board-question',
  // RT.U3-15: over the bar of a board: an agent that needs you, and Stop
  'board-talk-asks',
  'board-talk-stop',
  // RT.U3-7: Score's own row above a running app, a version that waits, and what an app may spend on asking a model
  'app-run-row',
  'app-waiting',
  'app-asks',
  // RT.U4-8: a push, a pull or a risky command of Code: its dialog, the card, the answers, and the row that says it waits
  'code-ask-dialog',
  'code-ask',
  'code-ask-answers',
  'code-ask-row',
  // S6-2: an agent a message named isn’t in the room, and the button that adds it
  'chat-not-in-room',
  // RT.U5-1: work the main agent gave out that waits for the person's Start
  'bold-home-ask',
  // RT.U5-6: words from outside stand in this chat; what a task needs with its buttons; one press for several tasks
  'bold-home-outside',
  'bold-need',
  // Decision 240: the goal's card with Start or Save, why it stands still, and the strip with Stop
  'bold-goal-form',
  'goal-paused',
  'goal-strip',
  'bold-several',
  // RT.U5-6: all that an agent is told at its Start, that it may hold words from outside, and Score's own words in it
  'bold-opening',
  'bold-opening-mark',
  'bold-opening-score',
  // RT.U5-1: what the main agent may do by itself
  'bold-main-rules',
  // RT.U5-1: the brief with its suggestions, and the switches of looking around and of the brief
  'bold-brief',
  'bold-looking',
  // Permission, sandbox and password screens
  'rules-card',
  'team-permissions',
  'team-coding-permission',
  'coding-reach',
  'coding-acknowledge',
  'coding-add-context',
  'coding-add-commit',
  'bold-add-confirm',
  'bold-add-error',
  'bold-add-blockers',
  'bold-add-reuse',
  'bold-add-joined-runs',
  'terminal-auth',
  'security-password',
  // 3.14.2: the lock card, the first-run password card and the unlocked Remote access and security section
  'bold-security-lock',
  'bold-security-first',
  'bold-security-open',
  'bold-security-pill-row',
  // Agent identity and error toasts
  'agent-glyph',
  'chat-toast',
  // The way back
  'command-run',
  'command-palette',
  'command-trigger',
  'menu-trigger',
  'cz-back',
  'cz-error-back',
  'look-reset',
  'look-banner',
] as const

/** The custom properties a theme's CSS may not set: agent identity and the rules colours carry meaning. */
export const protectedCustomPropertyPrefixes = [
  '--agent-',
  '--rules-',
  '--glyph-',
  '--watch-live',
] as const
