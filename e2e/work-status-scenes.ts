import type { ChatWork, HomeWork, HomeWorkLine, RunningItem, WorkAgent, WorkStep } from '../packages/contract/src/index.ts' // prettier-ignore

// Made-up answers of the server for score-work-status.spec.ts: the scenes of "Work status" (decision 260). How the server makes its
// answers is proven in apps/server/test/domain/work-status*.

/** Today, so that no time needs its day beside it. */
const DAY = `${new Date().toISOString().slice(0, 10)}T`
export const at = (time: string) => `${DAY}${time}:00.000Z`
const NOW = Date.parse(at('17:00'))
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

type Said = [text: string, state: WorkStep['state'], time?: string | number]
const steps = (list: Said[]): WorkStep[] =>
  list.map(([text, state, time], n) => ({
    ...{ id: String(n), text, state },
    startedAt: typeof time === 'number' ? ago(time) : state === 'done' ? at(String(time)) : null,
    doneAt: state === 'done' ? at(String(time)) : null,
  }))

const SITE: Said[] = [
  ['Read the notes', 'done', '16:12'],
  ['List what the page needs', 'done', '16:15'],
  ['Set up the page and its parts', 'done', '16:27'],
  ['Build the start page', 'doing', 31],
  ['Make it work on a phone', 'to_do'],
  ['Write the tests', 'to_do'],
  ['Run all tests and repair what breaks', 'to_do'],
]
const LONG: Said[] = [
  ...['Read the notes', 'Look at the old pages', 'Choose the colours and sizes'].map((text, n): Said => [text, 'done', `15:0${n}`]), // prettier-ignore
  ...['Build the start page', 'Build the page about us', 'Build the price page', 'Build the contact form', 'Look at what people type into the form'].map((text, n): Said => [text, 'done', `15:4${n}`]), // prettier-ignore
  ['Move the pictures over', 'doing', 14],
  ...['Make the pictures smaller', 'Build the menu', 'Make every page work on a phone', 'Add the dark look', 'Write the tests for the form', 'Write the tests for the menu', 'Run all tests and repair what breaks', 'Read every page once more', 'Write down what changed'].map((text): Said => [text, 'to_do']), // prettier-ignore
]
const THIRTY: Said[] = Array.from({ length: 30 }, (_, n) =>
  n < 15
    ? [`Build part ${n + 1} of the site`, 'done', `15:${n + 10}`]
    : n === 15
      ? ['Build the menu', 'doing', 32]
      : [`Build part ${n + 1} of the site`, 'to_do'],
)
const NAMES: Said[] = [
  ['Read the notes in the project folder and write down every page, every form and every picture that the old website had', 'done', '16:12'], // prettier-ignore
  ['Find out why the menu stays open on a phone after a person has pressed one of its lines and came back with the back button', 'doing', 12], // prettier-ignore
  ['Rebuild the contact form so that it says in plain words what is missing, beside the field where it is missing', 'to_do'], // prettier-ignore
  ['Write the tests', 'to_do'],
]
const over = (list: Said[]): Said[] =>
  list.map(([text, state, time]) => (state === 'done' ? [text, state, time] : [text, 'left', time]))

export function agent(agentId: string, list: Said[], more: Partial<WorkAgent> = {}): WorkAgent {
  const kept = steps(list)
  return {
    ...{ agentId, runId: 'run', roomId: 'room', messageId: 'message', state: 'works' },
    ...{ forAgent: null, waitsFor: null, now: null, startedAt: ago(48), endedAt: null, ask: null },
    ...{ done: kept.filter(({ state }) => state === 'done').length, total: kept.length },
    ...{ steps: kept, stepsLeft: 0, changedAt: null, listIsOver: false },
    ...more,
  }
}
export const item = (agentId: string, name: string, minutes: number, more: Partial<RunningItem> = {}): RunningItem => ({
  ...{ runId: 'run', id: name, agentId, kind: 'command', name, state: 'running', exitCode: null },
  ...{ startedAt: ago(minutes), endedAt: null, canStop: true, only: false },
  ...more,
}) // prettier-ignore
export function work(agents: WorkAgent[], items: RunningItem[] = [], more: Partial<ChatWork> = {}): ChatWork {
  const sum = (key: 'done' | 'total') => agents.reduce((count, one) => count + one[key], 0)
  return {
    ...{ at: new Date(NOW).toISOString(), show: sum('total') > 0 || items.length > 0, goal: null },
    ...{ done: sum('done'), total: sum('total'), agents, pauses: [], earlier: [] },
    running: { items, itemsLeft: 0, over: [] },
    ...more,
  }
} // prettier-ignore

/** In a chat with one agent. */
export function direct(id: string): Record<string, ChatWork> {
  const beside = [
    item(id, 'npm run test:watch', 22),
    item(id, 'Look at the small screens', 6, { kind: 'agent' }),
  ]
  const finished = SITE.map(([text], n): Said => [text, 'done', `16:${20 + n * 6}`])
  const changed = [...SITE.slice(0, 5), ['Repair the menu, it covers the title', 'to_do'], ['Make the pictures smaller', 'to_do'], ['Write the tests', 'to_do']] as Said[] // prettier-ignore
  const ended = (state: WorkAgent['state']) => work([agent(id, over(SITE), { state, endedAt: at('16:58') })]) // prettier-ignore
  return {
    now: work([agent(id, SITE)]),
    side: work([agent(id, SITE)], beside),
    many: work([agent(id, LONG)], beside.slice(0, 1)),
    end: work([agent(id, finished, { state: 'done', endedAt: at('16:58') })]),
    stopped: ended('stopped'),
    failed: ended('failed'),
    restart: ended('restarted'),
    changed: work([agent(id, changed, { changedAt: at('16:54') })]),
    names: work([agent(id, NAMES)], [item(id, 'npm run test:everything -- --watch --reporter=verbose --bail', 3)]), // prettier-ignore
    thirty: work([agent(id, THIRTY)]),
    one: work([agent(id, [['Write the tests', 'doing', 2]])]),
    commands: work([agent(id, SITE)], Array.from({ length: 9 }, (_, n) => item(id, `npm run part-${n}`, n, n === 8 ? { state: 'failed', exitCode: 1, endedAt: ago(0), canStop: false } : {}))), // prettier-ignore
    nolist: work([agent(id, [])], beside.slice(0, 1)),
  }
}
/** In a room with three. */
export function room(
  [atlas, birch, cedar]: string[],
  roomId: string,
  askId: string,
): Record<string, ChatWork> {
  // prettier-ignore
  const first: Said[] = [['Read the notes', 'done', '16:12'], ['Build the start page', 'done', '16:44'], ['Make the pictures smaller', 'doing', 14], ['Write down what changed', 'to_do']] // prettier-ignore
  const second: Said[] = [['Read the page on a wide screen', 'done', '16:49'], ['Look at the page on a phone', 'doing', 9], ['Look at the dark look', 'to_do'], ['Write down what I found', 'to_do']] // prettier-ignore
  const third = agent(cedar!, [], { startedAt: ago(5) })
  const ask = { kind: 'approval', id: askId, runId: 'run', text: 'npm install sharp', at: ago(2) } as const // prettier-ignore
  return {
    'room-now': work([agent(atlas!, first), agent(birch!, second), third], [item(atlas!, 'npm run build', 2)]), // prettier-ignore
    'room-yes': work([agent(atlas!, first, { state: 'asks', roomId, ask }), agent(birch!, second), third]), // prettier-ignore
  }
}
/** A goal in its second round. */
export function goal([atlas, birch]: string[], goalId: string): Record<string, ChatWork> {
  const list: Said[] = [['Read what Birch found', 'done', '16:41'], ['Repair the menu on a phone', 'done', '16:50'], ['Make the pictures smaller', 'doing', 8], ['Run all tests', 'to_do']] // prettier-ignore
  const earlier = { round: 1, done: 3, total: 3, agents: [
    agent(atlas!, [['Read the notes', 'done', '16:12'], ['Build the start page', 'done', '16:29']], { state: 'done', endedAt: at('16:30') }),
    agent(birch!, [['Look at the page on a phone', 'done', '16:38']], { state: 'done', endedAt: at('16:39') }),
  ] } // prettier-ignore
  const ended = { state: 'done', endedAt: at('16:58') } as const
  return {
    'goal-round': work([agent(atlas!, list), agent(birch!, [], { state: 'waits', waitsFor: atlas! })], [item(atlas!, 'npm run build', 1)], { goal: { goalId, round: 2 }, earlier: [earlier] }), // prettier-ignore
    'goal-end': work([agent(atlas!, list.map(([text], n): Said => [text, 'done', `16:5${n}`]), ended), agent(birch!, [['Look at the page on a phone', 'done', '16:58']], ended)], [], { goal: { goalId, round: 2 }, earlier: [earlier] }), // prettier-ignore
  }
}

export function home(roomId: string, jobId: string): Record<string, HomeWork> {
  let n = 0
  const line = (
    name: string,
    kind: HomeWorkLine['kind'],
    step: string,
    since: string,
    next: string[] = [],
    more: Partial<HomeWorkLine> = {},
  ): HomeWorkLine => ({
    // prettier-ignore
    ...{ roomId, jobId: n++ ? `${jobId}-${n}` : jobId, name, title: null, kind, restarted: false },
    ...{
      agentId: null,
      ask: null,
      askKind: null,
      reason: null,
      step,
      at: since,
      next,
      done: 1,
      total: 5,
    },
    ...more,
  })
  const atlas = () => line('Atlas', 'works', 'Build the start page', ago(31), ['Make it work on a phone', 'Write the tests', 'Run all tests and repair what breaks', 'Write down what changed']) // prettier-ignore
  const site = () => line('Website', 'works', 'Make the pictures smaller', ago(14), ['Write down what changed', 'Read every page once more', 'Run all tests']) // prettier-ignore
  const launch = () => line('Launch', 'works', 'Write the first text', ago(6), ['Shorten it to one page', 'Find three pictures']) // prettier-ignore
  const asks = () => line('Website', 'asks', '', ago(2), [], { ask: 'May I install a package?' })
  const failed = () => line('Birch', 'failed', 'Write the tests', at('16:31'))
  const others = () => [
    line('Handbook', 'works', 'Sort the chapters', ago(14), ['Write the first page']),
    launch(),
    line('Shop', 'works', 'Build the basket', ago(72), ['Write the tests']),
    line('Newsletter', 'works', 'Collect the addresses', ago(22)),
    line('Cedar', 'works', 'Read the new texts', ago(4)),
  ]
  const of = (...lines: HomeWorkLine[]): HomeWork => {
    const count = (kind: HomeWorkLine['kind']) => lines.filter((one) => one.kind === kind).length
    const counts = { asks: count('asks'), failed: count('failed'), works: count('works') }
    return { at: new Date(NOW).toISOString(), counts, lines, linesLeft: 0 }
  }
  return {
    'home-some': of(atlas(), site(), launch()),
    'home-trouble': of(asks(), failed(), atlas()),
    'home-one': of(atlas()),
    'home-many': of(asks(), failed(), atlas(), ...others()),
    'home-none': of(),
  }
}
