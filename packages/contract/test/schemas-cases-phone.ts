import type * as contract from '../src/index.ts'

// RT decision 232: Settings › Devices (contract section 33) and the API of the app (docs/APP-API.md). All of it is made up.
const uuid = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
const at = '2026-12-25T10:00:00.000Z'
const key = 'a-key-made-by-the-phone'
const mac = 'A'.repeat(43)
const publicKey = 'A'.repeat(122)
const signature = 'A'.repeat(96)
const digest = 'ab'.repeat(32)

const quiet = { on: true, from: '22:00', to: '07:00', timezone: 'Asia/Singapore' }
const settings = { waits: true, done: true, messages: false, hideDetails: true, quiet }
const phone = {
  ...{ id: uuid, name: 'My phone', linkedAt: at, lastSeenAt: null, lastPlace: 'home' },
  ...{ here: true, approves: true },
}
const link = { id: uuid, until: at, asks: { name: 'My phone', number: '247 937' } }
const door = {
  ...{
    on: true,
    open: true,
    port: 8797,
    trouble: null,
    home: ['192.168.1.20'],
    strangers: null,
    putBack: false,
  },
  outside: { host: 'home.example.org', port: 8797 },
}
const chat = {
  ...{ id: 'garden', kind: 'room', name: 'Garden', agentId: null, members: ['builder'] },
  ...{ unread: 2, working: [], archived: false },
}
const last = { at, agentId: 'builder', text: 'Done.' }
const newest = { build: 2, version: '0.2.0', size: 9, sha256: digest }
const home = { asOfSeq: 1, main: null, waiting: 0, working: 0 }
const result = { taskId: 't1', title: 'Slow search', agentId: null, doneAt: at }
const message = {
  ...{ id: 'm1', chatId: 'garden', topicId: null, agentId: 'builder', at, writing: false },
  parts: [
    { kind: 'text', text: 'Done.', fromOthers: false },
    { kind: 'steps', count: 2, names: ['Run a command'] },
    { kind: 'file', n: 2, name: 'plan.md', image: false, size: 12 },
    { kind: 'approval', id: 'a1' },
    { kind: 'other', text: 'A page: open it in Score.' },
  ],
}
const approval = {
  ...{ kind: 'approval', id: 'a1', at, until: null, chatId: 'garden', agentId: 'builder' },
  ...{ agentName: 'Builder', title: 'Run a command', command: 'git push', lines: [] },
  ...{ digest, onlyInScore: null },
}
const list = {
  ...{ asks: 'server', server: 'Gmail', tool: 'trash_thread' },
  calls: [
    {
      ...{ n: 1, open: true, names: [{ what: 'Winter sale', who: null, when: null }] },
      ...{ args: [], shown: '{}', said: 'Move it to the trash?' },
    },
  ],
  yes: { question: 'Allow?', answer: 'Allow once', sends: 'approval_choice: ALLOW_ONCE' },
}
const question = {
  ...{ kind: 'question', id: uuid, at, until: at, chatId: 'garden', agentId: 'builder' },
  ...{ question: 'Which one?', options: ['A', 'B'], many: false },
}
const other = { kind: 'other', id: 'task:1', chatId: null, taskId: 't1', text: 'Plan is stuck.' }
const task = {
  ...{ id: 't1', key: 'T-1', title: 'Plan', column: 'todo', agentId: 'builder', chatId: null },
  ...{ note: 'Starts after T-3', changedAt: at },
}
const password = 'made-up'

const need = {
  ...{ kind: 'start', words: 'Waits for you', why: 'You want to be asked.', choices: [] },
  buttons: [{ action: 'start', label: 'Start' }],
}
const starting = {
  ...{ id: 't1', key: 'T-1', title: 'Plan', agentId: 'builder', agentName: 'Builder' },
  ...{ chatName: null, changedAt: at, kind: 'start', why: 'You want to be asked.', at: null },
  ...{ late: null, rule: 'done', after: [], folders: [], digest, onlyInScore: null },
  parts: [{ kind: 'text', from: null, lead: '', text: 'All of it', quoted: false, outside: true }],
}
const row = {
  ...{ agentId: 'designer', state: 'live', what: 'Compare three offers', step: 'Read the page' },
  ...{ lastUsed: at, stopped: false, why: null },
}
const screen = {
  ...{ ...row, run: 'r1', title: 'Compare three offers', seq: 12, width: 1440, height: 900 },
  steps: [{ at, words: 'Read the page', kind: 'browser' }],
  ...{ chat: { chatId: 'garden', messageId: 'm1' }, taskId: null, stop: { next: null } },
}
const act = { at, phone: 'My phone', act: 'pause', agent: 'Builder', detail: null }
const spend = { usd: 1.5, estimated: false, unknownRuns: 1, counted: true, openRuns: 0 }
const wrong = {
  ...{
    id: 't1',
    title: 'Plan',
    why: 'Stopped at the time limit',
    at,
    agentId: 'builder',
    count: 1,
  },
  ...{ taskId: 't1', chatId: null, topicId: null },
}
const report = {
  ...{ range: '7d', timezone: 'Asia/Singapore', at, billed: { ...spend, usd: null } },
  ...{ tokens: { read: 9, written: 1, some: true }, coding: null },
  bars: [{ label: 'Mon', usd: null, some: false }],
  agents: [
    { id: 'builder', name: 'Builder', color: '#19C39A', shape: 'hexagon', finished: 2, spend },
  ],
  wrong: { items: [wrong], more: 3 },
}
const choice = { providerId: 'one', model: 'large' }
const agentSettings = {
  ...{ id: 'builder', name: 'Builder', role: 'Builds', color: '#19C39A', shape: 'hexagon' },
  ...{ pausedAt: null, runsOn: 'Large', model: choice, changedAt: at },
}
const models = {
  ...{ now: choice, changedAt: at, more: 0, unread: ['Far away'] },
  items: [
    { ...choice, label: 'Large', connection: 'One', contextTokens: 9, price: 'free', fallback: false }, // prettier-ignore
  ],
}
export const phoneCases = [
  ['OutsideHostSchema', 'home.example.org', 'https://home.example.org'],
  ['PhoneSettingsSchema', settings, { ...settings, quiet: { ...quiet, from: '24:00' } }],
  ['LinkedPhoneSchema', phone, { ...phone, lastPlace: 'Singapore' }],
  ['PhoneLinkSchema', link, { ...link, asks: { name: 'My phone', number: '12' } }],
  ['AppUpdatesSchema', { on: true, setUp: true, checkedAt: at, ready: { version: '0.4.1', build: 10 }, held: null, lastProblem: null }, { on: true, setUp: true, checkedAt: at, ready: { version: '0.4.1', build: 0 }, held: null, lastProblem: null }], // prettier-ignore
  ['PutAppUpdatesRequestSchema', { on: false }, { on: 'no' }],
  ['DevicesSchema', { door, phones: [phone], link, acts: [act] }, { door, phones: [phone], link }],
  ['PutDoorRequestSchema', { on: true, password }, { on: true }],
  ['PutDoorAddressRequestSchema', { port: 8797, outside: null, password }, { port: 80, outside: null, password }], // prettier-ignore
  ['DevicesPasswordRequestSchema', { password }, { password, more: 1 }],
  ['PhoneLinkCodeSchema', { id: uuid, code: '{}', until: at }, { id: uuid, code: '', until: at }],
  ['ConfirmPhoneRequestSchema', { id: uuid, number: '247 937' }, { id: uuid }],
  ['SendKeySchema', key, 'short'],
  [
    'AppHelloSchema',
    {
      ...{ api: 1, oldestApp: 1, update: null, score: '4.0.0', seq: 7, epoch: 'e' },
      phone: { id: uuid, name: 'My phone', approves: false },
      newest,
    },
    { api: 2 },
  ],
  ['AppNewestSchema', newest, { ...newest, sha256: 'short' }],
  ['AppSharedSchema', { text: '' }, { text: 'é'.repeat(9000) }],
  ['AppSharedWordsSchema', 'A page', '  '],
  [
    'AppAgentSchema',
    {
      ...{ id: 'builder', name: 'Builder', role: 'Builds', color: '#19C39A', shape: 'hexagon' },
      ...{ state: 'idle', doing: null },
    },
    { id: 'builder' },
  ],
  ['AppAgentsSchema', { items: [] }, {}],
  ['AppHomeSchema', { ...home, results: [result] }, { ...home, results: Array(4).fill(result) }],
  [
    'AppChatSchema',
    { ...chat, last: { ...last, fromOthers: true } },
    { ...chat, last: { ...last, text: 'a'.repeat(201) } },
  ],
  // Without `last`, as an older Score sends it.
  ['AppChatsSchema', { asOfSeq: 1, items: [chat] }, { items: [chat] }],
  ['AppPartSchema', message.parts[0], { kind: 'tool', args: {} }],
  ['AppMessageSchema', message, { ...message, writing: undefined }],
  ['AppMessagesSchema', { asOfSeq: 1, items: [message], before: null }, { items: [message] }],
  [
    'AppDrawnSchema',
    { n: 0, from: 5, to: 24, words: 'Costs', kind: 'drawing' },
    { n: 0, from: 5, to: 24, words: 'Costs', kind: 'film' },
  ],
  ['AppMessagesQuerySchema', { limit: '20' }, { limit: '51' }],
  [
    'AppSendRequestSchema',
    { key, text: 'Hello', shared: { text: 'A page' } },
    { key, text: 'é'.repeat(9000) },
  ],
  ['AppSentSchema', { id: 'm1', again: true }, { id: 'm1' }],
  ['AppReadRequestSchema', { messageId: 'm1' }, {}],
  ['AppAddRequestSchema', { agentId: 'builder' }, {}],
  ['AppCallsSchema', list, { ...list, calls: [] }],
  ['AppJobWordsSchema', 'x'.repeat(500), 'x'.repeat(501)],
  ['AppApprovalSchema', { ...approval, list }, { ...approval, digest: 'short' }],
  ['AppQuestionSchema', question, { ...question, options: null }],
  ['AppOtherWaitingSchema', other, { ...other, text: null }],
  ['AppWaitingSchema', { asOfSeq: 1, items: [approval, question, other] }, { asOfSeq: 1, items: [{ kind: 'new' }] }], // prettier-ignore
  ['AppDecideRequestSchema', { choice: 'approve', digest, signature, ticked: [1, 3] }, { choice: 'approve', digest, signature, ticked: [3, 1] }], // prettier-ignore
  ['AppDecidedSchema', { state: 'sent' }, { state: 'always' }],
  ['AppAnswerRequestSchema', { answer: 'A' }, { answer: '' }],
  ['AppTaskSchema', task, { ...task, column: 'review' }],
  ['AppTasksSchema', { asOfSeq: 1, items: [task] }, { items: [task] }],
  ['AppTaskNeedSchema', need, { ...need, kind: 'weather' }],
  ['AppWaitingTaskSchema', { title: 'Plan', said: null, need }, { title: 'Plan' }],
  ['AppStartCardSchema', starting, { ...starting, kind: 'question' }],
  ['AppStartRequestSchema', { tasks: [{ id: 't1', digest }], now: false, signature }, { tasks: [{ id: 't1', digest }, { id: 't1', digest }], now: false, signature }], // prettier-ignore
  ['AppStartedSchema', { tasks: [{ id: 't1', state: 'started', message: null }] }, { tasks: [{ id: 't1', state: 'maybe', message: null }] }], // prettier-ignore
  ['PhoneDigestSchema', digest, 'short'],
  ['PhoneSignatureSchema', signature, 'short'],
  [
    'AppTaskDetailSchema',
    { ...task, text: '', history: [], doneAt: null, result: null, canChange: false, starting },
    task,
  ],
  ['AppNewTaskRequestSchema', { key, title: 'Plan', when: { kind: 'wait', at } }, { key, title: 'Plan', start: 'now', when: { kind: 'now' } }], // prettier-ignore
  ['AppChangeRequestSchema', { text: 'Shorter', seen: at }, { text: 'Shorter' }],
  ['AppMoveSchema', { action: 'stop', label: 'Stop', asks: 'sure' }, { action: 'explode', label: 'Go', asks: null }], // prettier-ignore
  ['AppActRequestSchema', { key, action: 'answer', text: 'Blue', seen: at }, { key, action: 'answer', seen: at }], // prettier-ignore
  ['AppEditRequestSchema', { key, agentId: 'builder', seen: at }, { key, seen: at }],
  ['AppUploadSchema', { id: uuid, name: 'a.txt', size: 1, type: 'text/plain' }, { id: uuid, name: 'a.txt', size: 0, type: 'text/plain' }], // prettier-ignore
  ['AppDeviceSchema', { id: uuid, name: 'My phone', linkedAt: at, approves: true, settings }, { id: uuid }], // prettier-ignore
  ['AppChangedSchema', { what: 'chat', id: 'garden' }, { what: 'settings', id: null }],
  ['AppTextSchema', { chatId: 'garden', messageId: 'm1', append: 'a' }, { chatId: 'garden' }],
  [
    'AppNoticeSchema',
    {
      ...{ id: 'approval:a1', kind: 'waits', title: 'Builder needs your approval', text: null },
      ...{ about: { what: 'approval', id: 'a1' }, quiet: false, at },
    },
    { id: 'approval:a1', kind: 'sale' },
  ],
  [
    'AppStandingSchema',
    { items: [{ id: 'approval:a1', about: { what: 'approval', id: 'a1' } }], quiet: true },
    { items: [{ id: 'approval:a1' }], quiet: true },
  ],
  ['AppStreamQuerySchema', { since: '12', epoch: 'e', notices: '1', beat: '240' }, { beat: '240' }],
  ['PhoneActSchema', act, { ...act, act: 'delete' }],
  ['AppScreenStateSchema', 'live', 'human'],
  ['AppScreenRowSchema', row, { ...row, state: 'running' }],
  ['AppScreensSchema', { live: [row], rest: [] }, { live: [row] }],
  ['AppScreenStepSchema', { at, words: 'Read the page', kind: 'browser' }, { at, words: 'Read the page', kind: 'terminal' }], // prettier-ignore
  ['AppScreenDetailSchema', screen, { ...screen, steps: Array(31).fill(screen.steps[0]) }],
  ['AppPictureQuerySchema', { size: 'small', after: '12' }, { size: 'large' }],
  ['AppStopRequestSchema', { key, run: 'r1' }, { key, run: 'r1', all: true }],
  ['AppStoppedSchema', { state: 'stopping' }, { state: 'over' }],
  ['AppReportRangeSchema', '4w', '30d'],
  ['AppReportQuerySchema', { range: 'today', tz: 'Asia/Singapore' }, { range: 'today' }],
  ['AppSpendSchema', spend, { ...spend, usd: -1 }],
  ['AppGaugeSchema', { usd: null, atMost: false }, { usd: null }],
  ['AppReportSchema', report, { ...report, wrong: { items: [{ ...wrong, title: 'Two\nlines' }], more: 0 } }], // prettier-ignore
  ['AppAgentSettingsSchema', agentSettings, { ...agentSettings, pausedAt: 'now' }],
  ['AppAgentsSettingsSchema', { everyonePausedAt: null, items: [agentSettings] }, { items: [] }],
  ['AppAgentsActedSchema', { agents: { everyonePausedAt: at, items: [] }, left: [{ agentId: null, name: 'Nobody’s', tasks: 1 }] }, { left: [] }], // prettier-ignore
  ['AppAgentModelsSchema', models, { ...models, items: [{ ...choice, label: 'Large' }] }],
  ['AppPauseRequestSchema', { seen: null }, {}],
  ['AppResumeRequestSchema', { seen: at, signature }, { seen: null, signature }],
  ['AppModelRequestSchema', { from: choice, seen: at, to: { ...choice, model: 'small' }, signature }, { from: choice, seen: at, to: choice, signature, effort: 'high' }], // prettier-ignore
  ['PhoneNameSchema', 'My phone', 'My\u202Ephone'],
  [
    'AppLinkRequestSchema',
    { name: 'My phone', approval: { key: publicKey, signature }, proof: mac },
    { name: 'My phone', proof: mac },
  ],
  ['AppLinkAnswerSchema', { nonce: mac, proof: mac }, { nonce: mac }],
  ['AppLinkStateSchema', { state: 'asks' }, { state: 'open' }],
  [
    'LinkCodeSchema',
    { v: 1, key: mac, secret: mac, link: ['192.168.1.20:40000'], home: [], outside: null },
    { v: 2, key: mac, secret: mac, link: [], home: [], outside: null },
  ],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
