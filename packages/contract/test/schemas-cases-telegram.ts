import type * as contract from '../src/index.ts'

// RT.U5-2: the card "Telegram" (contract section 32). The person, the bot and the code are made up.
const person = { id: 4711, name: 'Sam' }
const setting = {
  ...{ bot: { username: 'example_bot', name: 'My Score' }, last4: '89ab', keyLost: false },
  ...{
    trouble: null,
    person,
    asks: null,
    codeUntil: null,
    bareStart: false,
    roomId: 'garden',
    goesTo: 'garden',
  },
  chats: [{ roomId: 'garden', name: 'Garden', agent: false }],
  ...{ send: 'answers', approvals: false, strangers: 0, queued: 0, agentsWrite: true },
  writers: [{ agentId: 'lead', name: 'Lead', may: true }],
}
const code = 'AbCdEfGhIjKlMnOpQrStUv'
const link = { url: `https://t.me/example_bot?start=${code}`, until: '2026-12-25T10:00:00.000Z' }

export const telegramCases = [
  ['TelegramSendSchema', 'waiting', 'everything'],
  ['TelegramPersonSchema', person, { id: '4711', name: 'Sam' }],
  ['TelegramSettingSchema', setting, { ...setting, trouble: 'other' }],
  [
    'PutTelegramRequestSchema',
    { roomId: 'garden', agentsWrite: false, writer: { agentId: 'builder', may: true } },
    { writer: { agentId: 'builder', may: true, to: 4711 } },
  ],
  ['TelegramCodeSchema', { ...link, code }, { ...link, code: 'short' }],
  ['LinkTelegramRequestSchema', { userId: 4711, password: 'made-up' }, { userId: 4711 }],
  ['TelegramApprovalsRequestSchema', { on: true, password: 'made-up' }, { on: true }],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
