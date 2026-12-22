import {
  ModelNameSchema,
  type CopyBlocker,
  type CopyItem,
  type CopyPart,
  type HermesCopyPreview,
  type HermesCopyTarget,
  type ModelChoice,
  type ModelProviderKind,
  type ModelRef,
} from '@score/contract'
import { isCodingRuntime } from '../../engines/engine-of.ts'
import { PRESETS, presetOf } from '../../runtimes/score/presets.ts'
import { idMaker, itemOf, type Mapped, type Parts } from './plan-items.ts'
import { planNotes, type PlannedNote } from './plan-notes.ts'
import { planSkills, type FoundSkill, type PlannedSkill } from './plan-skills.ts'
import { planTexts, type PlannedTexts } from './plan-texts.ts'
import type { HermesJob, HermesSource, HermesTask } from './types.ts'

// What a move from Hermes would do, from what was read alone (RT.R7-3). The preview shows it, and the move does exactly this.

/** A part as it was read: whole, or why it wasn't. */
export type Read<T> = { value: T } | { error: string }
/** Everything `HermesSource` gives. */
export type Found = {
  [K in keyof HermesSource]: Read<Awaited<ReturnType<HermesSource[K]>>>
}

/** What Score has already, and what it can take. */
export interface Have {
  agentId: string
  providers: readonly { id: string; kind: ModelProviderKind; origin: string; hasKey: boolean }[]
  /** Null: Codex didn't say what it offers. */
  codexModels: readonly string[] | null
  skills: readonly { name: string; digest: string }[]
  /** The agent's notes in Score, from an earlier move. */
  notes: readonly string[]
  standardSouls: ReadonlySet<string>
  /** Nobody else of the team is on Hermes any more, so what belongs to nobody is offered now. */
  last: boolean
  /** RT.R7-5. `text` is what the person reads of it; a job's next times change by themselves, so the digest leaves it out. */
  mapJob(job: HermesJob): Mapped & { text: string | null }
  /** `all`: every task that was found, as a task can wait for another. */
  mapTask(task: HermesTask, all: readonly HermesTask[]): Mapped & { text: string | null }
}

/** What a move writes. The rights are types and no values of Hermes': a copy can't carry one. */
export interface CopyPlan {
  to: HermesCopyTarget
  profile: PlannedTexts & {
    /** Suggested for Score; the person picks. */
    model: ModelChoice | null
    /** For Codex: the model by its name there; null: Codex' own choice. */
    codexModel: string | null
    fallbacks: ModelChoice[]
    sandbox: 'docker'
    network: false
    screen: false
    servers: readonly []
    grants: readonly []
  }
  notes: PlannedNote[]
  skills: PlannedSkill[]
  jobs: { id: string; job: HermesJob }[]
  tasks: { id: string; task: HermesTask }[]
  parts: Parts
  signIn: HermesCopyPreview['model']['signIn']
  /** What in Hermes stands in the way: work that is on, and parts that can't be read or don't fit. */
  blockers: CopyBlocker[]
}

/** (unverified) Hermes' names for the providers whose addresses Score knows. Any other one is never guessed. */
const PRESET_OF: ReadonlyMap<string, string> = new Map([
  ...PRESETS.map(({ id }) => [id, id] as const),
  ['openai-api', 'openai'],
  ['gemini', 'google'],
  ['nano-gpt', 'nanogpt'],
])

const EMPTY = { role: '', persona: '', instructions: '' }

function modelAt(ref: ModelRef, have: Have): { choice: ModelChoice } | { why: string } {
  const preset = PRESET_OF.get(ref.provider)
  const label = PRESETS.find(({ id }) => id === preset)?.label ?? ref.provider
  const provider = have.providers.find(
    ({ kind, origin, hasKey }) =>
      hasKey && preset !== undefined && presetOf(kind, origin)?.id === preset,
  )
  if (!provider) return { why: `Score has no key for ${label}.` }
  const model = ModelNameSchema.safeParse(ref.model)
  return model.success
    ? { choice: { providerId: provider.id, model: model.data } }
    : { why: 'Score can’t use a model with this name.' }
}

type FoundModel = Awaited<ReturnType<HermesSource['model']>>

function planModel(found: FoundModel, have: Have, coding: boolean) {
  const none = { model: null, codexModel: null, fallbacks: [] as ModelChoice[] }
  if (found === null) return { ...none, items: [] as CopyItem[] }
  const id = idMaker()
  const shown = (what: string, ref: ModelRef) => ({
    id: id(`${what}:${ref.provider}/${ref.model}`),
    label: `${ref.provider} · ${ref.model}`,
  })
  const main = shown('model', found)
  if (coding) {
    const offered = have.codexModels?.includes(found.model) === true
    const why = have.codexModels
      ? 'Codex doesn’t offer this model, so it uses its own choice.'
      : 'Score couldn’t read which models Codex offers, so it uses its own choice.'
    return {
      ...none,
      codexModel: offered ? found.model : null,
      items: [
        offered ? itemOf(main, 'copied') : itemOf(main, 'left', [why]),
        ...found.fallbacks.map((ref) =>
          itemOf(shown('spare', ref), 'left', ['Codex has no spare models.']),
        ),
      ],
    }
  }
  const at =
    found.signIn === 'chatgpt'
      ? { why: 'It uses your ChatGPT sign-in, which only Codex can use.' }
      : modelAt(found, have)
  const model = 'choice' in at ? at.choice : null
  const same = (a: ModelChoice, b: ModelChoice | null) =>
    a.providerId === b?.providerId && a.model === b.model
  const fallbacks: ModelChoice[] = []
  const items = [
    'choice' in at ? itemOf(main, 'copied') : itemOf(main, 'left', [at.why, 'Pick a model.']),
    ...found.fallbacks.map((ref) => {
      const spare = shown('spare', ref)
      const there = modelAt(ref, have)
      if ('why' in there) return itemOf(spare, 'left', [there.why])
      if ([model, ...fallbacks].some((one) => same(there.choice, one)))
        return itemOf(spare, 'left', ['The agent has this model already.'])
      if (fallbacks.length === 3)
        return itemOf(spare, 'left', ['An agent has at most 3 spare models.'])
      fallbacks.push(there.choice)
      return itemOf(spare, 'copied')
    }),
  ]
  return { ...none, model, fallbacks, items }
}

const byKey =
  <T>(key: (one: T) => string) =>
  (a: T, b: T) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0
const sorted = (texts: readonly string[]) => [...texts].sort()

/** One order whatever order it was read in. Notes, spare models and comments have an order of their own, which stays. */
export function inOrder(found: Found): Found {
  const each = <T, R>(read: Read<T>, change: (value: T) => R): Read<R> =>
    'error' in read ? read : { value: change(read.value) }
  const task = ({ board, id }: { board: string; id: string }) => JSON.stringify([board, id])
  return {
    ...found,
    skills: each(found.skills, (skills) =>
      skills
        .map((skill) => ({
          ...skill,
          files: [...skill.files].sort(byKey(({ path }) => path)),
          left: [...skill.left].sort(byKey(({ path, why }) => JSON.stringify([path, why]))),
        }))
        .sort(byKey((skill: FoundSkill) => JSON.stringify([skill.name, skill.files]))),
    ),
    jobs: each(found.jobs, (jobs) =>
      jobs.map((job) => ({ ...job, left: sorted(job.left) })).sort(byKey(({ id }) => id)),
    ),
    tasks: each(found.tasks, (tasks) =>
      tasks
        .map((one) => ({
          ...one,
          left: sorted(one.left),
          waitsFor: [...one.waitsFor].sort(byKey(task)),
        }))
        .sort(byKey(task)),
    ),
    extras: each(found.extras, (extras) => ({
      ...extras,
      approvals: sorted(extras.approvals),
      tools: sorted(extras.tools),
      channels: sorted(extras.channels),
    })),
  }
}

export function planCopy(given: Found, to: HermesCopyTarget, have: Have): CopyPlan {
  const found = inOrder(given)
  const coding = isCodingRuntime(to)
  const blockers: CopyBlocker[] = []
  const parts = {} as Parts
  /** The value, or the word that these parts couldn't be read. `needed`: no move without them. */
  function read<T>(part: Read<T>, names: readonly CopyPart[], needed: boolean): T | null {
    const failed = 'error' in part ? part.error : null
    for (const name of names) {
      parts[name] = { items: [], failed }
      if (failed !== null && needed)
        blockers.push({ kind: 'hermes_part', id: name, label: `Couldn’t read ${name}. ${failed}` })
    }
    return 'error' in part ? null : part.value
  }

  const foundTexts = read(found.texts, ['role', 'persona', 'instructions'], true)
  let texts: PlannedTexts = EMPTY
  if (foundTexts) {
    const planned = planTexts(foundTexts, coding, have.standardSouls)
    texts = planned.texts
    parts.role.items = planned.items.role
    parts.persona.items = planned.items.persona
    parts.instructions.items = planned.items.instructions
    blockers.push(...planned.tooLong)
  }

  const foundModel = read(found.model, ['model'], false)
  const { items: models, ...model } = planModel(foundModel, have, coding)
  parts.model.items = models

  const plan: Pick<CopyPlan, 'notes' | 'skills' | 'jobs' | 'tasks'> = {
    notes: [],
    skills: [],
    jobs: [],
    tasks: [],
  }
  const notes = read(found.notes, ['notes'], true) ?? []
  const skills = read(found.skills, ['skills'], false) ?? []
  const plannedNotes = planNotes(notes, have.notes)
  const plannedSkills = planSkills(skills, have.skills)
  const stays = (items: readonly CopyItem[], why: string) =>
    items.map((item) => itemOf(item, 'left', [why]))
  if (coding) {
    parts.notes.items = stays(plannedNotes.items, 'Codex has no notes.')
    parts.skills.items = stays(plannedSkills.items, 'Codex can’t use Score’s skills.')
  } else {
    plan.notes = plannedNotes.notes
    parts.notes.items = plannedNotes.items
    plan.skills = plannedSkills.skills
    parts.skills.items = plannedSkills.items
  }

  const jobId = idMaker()
  for (const job of read(found.jobs, ['jobs'], true) ?? []) {
    const label = job.name || job.id
    // Also one that isn't copied: the agent answers in Score then, and shouldn't go on working there unseen.
    if (job.enabled) blockers.push({ kind: 'hermes_job', id: job.id, label })
    const { result, why, text } = have.mapJob(job)
    const shown = {
      ...{ id: jobId(job.id), label, text: text ?? job.prompt },
      texts: [job.prompt, text ?? ''],
    }
    if (coding) {
      parts.jobs.items.push(itemOf(shown, 'left', ['Codex has no repeating jobs.']))
      continue
    }
    parts.jobs.items.push(itemOf(shown, result, [why]))
    if (result !== 'left') plan.jobs.push({ id: shown.id, job })
  }

  const taskId = idMaker()
  const tasks = read(found.tasks, ['tasks'], true) ?? []
  for (const task of tasks) {
    const mine = task.assignee === have.agentId
    const running = task.status === 'running'
    if (running && mine) blockers.push({ kind: 'hermes_task', id: task.id, label: task.title })
    const why = running
      ? 'This task is running in Hermes.'
      : coding
        ? 'Codex has no tasks.'
        : task.assignee === null && !have.last
          ? 'It is nobody’s. The last agent that moves can take it along.'
          : task.assignee !== null && !mine
            ? 'It belongs to another agent.'
            : null
    const {
      result,
      why: mapped,
      text,
    } = why === null ? have.mapTask(task, tasks) : { result: 'left' as const, why, text: null }
    const shown = {
      ...{ id: taskId(`${task.board}:${task.id}`), label: task.title, text: text ?? task.body },
      texts: [task.title, task.body, task.note ?? '', ...task.comments.map((one) => one.text)],
    }
    parts.tasks.items.push(itemOf(shown, result, [mapped]))
    if (result !== 'left') plan.tasks.push({ id: shown.id, task })
  }

  const extras = read(found.extras, ['approvals', 'tools', 'channels', 'sessions'], false)
  if (extras) {
    const left = (part: CopyPart, names: readonly string[], why: (name: string) => string) => {
      const id = idMaker()
      parts[part].items = names.map((name) =>
        itemOf({ id: id(name), label: name }, 'left', [why(name)]),
      )
    }
    left(
      'approvals',
      extras.approvals,
      () => 'Score asks again. You can allow things for a job as they come up.',
    )
    left('tools', extras.tools, () => 'Turn on what it needs on its page.')
    left(
      'channels',
      extras.channels,
      (name) => `It can’t be reached on ${name.charAt(0).toUpperCase()}${name.slice(1)} any more.`,
    )
    const n = extras.outsideSessions
    if (n === null) parts.sessions.failed = 'Score couldn’t count the chats outside Score.'
    else if (n > 0)
      left(
        'sessions',
        [n === 1 ? '1 chat outside Score' : `${n} chats outside Score`],
        () => 'Import the ones you want to keep on its page before you move it.',
      )
  }

  return {
    ...{ to, ...plan, parts, blockers, signIn: foundModel?.signIn ?? 'other' },
    profile: {
      ...{ ...texts, ...model, sandbox: 'docker', network: false, screen: false },
      ...{ servers: [], grants: [] },
    },
  }
}
