import type { ChatWork, RunningItem, WorkAgent, WorkStep } from '../packages/contract/src/index.ts'
import { agent, at, item, work } from './work-status-scenes.ts'

// Made-up answers of the server for score-sub-agent-steps.spec.ts: what each sub-agent of a chat does now.

type Said = [text: string, state: WorkStep['state'], time?: string | number]
const SITE: Said[] = [
  ['Read the notes', 'done', '16:12'],
  ['List what the page needs', 'done', '16:15'],
  ['Set up the page and its parts', 'done', '16:27'],
  ['Build the start page', 'doing', 31],
  ['Make it work on a phone', 'to_do'],
  ['Write the tests', 'to_do'],
  ['Run all tests and repair what breaks', 'to_do'],
]
export const LONG_STEP = 'Reading src/pages/start/sections/opening-hours/OpeningHoursTable.test.tsx'
const SUBS = {
  menu: ['Repair the menu on small screens', 6, 'Reading src/menu/Menu.tsx'],
  form: ['Check the contact form', 4, 'Running npm test -- contact'],
  pics: ['Make the pictures smaller', 3, 'Finding *.png'],
  texts: ['Read every text once more', 2, 'Reading src/texts/prices.md'],
  dark: ['Compare the dark look', 9, 'Reading src/look/dark.css'],
} as const

/** The scenes of its design, by their names there. */
export function scenes([atlas, birch]: string[], askId: string): Record<string, ChatWork> {
  const sub = (name: keyof typeof SUBS, more: Partial<RunningItem> = {}, id = atlas!) => {
    const [task, minutes, step] = SUBS[name]
    return item(id, task, minutes, { kind: 'agent', step, ...more })
  }
  const command = item(atlas!, 'npm run test:watch', 22)
  const one = (items: RunningItem[], list = SITE, more: Partial<WorkAgent> = {}) =>
    work([agent(atlas!, list, more)], items)
  const ask = { kind: 'approval', id: askId, runId: 'run', text: 'npm install focus-trap', at: at('16:58') } as const // prettier-ignore
  const asks = { state: 'asks', ask } as const
  const failed = item(atlas!, SUBS.menu[0], 6, { kind: 'agent', state: 'failed', endedAt: at('16:58'), canStop: false }) // prettier-ignore
  const first: Said[] = [['Read the notes', 'done', '16:12'], ['Build the start page', 'done', '16:44'], ['Bring the menu in order', 'doing', 14], ['Write down what changed', 'to_do']] // prettier-ignore
  const second: Said[] = [['Read the page on a wide screen', 'done', '16:49'], ['Look at the page on a phone', 'doing', 9], ['Write down what I found', 'to_do']] // prettier-ignore
  const four = [sub('menu'), sub('form'), sub('pics'), sub('texts')]
  return {
    'one-work': one([sub('menu')]),
    'one-start': one([sub('menu', { step: null })]),
    'one-yes': one([sub('menu', { asks: true })], SITE, asks),
    'one-fail': one([failed]),
    'one-cmd': one([sub('menu'), command]),
    'two-agent': one([sub('menu'), sub('form')]),
    'two-room': work([agent(atlas!, first), agent(birch!, second)], [sub('menu'), sub('dark', {}, birch)]), // prettier-ignore
    'two-cmd': one([sub('menu'), sub('form'), command]),
    'four-a': one(four),
    'four-yes': one([four[0]!, sub('form', { asks: true }), ...four.slice(2)], SITE, asks),
    'nolist-one': one([sub('menu')], []),
    'nolist-two': one([sub('menu'), sub('form'), command], []),
    'nolist-four': one(four, []),
  }
}
/** The same with other steps, one for each sub-agent in turn. */
export const withSteps = (now: ChatWork, ...said: (string | null)[]): ChatWork => ({
  ...now,
  running: {
    ...now.running,
    items: now.running.items.map((one, n) => (one.kind === 'agent' && n < said.length ? { ...one, step: said[n]! } : one)), // prettier-ignore
  },
})
