import type * as contract from '../src/index.ts'

// RT.R3-31: one card for several calls of a connector's tool, and what its server asks (contract section 24). All made up.
const known = { key: 'choice', label: 'Your choice', required: true }
const once = { value: 'ALLOW_ONCE', label: 'Allow once', always: false }
const field = { kind: 'choice', ...known, options: [once] }
const thing = { what: 'Winter sale', who: 'Shop <news@shop.example>', when: '2026-12-23' }
const argument = { name: 'note', value: 'old' }
const call = {
  ...{ n: 1, names: [thing], args: [argument] },
  ...{ shown: '{ "threadId": "1" }', said: null, listed: true, ticked: null, state: 'waiting' },
  note: null,
}
const list = {
  ...{ asks: 'server', server: 'Gmail', tool: 'trash_thread', calls: [call], fields: [field] },
  ...{ next: null, serverAsksToo: true, remember: { open: ['what'] } },
}

const answered = {
  ...{ id: 'q1', tool: 'trash_thread', words: [['Move ', { open: 'what' }]] },
  ...{ answer: 'ALLOW_ONCE', at: '2026-12-26T00:00:00.000Z' },
}

export const approvalListCases = [
  ['ServerFieldSchema', field, { ...field, options: [] }],
  [
    'ServerAnswerSchema',
    { choice: 'ALLOW_ONCE', sure: true, count: 2 },
    { choice: ['ALLOW_ONCE'] },
  ],
  ['NamedThingSchema', thing, { ...thing, what: '' }],
  ['CallArgumentSchema', argument, { name: 'note' }],
  ['ListedCallSchema', call, { ...call, state: 'allowed' }],
  ['ApprovalListSchema', list, { ...list, calls: [] }],
  ['AnsweredPartSchema', ['Move ', { open: 'what' }], [{ place: 'what' }]],
  ['AnsweredQuestionSchema', answered, { ...answered, words: ['Move'] }],
  ['ListAnswerSchema', { ticked: [1, 2], next: true, answer: {} }, { ticked: [0] }],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
