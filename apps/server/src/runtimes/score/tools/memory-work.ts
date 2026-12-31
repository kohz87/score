import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import { meetStrangers } from '../../../domain/connector-sign-in/strangers.ts'
import { noteText } from '../../../domain/score-agents/memory-rows.ts'
import { HttpError } from '../../../errors.ts'
import { factOf, holdsKey } from '../../../knowledge/memory/lines.ts'
import { ABOUT, foldPath, nameInFolder } from '../../../knowledge/memory/places.ts'
import { MEMORY_AWAY, title, type MemoryFile } from '../../../knowledge/memory/plan.ts'
import { suggest } from '../../../knowledge/memory/suggestions.ts'
import { MAX_FACT, NO_KEYS } from '../../../knowledge/memory/vault-memory.ts'
import type { KnowledgeVault } from '../../../knowledge/vault.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments } from './checked-arguments.ts'
import { REMEMBER_TOOL } from './names.ts'
import type { ToolResult } from './types.ts'

// What `remember`, `forget` and `recall` do, whichever engine the agent runs on. Whose memory it is, whether the turn may write and
// whether the person decides first comes from the engine's side (`MemoryTurn`), never from the arguments.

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
export const FORGET_TOOL = 'forget'
export const RECALL_TOOL = 'recall'
export const MEMORY_TOOLS = {
  [REMEMBER_TOOL]: {
    input: REMEMBER,
    description:
      'Keeps a fact for every later chat, as a line of one of your notes. Use it for what lasts: a decision, a preference, how something works here. Not for what only this chat needs, and never for a key or a password. The person sees every note and can change or forget it.',
  },
  [FORGET_TOOL]: {
    input: FORGET,
    description: 'Takes a line out of one of your notes, because it is wrong or no longer needed.',
  },
  [RECALL_TOOL]: {
    input: RECALL,
    description:
      'Reads one of your own notes that you only have the name of. With words instead of a name it lists the notes that have them.',
  },
} as const
export type MemoryToolName = keyof typeof MEMORY_TOOLS

const TOO_MANY = `Only ${MEMORY_WRITES_A_TURN} facts can be written or forgotten in one turn.`
/** Thrown under the vault's lock when words from outside came while the write waited for it. */
class OutsideCame extends Error {}
const KEPT =
  'Taken out of the note. The person wrote that line, so an older version stays in the history of the note for them.'
const TOO_MANY_WAIT = 'Too many suggestions wait for the person already.'
/** The most of a note that one reading gives. */
const RECALL_LETTERS = 40_000
const MAX_FOUND = 40

/** One turn of an agent, as its engine knows it. */
export interface MemoryTurn {
  agentId: string
  runId: string
  /** The chat of the turn while it is open; null: it has ended. */
  jobOf(sqlite: DatabaseSync): string | null
  /** Null: it may write. */
  refusal(sqlite: DatabaseSync): string | null
  /** How much it has written and forgotten. */
  writes(sqlite: DatabaseSync): number
  /** Null: only words from inside are in this chat, so it is written at once. Else what the agent is told: the person decides. */
  waits(sqlite: DatabaseSync, jobId: string): string | null
  /** Said when it wants to forget a line of the person, who then decides. Absent: it may, and the line stays as an older version. */
  asksForPersons?: string
  /** In the write that makes a suggestion. */
  suggested?(sqlite: DatabaseSync): void
}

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

export function createMemoryWork(deps: {
  db: ScoreDb
  now(this: void): number
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
  /** Asked at each call: Knowledge is opened after the engine, and may be off. */
  vault(this: void): KnowledgeVault | undefined
}) {
  const { db } = deps
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: deps.toolText(Buffer.from(text)),
  })
  /** Thrown out of the middle of a write; its words are for the model. */
  const refuse = (why: string) => new HttpError(409, 'not_now', why)

  async function recall(run: MemoryTurn, args: Record<string, unknown>) {
    const checked = checkedArguments(RECALL, args)
    if (!checked.ok) return answer('error', checked.text)
    const vault = deps.vault()
    const wanted = foldPath(checked.args.note.trim())
    const found = db.tx((sqlite) => {
      if (run.jobOf(sqlite) === null) throw refuse(TURN_STOPPED)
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
    async run(
      turn: MemoryTurn,
      name: MemoryToolName,
      args: Record<string, unknown>,
      signal: AbortSignal,
    ): Promise<ToolResult> {
      const { agentId, runId } = turn

      /** Asked before, and again right before a file changes: the turn may end at any other moment. */
      const mayWrite = (sqlite: DatabaseSync): string => {
        const refusal = signal.aborted ? TURN_STOPPED : turn.refusal(sqlite)
        if (refusal !== null) throw refuse(refusal)
        if (turn.writes(sqlite) >= MEMORY_WRITES_A_TURN) throw refuse(TOO_MANY)
        return turn.jobOf(sqlite)!
      }
      const assertStill = () => {
        const jobId = db.read(mayWrite)
        if (db.read((sqlite) => turn.waits(sqlite, jobId)) !== null) throw new OutsideCame()
      }
      /** `always`: it is one whatever the chat has read, for this reason. */
      const asSuggestion = (
        kind: 'add' | 'forget',
        note: string,
        text: string,
        always: string | null = null,
      ) =>
        db.tx((sqlite) => {
          const why = turn.waits(sqlite, mayWrite(sqlite)) ?? always
          if (why === null) return null
          const ask = { agent_id: agentId, kind, note, text, runId }
          if (!suggest(sqlite, ask, new Date(deps.now()).toISOString()))
            return answer('error', TOO_MANY_WAIT)
          turn.suggested?.(sqlite)
          return answer('ok', why)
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
        if (name === RECALL_TOOL) return await recall(turn, args)
        const vault = deps.vault()
        if (name === FORGET_TOOL) {
          const checked = checkedArguments(FORGET, args)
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
            const asks = turn.asksForPersons
            const done = await vault!.agentForgets(path, hash, author, assertStill, {
              keepPersons: asks !== undefined,
            })
            if (done === 'persons') return asSuggestion('forget', nameInFolder(path), text, asks)!
            return done === 'missing'
              ? answer('error', 'There is no such line in that note.')
              : answer('ok', done === 'kept' ? KEPT : 'Forgotten.')
          })
        }
        const checked = checkedArguments(REMEMBER, args)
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
