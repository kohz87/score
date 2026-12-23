import {
  ENGINE_CAPABILITIES,
  type CopyItem,
  type CopyPart,
  type CopyText,
  type EngineCapabilities,
  type EngineChanged,
  type HermesCopyPreview,
  type HermesCopyRequest,
  type HermesCopyTarget,
  type ModelChoice,
} from '@score/contract'

// What the move dialog knows and asks for (RT.R7-6; contract section 26). Pure.

export const TARGETS: readonly HermesCopyTarget[] = ['score', 'codex']
export const TARGET_NAME: Readonly<Record<HermesCopyTarget, string>> = {
  score: 'Score',
  codex: 'Codex',
}
/** Its models are Score's own, so one has to be picked. The other one runs as the person's own account: a password. */
export const picksModel = (to: HermesCopyTarget): boolean => ENGINE_CAPABILITIES[to].ownProviders

const ABILITIES: readonly (readonly [keyof EngineCapabilities, string])[] = [
  ['rooms', 'work in rooms'],
  ['lead', 'lead a team'],
  ['worker', 'do the steps of a workflow'],
  ['approvals', 'ask before it does something risky'],
  ['memory', 'keep notes'],
  ['skills', 'use skills'],
  ['tasks', 'take tasks'],
  ['schedules', 'do repeating jobs'],
]
export function abilitiesOf(to: HermesCopyTarget): { can: string[]; cannot: string[] } {
  const has = ([key]: (typeof ABILITIES)[number]) => Boolean(ENGINE_CAPABILITIES[to][key])
  return {
    can: ABILITIES.filter(has).map(([, words]) => words),
    cannot: ABILITIES.filter((one) => !has(one)).map(([, words]) => words),
  }
}
/** "a, b and c" */
export const listed = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** Where it fits best, from how it is signed in there. */
export const fittingTarget = ({ model }: HermesCopyPreview): HermesCopyTarget =>
  model.signIn === 'chatgpt' ? 'codex' : 'score'
export function suggestion(preview: HermesCopyPreview): string {
  if (preview.model.signIn === 'chatgpt') {
    const { cannot } = abilitiesOf('codex')
    const lead = cannot.includes('lead a team') ? ' Codex can’t lead a team.' : ''
    return `It uses your ChatGPT sign-in, so Codex fits.${lead}`
  }
  return preview.model.signIn === 'key'
    ? 'It uses an API key, so Score fits.'
    : 'Score couldn’t see how it signs in to its model. Score fits when you have an API key for one.'
}

export const PART_NAME: Readonly<Record<CopyPart, string>> = {
  role: 'Role',
  persona: 'Persona',
  instructions: 'Instructions',
  model: 'Model',
  notes: 'Notes',
  skills: 'Skills',
  jobs: 'Repeating jobs',
  tasks: 'Tasks',
  approvals: 'What you allowed',
  tools: 'Tools',
  channels: 'Messengers',
  sessions: 'Chats outside Score',
}

/** The parts of which each item has a tick of its own. */
export const TICKED = ['notes', 'skills', 'jobs', 'tasks'] as const
export type TickedPart = (typeof TICKED)[number]
export const hasTicks = (part: CopyPart): part is TickedPart =>
  (TICKED as readonly CopyPart[]).includes(part)
/** The most of one part that one request takes. */
export const MOST_TICKED = 1000

/** What the person set by hand. Everything else has its first state. */
export interface Choices {
  ticks: ReadonlyMap<string, boolean>
  /** Texts changed in Score since an earlier move that stay as they are. */
  keep: readonly CopyText[]
}
export const NO_CHOICES: Choices = { ticks: new Map(), keep: [] }
export const keyOf = (part: CopyPart, id: string): string => `${part}\0${id}`

/** Nothing that stays is ever ticked. Skills are for everybody in Score, so those are the person's to pick. */
export const isTicked = (part: TickedPart, item: CopyItem, { ticks }: Choices): boolean =>
  item.result !== 'left' && (ticks.get(keyOf(part, item.id)) ?? part !== 'skills')

export const itemsOf = (preview: HermesCopyPreview, part: CopyPart): readonly CopyItem[] =>
  preview.parts.find((one) => one.part === part)?.items ?? []
export const tickedIds = (
  preview: HermesCopyPreview,
  part: TickedPart,
  choices: Choices,
): string[] =>
  itemsOf(preview, part)
    .filter((item) => isTicked(part, item, choices))
    .map(({ id }) => id)
export const tooMany = (preview: HermesCopyPreview, choices: Choices): TickedPart | null =>
  TICKED.find((part) => tickedIds(preview, part, choices).length > MOST_TICKED) ?? null

/** Exactly what is on the screen: the digest is that of the preview the ticks belong to. */
export function requestOf(
  preview: HermesCopyPreview,
  choices: Choices,
  model: ModelChoice | null,
  password: string,
): HermesCopyRequest {
  const { digest, to, changedInScore } = preview
  return {
    digest,
    to,
    model: picksModel(to) ? model : null,
    notes: tickedIds(preview, 'notes', choices),
    skills: tickedIds(preview, 'skills', choices),
    jobs: tickedIds(preview, 'jobs', choices),
    tasks: tickedIds(preview, 'tasks', choices),
    keep: changedInScore.map(({ part }) => part).filter((part) => choices.keep.includes(part)),
    ...(password === '' ? {} : { password }),
  }
}

/** What another reading found: marks on what is there, and names of what isn't any more. */
export interface Changes {
  marks: ReadonlyMap<string, 'new' | 'changed'>
  gone: readonly { part: CopyPart; label: string }[]
}
export const NO_CHANGES: Changes = { marks: new Map(), gone: [] }
export const anyChange = ({ marks, gone }: Changes): boolean => marks.size + gone.length > 0

/** The next times of a job move on with the clock; that alone is no change (the digest leaves them out, too). */
const steady = (part: CopyPart, { text, bytes }: CopyItem): string | number =>
  text === null
    ? part === 'jobs'
      ? ''
      : bytes
    : part === 'jobs'
      ? text.replace(/ ?Next: [^\n]*/g, '')
      : text
const sameItem = (part: CopyPart, a: CopyItem, b: CopyItem): boolean =>
  a.label === b.label &&
  a.result === b.result &&
  a.why === b.why &&
  steady(part, a) === steady(part, b)

export function changesBetween(before: HermesCopyPreview, after: HermesCopyPreview): Changes {
  const marks = new Map<string, 'new' | 'changed'>()
  const gone: { part: CopyPart; label: string }[] = []
  for (const { part, items, failed } of after.parts) {
    const old = new Map(itemsOf(before, part).map((item) => [item.id, item]))
    if ((before.parts.find((one) => one.part === part)?.failed ?? null) !== failed)
      marks.set(keyOf(part, ''), 'changed')
    for (const item of items) {
      const was = old.get(item.id)
      old.delete(item.id)
      if (!was) marks.set(keyOf(part, item.id), 'new')
      else if (!sameItem(part, was, item)) marks.set(keyOf(part, item.id), 'changed')
    }
    for (const { label } of old.values()) gone.push({ part, label })
  }
  for (const { part, text } of after.changedInScore)
    if (before.changedInScore.find((one) => one.part === part)?.text !== text)
      marks.set(keyOf(part, ''), 'changed')
  return { marks, gone }
}

/**
 * The person's own ticks after another reading: those of items that are still the same stay. On one that changed only a
 * "no" stays, so nothing comes along that was turned down and nothing by a "yes" to something else.
 */
export function carriedOver(choices: Choices, after: HermesCopyPreview, changes: Changes): Choices {
  const ticks = new Map<string, boolean>()
  for (const { part, items } of after.parts)
    for (const { id } of items) {
      const key = keyOf(part, id)
      const tick = choices.ticks.get(key)
      if (tick !== undefined && (!tick || !changes.marks.has(key))) ticks.set(key, tick)
    }
  return {
    ticks,
    keep: choices.keep.filter(
      (part) =>
        !changes.marks.has(keyOf(part, '')) &&
        after.changedInScore.some((one) => one.part === part),
    ),
  }
}

const counted = (n: number, one: string, many: string) =>
  n === 0 ? [] : [`${n} ${n === 1 ? one : many}`]
/** "its role and persona, 3 notes and 2 repeating jobs (turned off)": what comes along, as it is ticked now. */
export function comesAlong(preview: HermesCopyPreview, choices: Choices): string {
  const texts = (['role', 'persona', 'instructions'] as const).filter((part) =>
    itemsOf(preview, part).some(({ result }) => result !== 'left'),
  )
  const n = (part: TickedPart) => tickedIds(preview, part, choices).length
  return listed([
    ...(texts.length > 0 ? [`its ${listed(texts)}`] : []),
    ...counted(n('notes'), 'note', 'notes'),
    ...counted(n('skills'), 'skill', 'skills'),
    ...counted(n('jobs'), 'repeating job (turned off)', 'repeating jobs (turned off)'),
    ...counted(n('tasks'), 'task', 'tasks'),
  ])
}

/** Said before the move. A copy never carries a right. */
export const STRICT_START: Readonly<Record<HermesCopyTarget, readonly string[]>> = {
  score: ['Network off.', 'No tools or connectors.', 'It asks again, also for what you allowed.'],
  codex: ['It may only read, until you change that on its page.', 'No tools or connectors.'],
}
/** What the server did, after it. */
export const RESET_WORDS: Readonly<Record<EngineChanged['reset'][number], string>> = {
  network: 'The network is off.',
  sandbox: 'Its commands run in Docker.',
  grants: 'It asks again, also for what you allowed.',
  mcp_servers: 'No connector is ticked.',
  access: 'It may only read, until you change that on its page.',
}
export const SCREEN_OFF_WORDS = 'Its screen and browser are off.'

export const sizeOf = (bytes: number): string =>
  bytes < 1024 ? `${bytes} bytes` : `${Math.ceil(bytes / 1024)} KB`
export const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
