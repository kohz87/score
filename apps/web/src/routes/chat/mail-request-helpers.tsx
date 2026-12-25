import type { Approval } from '@score/contract'

// A call of a connector about one mail, as a card asks for it (RT.R3-31): for the tests of every place that draws one.

/** The words by which a person recognises the mail of request `n`. */
export const NAMES = (n: number) => [`Mail ${n}`, `Shop ${n} <news@shop.example>`]
/** Those that stand on the page, and not in something that has to be opened first. */
export const namesIn = (root: ParentNode) =>
  [...root.querySelectorAll('.score-list-what, .score-list-who')]
    .filter((element) => !element.closest('details'))
    .map((element) => element.textContent)

export const mailRequest = (n: number, over: Partial<Approval> = {}): Approval => ({
  ...{ id: `mail-${n}`, origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'builder', cwd: null },
  ...{ choices: ['once', 'session', 'deny'], title: 'Use trash_thread of Gmail' },
  command: `{ "threadId": "19b${n}" }`,
  description: 'Use trash_thread of Gmail\nThis tool of an outside server asks first.',
  createdAt: `2026-10-24T09:1${n}:00.000Z`,
  expiresAt: '2026-10-24T10:17:00.000Z',
  ...{ decision: null, delivery: 'none', blocking: null, refs: [] },
  grant: 'every use of “trash_thread” of Gmail in this job',
  sandbox: { kind: 'docker', network: false, folder: null },
  list: {
    ...{ asks: 'score', server: 'Gmail', tool: 'trash_thread', fields: [], next: null },
    ...{ serverAsksToo: true, remember: null },
    calls: [
      {
        ...{ n: 1, args: [], shown: `{ "threadId": "19b${n}" }`, said: null, listed: true },
        ...{ names: [{ what: NAMES(n)[0]!, who: NAMES(n)[1]!, when: '2026-12-23' }] },
        ...{ ticked: null, state: 'waiting', note: null },
      },
    ],
  },
  ...over,
})
