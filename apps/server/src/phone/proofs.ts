import { createHash, createHmac, randomBytes, timingSafeEqual, verify } from 'node:crypto'
import type {
  AppApproval,
  AppCalls,
  AppStartCard,
  AppStartRequest,
  ModelChoice,
} from '@score/contract'
import { readSpki } from './keys.ts'

// What Score and a phone prove to each other above TLS (decision 232). node:crypto does the cryptography; here is only which bytes go
// in. docs/APP-API.md writes them down with worked examples, for the phone makes the same bytes.

/**
 * One reading only: each field with its length before it, so that no two lists of fields give the same bytes. The first field says
 * what is being proved, so that no proof counts as another.
 */
export function canonical(purpose: string, fields: readonly (string | Uint8Array)[]): Buffer {
  const parts: Buffer[] = []
  for (const field of [purpose, ...fields]) {
    const bytes = typeof field === 'string' ? Buffer.from(field, 'utf8') : Buffer.from(field)
    const size = Buffer.alloc(4)
    size.writeUInt32BE(bytes.length)
    parts.push(size, bytes)
  }
  return Buffer.concat(parts)
}

const mac = (secret: Uint8Array, bytes: Buffer) =>
  createHmac('sha256', secret).update(bytes).digest()
export const sameBytes = (one: Uint8Array, other: Uint8Array) =>
  one.length === other.length && timingSafeEqual(one, other)

/** Both ends of the connection as each side sees them, and what the phone says of itself. */
export interface Linking {
  /** SPKI of the key in Score's certificate, and of the one in the phone's. TLS has proved that each side has its key. */
  score: Uint8Array
  phone: Uint8Array
  name: string
  /** SPKI of the second key, or empty. */
  approval: Uint8Array
}
const said = ({ score, phone, name, approval }: Linking) => [score, phone, name, approval]

export const phoneProof = (secret: Uint8Array, linking: Linking) =>
  mac(secret, canonical('score link phone v1', said(linking)))
/** `nonce` is made after the phone has said everything, so nobody can choose their words to get a number they want. */
export const scoreProof = (secret: Uint8Array, linking: Linking, nonce: Uint8Array) =>
  mac(secret, canonical('score link score v1', [...said(linking), nonce]))
export const newNonce = () => randomBytes(32)

/** Six digits for the eyes, on both screens. */
export function linkNumber(secret: Uint8Array, linking: Linking, nonce: Uint8Array): string {
  const bytes = mac(secret, canonical('score link number v1', [...said(linking), nonce]))
  const digits = String(Number(bytes.readBigUInt64BE() % 1_000_000n)).padStart(6, '0')
  return `${digits.slice(0, 3)} ${digits.slice(3)}`
}

const signed = (key: Uint8Array, bytes: Buffer, signature: string): boolean => {
  const publicKey = readSpki(Buffer.from(key))
  if (!publicKey) return false
  try {
    const raw = Buffer.from(signature, 'base64url')
    return verify('sha256', bytes, { key: publicKey, dsaEncoding: 'der' }, raw)
  } catch {
    return false
  }
}

/** The phone has the second key, and its owner's finger was on it. */
export const approvalKeyProved = (linking: Linking, signature: string) =>
  signed(linking.approval, canonical('score link approval key v1', said(linking)), signature)

type Shown = Omit<AppApproval, 'digest' | 'onlyInScore' | 'kind' | 'forJob'>
/** What may be missing: "0", or "1" and then the words. */
const maybe = (words: string | null) => (words === null ? '0' : `1${words}`)
/** Each list with its length before it, so that nothing of one call can stand as part of the next. */
const listFields = ({ asks, server, tool, calls, yes }: AppCalls): string[] => [
  ...[asks, server, tool, String(calls.length)],
  ...calls.flatMap(({ n, open, names, args, shown, said }) => [
    ...[String(n), open ? '1' : '0', shown, maybe(said), String(names.length)],
    ...names.flatMap(({ what, who, when }) => [what, maybe(who), maybe(when)]),
    ...[String(args.length), ...args.flatMap(({ name, value }) => [name, value])],
  ]),
  ...(yes === null ? ['0'] : ['1', yes.question, yes.answer, yes.sends]),
]
/** Everything the card shows, in the order in which it shows it. `forJob` is signed by itself: an app from before doesn't know it. */
export const cardDigest = (card: Shown): string => {
  const above = [
    ...[card.id, card.agentId, card.agentName, card.title, card.command],
    ...[card.at, card.until ?? '', card.chatId ?? ''],
  ]
  const { lines, list } = card
  return createHash('sha256')
    .update(
      list
        ? canonical('score approval list v1', [
            ...[...above, String(lines.length), ...lines],
            ...listFields(list),
          ])
        : canonical('score approval card v1', [...above, ...lines]),
    )
    .digest('hex')
}
/**
 * What the finger says yes to: this card, and of one with a list these calls (`ticked`, from the smallest up). With `covers` it is the
 * wider yes, for the rest of the job, to exactly these words.
 */
export interface Approved {
  phoneId: string
  approvalId: string
  digest: string
  ticked?: readonly number[] | undefined
  covers?: string | undefined
}
export function approvalBytes({ phoneId, approvalId, digest, ticked, covers }: Approved): Buffer {
  const card = [phoneId, approvalId, digest]
  if (covers !== undefined) return canonical('score approve for job v1', [...card, covers])
  if (ticked) return canonical('score approve calls v1', [...card, ...ticked.map(String)])
  return canonical('score approve v1', card)
}
export const approvalSigned = (key: Uint8Array, approved: Approved, signature: string) =>
  signed(key, approvalBytes(approved), signature)

/** All that a card with a Start shows, in the order in which it shows it: how many there are stands before each list. */
export const startDigest = (card: Omit<AppStartCard, 'digest' | 'onlyInScore'>): string => {
  const { after, folders, parts } = card
  return createHash('sha256')
    .update(
      canonical('score start card v1', [
        ...[card.id, card.key, card.title, card.agentId, card.agentName, maybe(card.chatName)],
        ...[card.changedAt, card.kind, card.why, maybe(card.at), maybe(card.late), card.rule],
        ...[String(after.length), ...after, String(folders.length), ...folders],
        String(parts.length),
        ...parts.flatMap(({ kind, from, lead, text, quoted, outside }) => [
          ...[kind, maybe(from), lead, text, quoted ? '1' : '0', outside ? '1' : '0'],
        ]),
      ]),
    )
    .digest('hex')
}
/** What the finger says yes to: these cards and no other, and whether at once. */
export type ToStart = Pick<AppStartRequest, 'tasks' | 'now'> & { phoneId: string }
export const startBytes = ({ phoneId, now, tasks }: ToStart) =>
  canonical('score start tasks v1', [
    ...[phoneId, now ? '1' : '0', String(tasks.length)],
    ...tasks.flatMap(({ id, digest }) => [id, digest]),
  ])
export const startSigned = (key: Uint8Array, asked: ToStart, signature: string) =>
  signed(key, startBytes(asked), signature)

/**
 * What the finger says yes to about the agents (decision 235). Each act has a purpose of its own and names what the phone showed: the
 * `pausedAt` it ends, or the model and the time of the settings that it changes.
 */
export type AgentsYes =
  | { act: 'resume_all'; seen: string }
  | { act: 'resume'; agentId: string; seen: string }
  | { act: 'model'; agentId: string; seen: string; from: ModelChoice; to: ModelChoice }
export function agentsYesBytes(phoneId: string, yes: AgentsYes): Buffer {
  if (yes.act === 'resume_all') return canonical('score resume all v1', [phoneId, yes.seen])
  if (yes.act === 'resume')
    return canonical('score resume agent v1', [phoneId, yes.agentId, yes.seen])
  return canonical('score change model v1', [
    ...[phoneId, yes.agentId, yes.seen, yes.from.providerId, yes.from.model],
    ...[yes.to.providerId, yes.to.model],
  ])
}
export const agentsYesSigned = (
  key: Uint8Array,
  phoneId: string,
  yes: AgentsYes,
  signature: string,
) => signed(key, agentsYesBytes(phoneId, yes), signature)
