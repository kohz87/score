import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import {
  meetStrangers,
  NO_MEMORY,
  outsideReached,
  strangersReached,
} from '../../../domain/connector-sign-in/strangers.ts'
import { mainAgent } from '../../../domain/main-agent/main.ts'
import { taskOfRun } from '../../../domain/score-tasks/belongs.ts'
import { isAgentMade } from '../../../domain/score-tasks/rows.ts'
import { capabilitiesOf } from '../../../engines/engine-of.ts'
import { HttpError } from '../../../errors.ts'
import { noteText } from '../../../domain/score-agents/memory-rows.ts'
import { factOf, holdsKey } from '../../../knowledge/memory/lines.ts'
import { foldPath, ABOUT, nameInFolder } from '../../../knowledge/memory/places.ts'
import { MEMORY_AWAY, title, type MemoryFile } from '../../../knowledge/memory/plan.ts'
import { suggest } from '../../../knowledge/memory/suggestions.ts'
import { MAX_FACT, NO_KEYS } from '../../../knowledge/memory/vault-memory.ts'
import type { KnowledgeVault } from '../../../knowledge/vault.ts'
import type { OwnTool } from '../tool-specs.ts'
import { take } from './allowed.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import { REMEMBER_TOOL } from './names.ts'
import { ownCaller } from './own-tools.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// What an agent writes into its own memory. Whose memory it is comes from the run's row, never from the model.

/** Facts written and forgotten in one turn, together; suggestions count too. */
export const MEMORY_WRITES_A_TURN = 10

const NOTE = 'as it stands in your notes, for example `About its work`'
const REMEMBER = z.strictObject({
  text: z.string().describe(`One fact in a short sentence, at most ${MAX_FACT} characters.`),
  about: z
    .enum(['work', 'person'])
    .describe('`person` for a fact about the person you work for, `work` for everything else.'),
  note: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Only for a longer subject: the name of another note of yours, or of a new one. You get its name in every chat and read it with `recall`.',
    ),
})
const FORGET = z.strictObject({
  note: z.string().max(400).describe(`The name of the note, ${NOTE}.`),
  text: z.string().describe('The line to forget, exactly as it stands in the note.'),
})
const RECALL = z.strictObject({
  note: z
    .string()
    .max(400)
    .describe('The name of the note, as it stands in the list, or words to search your notes for.'),
})
export const RECALL_TOOL = 'recall'
const WRITES: readonly OwnTool[] = [
  {
    name: REMEMBER_TOOL,
    description:
      'Keeps a fact for every later chat, as a line of one of your notes. Use it for what lasts: a decision, a preference, how something works here. Not for what only this chat needs, and never for a key or a password. The person sees every note and can change or forget it.',
    parameters: parametersOf(REMEMBER),
  },
  {
    name: 'forget',
    description: 'Takes a line out of one of your notes, because it is wrong or no longer needed.',
    parameters: parametersOf(FORGET),
  },
]
const READS: readonly OwnTool[] = [
  {
    name: RECALL_TOOL,
    description:
      'Reads one of your own notes that you only have the name of. With words instead of a name it lists the notes that have them.',
    parameters: parametersOf(RECALL),
  },
]
const WRITE_NAMES: readonly string[] = WRITES.map(({ name }) => name)
export const MEMORY_TOOL_NAMES: readonly string[] = [...WRITE_NAMES, RECALL_TOOL]

const JobSourceRow = z.object({
  sourced: z.int().transform((value) => value === 1),
  kind: z.string().nullable(),
  startedBy: z.string().nullable(),
})

const OUTSIDE = 'Memory can’t be written in this chat.'
const TOO_MANY = `Only ${MEMORY_WRITES_A_TURN} facts can be written or forgotten in one turn.`
/** After a web page or, on Home, a mail the words may be theirs (R3-13h). The person decides. */
const SUGGESTED =
  'This chat holds words from outside, from the web, mail or events, so it isn’t in your memory yet. The person sees it as a suggestion and decides.'
/** Thrown under the vault's lock when words from outside came while the write waited for it. */
class OutsideCame extends Error {}
const KEPT =
  'Taken out of the note. The person wrote that line, so an older version stays in the history of the note for them.'
const TOO_MANY_WAIT = 'Too many suggestions wait for the person already.'
/** The most of a note that one reading gives. */
const RECALL_LETTERS = 40_000
const MAX_FOUND = 40

/** The main agent's own chat with the person. */
function isHome(sqlite: DatabaseSync, { agentId, jobId }: { agentId: string; jobId: string }) {
  const main = mainAgent(sqlite)
  return main?.agentId === agentId && main.jobId === jobId
}

/**
 * Null: this open turn may write. In a job that a trigger started, the text of strangers could write itself into every later
 * chat. A kind of source that isn't known here counts as one. So does a task that an agent made, or that builds on one: a
 * trigger's text may have made the agent do that. Words of strangers end it too, but on Home, which is one ongoing chat, the
 * main agent could then never learn again: there it becomes a suggestion, as after the web.
 */
function refusalFor(sqlite: DatabaseSync, run: { agentId: string; runId: string }): string | null {
  const caller = ownCaller(sqlite, run)
  if (!caller) return TURN_STOPPED
  const job = JobSourceRow.parse(
    sqlite
      .prepare(
        `SELECT source IS NOT NULL AS sourced, json_extract(source, '$.kind') AS kind,
           json_extract(source, '$.triggerId') AS startedBy FROM jobs WHERE id = ?`,
      )
      .get(caller.jobId),
  )
  if (!isHome(sqlite, caller) && strangersReached(sqlite, { jobId: caller.jobId })) return NO_MEMORY
  if (job.sourced && job.kind !== 'schedule' && job.kind !== 'task') return OUTSIDE
  // A task in a Direct chat has no job of its own. The job of an earlier try still names its task.
  const task = taskOfRun(sqlite, run.runId) ?? (job.kind === 'task' ? (job.startedBy ?? '') : null)
  return task !== null && isAgentMade(sqlite, task) ? OUTSIDE : null
}

/** For the gate, which knows the agent only; the runner looks at the turn itself. Null: not one of these tools. */
export const memoryRight = (
  sqlite: DatabaseSync,
  agentId: string,
  name: string,
): GateFacts['own'] =>
  !MEMORY_TOOL_NAMES.includes(name)
    ? null
    : capabilitiesOf(sqlite, agentId)?.memory
      ? 'allowed'
      : 'not_allowed'

/** The tools this turn has. A helper works inside its parent's run, so whoever starts one says so. */
export const memorySpecs = (
  sqlite: DatabaseSync,
  run: { agentId: string; runId: string; helper?: boolean },
): readonly OwnTool[] =>
  run.helper || !capabilitiesOf(sqlite, run.agentId)?.memory
    ? []
    : refusalFor(sqlite, run) === null
      ? [...WRITES, ...READS]
      : ownCaller(sqlite, run)
        ? READS
        : []

/** Names of notes with all of these words in their name, tags or text. */
function matching(files: readonly MemoryFile[], wanted: string): string[] {
  const words = foldPath(wanted).split(/\s+/).filter(Boolean)
  const found = files.filter(({ name, tags, body, problem }) => {
    const text = foldPath([name, ...tags, body].join('\n'))
    return problem === null && words.length > 0 && words.every((word) => text.includes(word))
  })
  const names = found.slice(0, MAX_FOUND).map(({ name }) => `- ${title(name)}`)
  const more = found.length - names.length
  return more > 0 ? [...names, `- and ${more} more: give more words`] : names
}

const writesOf = (sqlite: DatabaseSync, runId: string): number =>
  (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS writes FROM tool_calls
         WHERE run_id = ? AND status = 'ok' AND tool IN (SELECT value FROM json_each(?))`,
      )
      .get(runId, JSON.stringify(WRITE_NAMES)) as { writes: number }
  ).writes

export function createMemoryTools(deps: {
  db: ScoreDb
  now(this: void): number
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
  /** Asked at each call: Knowledge is opened after the engine, and may be off. */
  vault(this: void): KnowledgeVault | undefined
}): ToolRunner {
  const { db } = deps
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: deps.toolText(Buffer.from(text)),
  })
  /** Thrown out of the middle of a write; its words are for the model. */
  const refuse = (why: string) => new HttpError(409, 'not_now', why)

  async function recall(run: { agentId: string; runId: string }, args: Record<string, unknown>) {
    const checked = checkedArguments(RECALL, args)
    if (!checked.ok) return answer('error', checked.text)
    const vault = deps.vault()
    const wanted = foldPath(checked.args.note.trim())
    const found = db.tx((sqlite) => {
      if (!ownCaller(sqlite, run)) throw refuse(TURN_STOPPED)
      const look = vault?.memoryOf(sqlite, run.agentId)
      const file = look?.files.find(({ name }) => foldPath(name) === wanted)
      // A note that the person moved here can hold words of a mail.
      if (file) meetStrangers(sqlite, run, [{ kind: 'note', id: file.path }])
      return { look, file }
    })
    if (!found.look) return answer('error', MEMORY_AWAY)
    if (!found.file) {
      const names = matching(found.look.files, checked.args.note)
      return names.length === 0
        ? answer('error', 'You have no such note, and none that says this.')
        : answer('ok', `No note has this name. These have the words:\n${names.join('\n')}`)
    }
    if (found.file.problem) return answer('error', 'This note can’t be read. The person sees why.')
    const letters = Array.from(found.file.body.trim())
    const cut = letters.length > RECALL_LETTERS
    const text = cut ? letters.slice(0, RECALL_LETTERS).join('') : letters.join('')
    return answer('ok', cut ? `${text}\n\n(The rest of this note was left out.)` : text)
  }

  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'own' || !MEMORY_TOOL_NAMES.includes(call.name))
        throw new Error('This runner is for memory only')
      const { agentId, runId } = allowed

      /** Asked before, and again right before a file changes: the turn may end at any other moment. */
      const mayWrite = (sqlite: DatabaseSync): { jobId: string } => {
        const refusal = signal.aborted ? TURN_STOPPED : refusalFor(sqlite, { agentId, runId })
        if (refusal !== null) throw refuse(refusal)
        if (writesOf(sqlite, runId) >= MEMORY_WRITES_A_TURN) throw refuse(TOO_MANY)
        return ownCaller(sqlite, { agentId, runId })!
      }
      const assertStill = () => {
        const { jobId } = db.read(mayWrite)
        if (db.read((sqlite) => outsideReached(sqlite, { jobId }))) throw new OutsideCame()
      }
      /** Null: only words from inside are in this chat, so it is written at once. */
      const asSuggestion = (kind: 'add' | 'forget', note: string, text: string) =>
        db.tx((sqlite) => {
          const { jobId } = mayWrite(sqlite)
          if (!outsideReached(sqlite, { jobId })) return null
          const ask = { agent_id: agentId, kind, note, text, runId }
          return suggest(sqlite, ask, new Date(deps.now()).toISOString())
            ? answer('ok', SUGGESTED)
            : answer('error', TOO_MANY_WAIT)
        })
      /** Does it, or makes it a suggestion when words from outside came first: then the person really gets one. */
      const unlessOutsideCame = async (
        kind: 'add' | 'forget',
        [note, text]: [string, string],
        write: () => Promise<ToolResult>,
      ): Promise<ToolResult> => {
        const waits = asSuggestion(kind, note, text)
        if (waits) return waits
        try {
          return await write()
        } catch (error) {
          if (!(error instanceof OutsideCame)) throw error
          return asSuggestion(kind, note, text) ?? answer('error', TURN_STOPPED)
        }
      }
      const author = { agentId }
      try {
        if (call.name === RECALL_TOOL) return await recall({ agentId, runId }, call.args)
        const vault = deps.vault()
        if (call.name === 'forget') {
          const checked = checkedArguments(FORGET, call.args)
          if (!checked.ok) return answer('error', checked.text)
          const { note, text } = checked.args
          const found = db.read((sqlite) => {
            const look = vault?.memoryOf(sqlite, agentId)
            if (!vault || !look) throw refuse(MEMORY_AWAY)
            const hash = vault.memoryFact(look, note, text)
            return hash && { hash, path: vault.memoryPath(look.folder!, note) }
          })
          if (!found) return answer('error', 'There is no such line in that note.')
          const { path, hash } = found
          return await unlessOutsideCame('forget', [nameInFolder(path), text], async () => {
            const done = await vault!.agentForgets(path, hash, author, assertStill)
            return done === 'missing'
              ? answer('error', 'There is no such line in that note.')
              : answer('ok', done === 'kept' ? KEPT : 'Forgotten.')
          })
        }
        const checked = checkedArguments(REMEMBER, call.args)
        if (!checked.ok) return answer('error', checked.text)
        const { text, about, note = ABOUT[about] } = checked.args
        // What could never be kept isn't suggested either.
        const fact = factOf(noteText(text))
        if (fact === '') return answer('error', 'A note needs a text.')
        if (Array.from(fact).length > MAX_FACT)
          return answer('error', `One fact can have at most ${MAX_FACT} characters.`)
        if (holdsKey(`${note}\n${text}`)) return answer('error', NO_KEYS)
        return await unlessOutsideCame('add', [note, fact], async () => {
          if (!vault) return answer('error', MEMORY_AWAY)
          const ask = { agentId, text, note, author, runId, assertStill }
          const { path, isNew } = await vault.remember(ask)
          const place = `“${nameInFolder(path)}”`
          return answer('ok', isNew ? `Noted in ${place}.` : `${place} says that already.`)
        })
      } catch (error) {
        if (error instanceof HttpError) return answer('error', error.message)
        throw error
      }
    },
  }
}
