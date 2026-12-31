import { expect, test } from 'vitest'
import '../db-helpers.ts'
import { migrated } from './engines-helpers.ts'

// R3-13b: every stored reference to an agent is known to the preview of an engine change. A new table, or a new column that
// looks as if it could hold an agent, fails here until somebody decided what a change does with it.

type What =
  /** The preview asks about it (domain/engine-change/blockers.ts). */
  | 'checked'
  /** It is about the agent, whatever runs it, and stays as it is. */
  | 'moves along'
  /** The change itself writes or clears it (domain/engine-change/apply.ts). */
  | 'changed'
  /** What happened, or the runtime's own record of a run that is over. */
  | 'history only'
  /** Rows only of agents that Hermes runs: what a move from there does with them is in FROM_HERMES. */
  | 'hermes only'
  /** Reads like an agent and is none. */
  | 'no agent'

const REFERENCES: Record<string, Record<string, What>> = {
  agent_folders: { agent_id: 'moves along' }, // the folder Score made for it, whatever runs it
  agent_lifecycle: { agent_id: 'moves along' },
  agent_paused_tasks: { agent_id: 'hermes only' },
  agent_pauses: { agent_id: 'moves along' },
  agent_profile_texts: { agent_id: 'changed' },
  agent_profiles: { id: 'changed' },
  agent_questions: { profile: 'checked', answered_by: 'no agent' },
  agent_rule_overrides: { agent_id: 'changed' },
  agent_styles: { agent_id: 'changed' },
  agents_proj: { id: 'changed', detail: 'changed' },
  // Who made the app and its versions, and whose folder its file was in, whatever runs that agent now.
  app_versions: { by_id: 'moves along' },
  approval_list_calls: { args: 'history only' }, // what a call of a connector's tool was asked with
  approval_lists: { remember: 'no agent' }, // whether a question was answered for good
  approval_signals: { profile: 'hermes only', payload: 'hermes only' },
  approvals: { profile: 'checked', decision_by: 'no agent', target_kind: 'no agent' },
  apps: {
    ...{ made_by: 'moves along', from_file: 'moves along', data_by: 'moves along' },
    data: 'no agent',
  },
  // Who drew it, whatever runs that agent now.
  board_changes: { by_id: 'moves along' },
  board_items: { by_id: 'moves along' },
  board_links: { by_id: 'moves along' },
  bot_takeovers: { agent_id: 'hermes only', owner: 'no agent' },
  briefs: { started_by: 'history only' },
  chat_efforts: { agent_id: 'moves along' }, // checked against the new engine's levels at the next turn
  chat_failures: { agent_id: 'moves along' }, // news for Home until somebody opens the chat
  chat_models: { agent_id: 'changed' },
  // `ref` names the folder the person had open, an agent's own or a project's: the folder stays the agent's.
  code_asks: { ref: 'moves along', decided_by: 'no agent' },
  code_commands: { ref: 'moves along' },
  code_copies: { ref: 'moves along' },
  code_reviews: { ref: 'moves along', reviewer: 'moves along' },
  coding_agents: { id: 'changed' },
  // Only of Claude Code, whose engine can't be changed (RT.CC-11).
  coding_allows: { allowed_by: 'no agent' },
  coding_asks: { agent_id: 'history only' },
  coding_compactions: { agent_id: 'history only' },
  coding_context: { agent_id: 'history only' }, // of one session of the program: nothing for the next one
  coding_grants: { agent_id: 'history only' },
  coding_launches: {
    agent_id: 'checked',
    owner_orchestration: 'no agent',
    owner_attempt: 'no agent',
    owner_generation: 'no agent',
  },
  coding_pending_terminals: { agent_id: 'history only' },
  coding_quota: { agent_id: 'history only' },
  coding_refusals: { detail: 'history only' },
  coding_releases: { agent_id: 'history only', released_by: 'no agent' },
  coding_sessions: { agent_id: 'changed' },
  coding_shortenings: { agent_id: 'history only' },
  command_intents: { payload: 'history only', owner: 'no agent' },
  connector_programs: { args: 'no agent' },
  credentials: { profile: 'hermes only' },
  engine_changes: { agent_id: 'changed' },
  events: { data: 'history only' },
  exchange_actions: { args: 'moves along' },
  exchanges: {
    from_agent_id: 'moves along',
    to_agent_id: 'moves along',
    lead_extended: 'no agent',
    decider_turn_id: 'no agent',
  },
  // Who has a part of a goal, whatever runs it; a turn at work on it is asked about as every turn.
  goal_parts: { agent_id: 'moves along', from_agent: 'moves along' },
  goal_findings: { agent_id: 'moves along', seen_by: 'moves along' }, // who saw it, whatever runs that agent now
  goal_steps: { agent_id: 'moves along' },
  goal_ticks: { agent_id: 'moves along' },
  hermes_copies: { agent_id: 'moves along' }, // the way back stays open through a change between Score and Codex
  hermes_left: { agent_id: 'hermes only' },
  home_sent: { agent_id: 'moves along' }, // whom the person wrote to from Home
  job_sessions: { agent_id: 'moves along' }, // Score's own name for the conversation, not an engine's session
  jobs: {
    holder_agent_id: 'moves along',
    subagents_enabled: 'no agent',
    subagents_max_concurrent: 'no agent',
    subagents_max_total: 'no agent',
    subagents_used: 'no agent',
    subagents_chain: 'no agent',
    subagents_total_chosen: 'no agent',
  },
  kanban_attempts: {
    profile: 'hermes only',
    worker_pid: 'no agent',
    worker_started_at: 'no agent',
  },
  kanban_histories: { ownership_qualified_at: 'no agent' },
  knowledge_agent_access: { agent_id: 'moves along' }, // on for everyone; a row says "off", or on again
  knowledge_agent_writes: { agent_id: 'history only' },
  knowledge_documents: { last_author: 'history only' },
  knowledge_links: { to_target: 'no agent' },
  knowledge_notes: { last_author: 'history only' },
  knowledge_settings: { agent_access: 'no agent' },
  line_comments: { ref: 'moves along', by_id: 'moves along', to_agent: 'moves along' },
  mcp_access: { agent_id: 'changed' },
  mcp_posts: { agent_id: 'history only' },
  mcp_server_agents: { agent_id: 'changed' },
  memory_folders: { agent_id: 'moves along' }, // RT.U2-13: its notes stay its own, whatever runs it
  memory_old_agents: { agent_id: 'moves along' },
  memory_suggestions: { agent_id: 'moves along' },
  memory_versions: { author: 'history only' },
  message_runs: { agent_id: 'checked', from_agent_id: 'moves along', agents: 'moves along' },
  messages: {
    author_kind: 'no agent',
    author_agent_id: 'moves along',
    to: 'moves along',
    edited_by: 'no agent',
  },
  orc_agent_map: { agent_id: 'checked' },
  orc_attempts: { agent_id: 'checked', agent_incarnation: 'no agent' },
  orc_capabilities: { agent_id: 'history only', agent_incarnation: 'no agent' }, // of an attempt, which is checked
  orc_causes: { ref: 'no agent', detail: 'history only' },
  orc_commands: { payload_hash: 'no agent' },
  orc_fence_items: { ref: 'no agent', detail: 'history only' },
  orc_gates: { requested_by: 'no agent', payload: 'history only', payload_hash: 'no agent' },
  orc_history: { detail: 'history only' },
  orc_quota_holds: { agent_id: 'history only' }, // of a step, which is checked
  orc_steps: { agent_id: 'checked', agent_incarnation: 'no agent', payload_hash: 'no agent' },
  orc_worker_policies: { agent_id: 'checked' },
  orchestrations: {
    planner: 'no agent',
    lead_agent_id: 'checked',
    lead_incarnation: 'no agent',
    allowed_agents: 'checked',
    advisor_agent_id: 'checked',
    max_lead_turns: 'no agent',
    lead_turn_estimate_usd: 'no agent',
    lead_turns_chosen: 'no agent',
    lead_turns_used: 'no agent',
    consecutive_lead_failures: 'no agent',
  },
  // Both only of the main agent, as its rules.
  home_briefs: { agent_id: 'history only' },
  home_looking: { agent_id: 'moves along' },
  home_looks: { agent_id: 'history only' },
  home_suggestions: { agent_id: 'moves along' },
  long_commands: { agent_id: 'history only' }, // only of Claude Code, whose engine can't be changed
  main_agent_rules: { agent_id: 'moves along' }, // counts again when the agent has an engine that can be the main agent
  passed_tasks: { agent_id: 'moves along' }, // who gave the work out; the result comes back into the same chat
  phone_acts: { agent_id: 'history only', agent_name: 'history only', detail: 'history only' }, // what a phone paused or changed
  producers: { profile: 'hermes only' },
  profile_operations: { target_name: 'hermes only', target_identity: 'hermes only' },
  recipe_schedules: { agent_map: 'checked' },
  review_comments: { agent_id: 'history only' },
  room_sessions: { agent_id: 'changed' },
  room_versions: { replaced_by: 'no agent' },
  // Whose folder the files are in, whatever runs that agent now.
  run_texts: { agent_id: 'moves along' },
  rooms: { lead_agent_id: 'checked', members: 'checked', active_agents: 'moves along' },
  runs: { profile: 'checked' },
  score_desks: { desk: 'moves along' }, // or 'shared'; until RT.R6-8 nothing writes one, and then a change has to stop it
  score_entries: { agent_id: 'moves along' },
  score_grants: { agent_id: 'changed' },
  score_memory: { agent_id: 'moves along', written_by: 'no agent' }, // rests while its engine keeps no notes
  score_repeating: { agent_id: 'checked' },
  score_sandboxes: { agent_id: 'checked' },
  score_sessions: { agent_id: 'moves along' },
  score_skill_agents: { agent_id: 'moves along' }, // rests while its engine takes no skills
  score_task_activity: { author: 'history only' },
  score_tasks: { assignee: 'checked', created_by: 'history only', start_by: 'history only' },
  score_tool_runs: { allowed_by: 'no agent', args_digest: 'no agent' },
  session_cost_snapshots: { profile: 'hermes only' },
  session_successors: { agent_id: 'hermes only' },
  session_tool_calls: {
    profile: 'hermes only',
    args_preview: 'history only',
    args_digest: 'no agent',
  },
  start_anyway: { agent_id: 'moves along' }, // bound to its rights, the engine among them: after a change it counts no more
  subagent_agents: { profile: 'hermes only' },
  subagent_sessions: { profile: 'hermes only' },
  subagents: { profile: 'hermes only' },
  task_projections: { detail: 'hermes only' },
  telegram_bot: { agents_write: 'no agent' },
  telegram_tells: { agent_id: 'moves along' }, // an answer to what it wrote still goes to it
  telegram_writers: { agent_id: 'moves along' }, // the person allowed the agent, whatever runs it
  tool_calls: { subagent: 'no agent' },
  // Every engine a change can go to takes calls from outside; whether it can report back is asked when a report is sent.
  triggers: { agent_id: 'moves along' },
  watch_frames: { agent_id: 'history only', payload: 'history only' },
  wf_commands: { payload_hash: 'no agent' },
  wf_gates: { payload: 'history only', payload_hash: 'no agent' },
  wf_runs: {
    definition: 'history only', // the run's steps and agents are checked with its orchestration
    definition_hash: 'no agent',
    planner_generation: 'no agent',
  },
  wf_tokens: { produced_by: 'no agent', consumed_by: 'no agent' },
  // The folder a chat's long work goes on in; only a coding agent works there.
  work_copies: { agent_id: 'moves along' },
  work_lists: { agent_id: 'moves along' }, // the steps it kept stay with its chat
  workflow_versions: { definition: 'checked' },
  workspace_agents: { agent_id: 'moves along' },
}

/** RT.R7-3: the same question for a move from Hermes, for the rows that only its agents have. */
type FromHermes =
  /** The preview of the move asks about it (domain/hermes-copy/blockers.ts), or the reader about what it mirrors. */
  | 'checked'
  /** What happened there. */
  | 'history only'
  /** Hermes' side of the agent: at rest after the move, and needed again by "Back to Hermes". */
  | 'rests'
const FROM_HERMES: Record<string, FromHermes> = {
  'agent_paused_tasks.agent_id': 'checked',
  'approval_signals.payload': 'history only',
  'approval_signals.profile': 'history only',
  'bot_takeovers.agent_id': 'checked',
  'credentials.profile': 'rests',
  'hermes_left.agent_id': 'checked',
  'kanban_attempts.profile': 'history only', // one that is going on belongs to a running task, which is checked
  'producers.profile': 'rests',
  'profile_operations.target_identity': 'history only', // of the row that its name finds
  'profile_operations.target_name': 'checked',
  'session_cost_snapshots.profile': 'history only',
  'session_successors.agent_id': 'rests',
  'session_tool_calls.profile': 'history only',
  'subagent_agents.profile': 'rests',
  'subagent_sessions.profile': 'rests',
  'subagents.profile': 'history only', // ends with its run, which is checked
  'task_projections.detail': 'checked', // through the reader: running there, or assigned to it
}

test('every column with rows of Hermes agents only is sorted for a move from there', () => {
  const only = Object.entries(REFERENCES).flatMap(([table, columns]) =>
    Object.entries(columns)
      .filter(([, what]) => what === 'hermes only')
      .map(([column]) => `${table}.${column}`),
  )
  expect(only.sort()).toEqual(Object.keys(FROM_HERMES).sort())
})

/** Tables without a column that could hold an agent. */
const NONE =
  `answered_questions app_calls approval_deliveries approval_delivery_leases boards brief_blocks brief_edges brief_paused_tasks brief_plan_starts
  brief_tasks checked_cli_versions code_remotes coding_journal_checkpoint coding_process_members coding_processes coding_run_results
  coding_session_totals coding_tokens
  coding_ask_commands coding_box_left coding_box_runs coding_list_allows folder_rule_tries made_folders
  coding_work coding_work_output coding_work_seen
  connector_program_runs connector_sign_in_servers connector_sign_ins
  command_files command_looks
  fake_profiles gaps goal_app_failures goal_commands goal_orders goal_rooms goal_round_ends goal_rounds goal_words goal_work goals ingest_checkpoints ingest_floors ingest_keys job_reads kanban_associations
  kanban_attempt_observations kanban_pages kanban_seen_events kanban_sources kanban_upgrade_links kanban_upgrade_state
  knowledge_rights knowledge_rights_before phone_begun knowledge_tags
    mcp_server_tools mcp_servers media memory_forgets meta model_calls model_prices model_providers model_visibility
    orc_checks orc_generations orc_global orc_inquiries orc_votes outside_files outside_folders outside_windows
    passkeys plan_start_runs price_versions program_folders refused_gives remote_sessions reply_parts request_receipts
    rewind_holds room_pins room_projects room_queue room_reads room_shares routine_outputs_posted routine_targets
    run_files run_thinking schema_migrations score_fires score_skill_files score_skills score_task_links
    search_services sessions share_media outside_words task_openings task_rooms team_paused_briefs team_paused_tasks
    mcp_server_ways server_confirms phone_door phone_files phone_sends phones
  team_rules team_state telegram_asked telegram_buttons telegram_inbox telegram_outbox telegram_taken
  theme_swaps themes tool_results trigger_calls trigger_waits turn_messages typed_words wf_consumed wf_nodes wf_results wf_steps
  work_app_runs work_apps work_brought work_freed work_installs workflow_definitions workspaces`.split(
    /\s+/,
  )

/** These two name their agent in `id`, as the projection does. */
const BY_ID = ['agent_profiles', 'agents_proj', 'coding_agents']
const LOOKS_LIKE_AGENT =
  /agent|profile|member|lead|holder|author|assignee|reviewer|actor|owner|decider|asker|target|_by$|^by_id$|^from_file$|^(?:to|from)$|planner|payload|definition|detail|args|data$|subject|worker|^desk$|^ref$/

test('every table and every column that can name an agent is sorted', () => {
  const { sqlite } = migrated()
  const found: Record<string, string[]> = {}
  const without: string[] = []
  for (const { name } of sqlite
    .prepare(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'
       ORDER BY name`,
    )
    .all() as { name: string }[]) {
    const columns = (
      sqlite.prepare('SELECT name FROM pragma_table_info(?)').all(name) as { name: string }[]
    )
      .map((column) => column.name)
      .filter(
        (column) => LOOKS_LIKE_AGENT.test(column) || (column === 'id' && BY_ID.includes(name)),
      )
    if (columns.length) found[name] = columns.sort()
    else without.push(name)
  }
  expect(found).toEqual(
    Object.fromEntries(
      Object.entries(REFERENCES).map(([table, columns]) => [table, Object.keys(columns).sort()]),
    ),
  )
  expect(without).toEqual([...NONE].sort())
})
