import type { Approval } from '@score/contract'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { approvalCard } from '../../src/phone/api/card.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'

// A coding agent's question as a card of the phone app, for the tests of decision 274.

const w = taskWorld()
export const { sqlite } = w.db
/** For `afterAll`. */
export const leave = () => w.close()
export const KEY = 'sk-made-up-0123456789abcdef9876'
registerKnownSecret(KEY)
export const OUTSIDE = 'Runs on this computer as you, outside the box. Folder: /work'
export const CARE = 'Score can’t tell everything that this command starts.'
export const base: Approval = {
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'builder', cwd: null },
  title: 'Run a command on this computer',
  command: 'ls',
  description: 'Run a command on this computer\nIt asks first. Warnings: recursive delete.',
  choices: ['once', 'session', 'deny'],
  sandbox: { kind: 'local', network: true, folder: '/work' },
  program: { name: 'claude-code', hides: false, words: 'Clean up', box: 'leaves' },
  createdAt: '2026-12-31T08:00:00.000Z',
  expiresAt: null,
  ...{ decision: null, delivery: 'none', blocking: null, refs: [] },
}
export const cardOf = (command: string, change: Partial<Approval> = {}) =>
  approvalCard(w.db.sqlite, { ...base, command, ...change }, true, { commandOnPhone, callsOnPhone, showsAll }) // prettier-ignore
export const may = (command: string, change: Partial<Approval> = {}) =>
  cardOf(command, change).onlyInScore === null
