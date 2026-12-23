// RT.R7: agents copied from Hermes (contract section 26). Every text here is made up.
const digest = 'a'.repeat(64)
const at = '2026-12-23T00:00:00.000Z'
const item = {
  id: 'n-1',
  label: 'Note 1',
  text: 'Release on Fridays.',
  bytes: 19,
  result: 'copied',
  why: null,
}
const preview = {
  agentId: 'lead',
  to: 'score',
  digest,
  parts: [
    { part: 'notes', items: [item], failed: null },
    { part: 'jobs', items: [], failed: 'Couldn’t read the jobs.' },
  ],
  blockers: [
    { kind: 'lead', id: 'room-1', label: 'Release notes' },
    { kind: 'hermes_job', id: 'job-1', label: 'Morning report' },
  ],
  first: [{ why: 'Its job would run twice.', command: 'hermes -p lead cron pause job-1' }],
  model: { suggested: { providerId: 'example', model: 'example-large' }, signIn: 'key' },
  changedInScore: [{ part: 'persona', text: 'Careful lead.' }],
}
const request = {
  digest,
  to: 'codex',
  model: null,
  notes: ['n-1'],
  skills: [],
  jobs: [],
  tasks: [],
  keep: ['role'],
  password: 'example',
}
const left = { agentId: 'designer', name: 'Designer', leftAt: at }

export const hermesCopyCases = [
  [
    'EngineBlockerSchema',
    { kind: 'run', id: 'room-1', label: 'Release notes', target: 'room' },
    { kind: 'hermes_job', id: 'job-1', label: 'Morning report' },
  ],
  [
    'HermesCommandSchema',
    { why: 'Its job would run twice.', command: 'hermes -p lead cron pause job-1' },
    { why: 'Its job would run twice.', command: '' },
  ],
  ['HermesCopyTargetSchema', 'codex', 'hermes'],
  ['CopyPartSchema', 'channels', 'keys'],
  ['CopyTextSchema', 'persona', 'notes'],
  ['CopyItemSchema', item, { ...item, result: 'left' }],
  [
    'CopyBlockerSchema',
    { kind: 'hermes_task', id: 't_1', label: 'Write the notes' },
    { kind: 'hermes', id: 't_1', label: 'Write the notes' },
  ],
  ['HermesCopyPreviewSchema', preview, { ...preview, digest: 'short' }],
  ['HermesCopyQuerySchema', { to: 'score', part: 'notes' }, { to: 'score', part: 'secrets' }],
  [
    'BackToHermesSchema',
    {
      ...{ turns: 2, texts: ['role'], jobsOff: ['Morning report'], commands: [] },
      openTasks: [{ id: 'st_1', key: 'T-1', title: 'Release notes', agentId: null }],
    },
    { turns: 2, texts: [], jobsOff: [], commands: [] },
  ],
  ['HermesCopyRequestSchema', request, { ...request, to: 'hermes' }],
  ['LeftInHermesSchema', left, { ...left, leftAt: 'today' }],
  [
    'HermesLeftResponseSchema',
    {
      onHermes: [{ agentId: 'builder', name: 'Builder' }],
      left: [left],
      lastMove: { agentId: 'lead', at, waitUntil: '2027-01-06T00:00:00.000Z' },
      onTwice: [{ agentId: 'lead', jobId: 'rj_1', title: 'Morning report' }],
      unreadable: [],
    },
    { onHermes: [], left: [], onTwice: [], unreadable: [] },
  ],
] as const
