import type { CodeAsk } from '@score/contract'

// The words of an ask (RT.U4-8). Pure. No name of a branch, a file or a commit goes into one of these sentences: those are
// the agents' words and stand in blocks of their own.

export const KIND_NAME = { push: 'Push', pull: 'Pull', command: 'Command' } as const
export const REFUSE = 'Refuse'

const some = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`
export const commitCount = (count: number) => some(count, 'commit', 'commits')
export const fileCount = (count: number) => some(count, 'file', 'files')

/** The button that says yes. */
export function allowLabel(ask: CodeAsk): string {
  if (ask.kind === 'command') return 'Run it'
  if (ask.kind === 'pull') return 'Pull'
  return ask.card.keys.length > 0 ? 'Push anyway' : `Push ${commitCount(ask.card.commits.length)}`
}

const NOT_DONE = {
  push: 'Nothing was pushed.',
  pull: 'Nothing was pulled.',
  command: 'It didn’t run.',
}
const UNDER_WAY = {
  push: 'You said yes. Pushing…',
  pull: 'You said yes. Pulling…',
  command: 'You said yes. The terminal shows how it goes.',
}
const ENDED = {
  push: {
    ok: 'The push is done.',
    failed: 'Nothing was pushed.',
    unknown: 'Score can’t tell whether it was pushed. Look at the remote first.',
  },
  pull: {
    ok: 'The pull is done.',
    failed: 'The pull didn’t go through.',
    unknown: 'Score can’t tell whether it was pulled. Look at the folder first.',
  },
}

/** How it stands with an ask that is closed; null while it waits for an answer. */
export function closedWords(ask: CodeAsk): string | null {
  const { kind, state, result } = ask
  if (state === 'open') return null
  if (state === 'refused') return `You said no. ${NOT_DONE[kind]}`
  if (state === 'expired') return `This question has expired. ${NOT_DONE[kind]}`
  return result === null || kind === 'command' ? UNDER_WAY[kind] : ENDED[kind][result.state]
}

const isRemote = (ask: CodeAsk): ask is Extract<CodeAsk, { kind: 'push' | 'pull' }> =>
  ask.kind !== 'command'

/** The push or pull of this folder that the page still has something to say about: the last one. */
export function lastRemote(asks: readonly CodeAsk[], ref: string) {
  const last = asks.filter(isRemote).filter(({ folder }) => folder === ref)
  return last
    .sort((a, b) => a.at.localeCompare(b.at))
    .filter(({ state }) => state !== 'refused' && state !== 'expired')
    .at(-1)
}

/** The same question, still open: a second press shows it instead of asking twice. */
export const sameOpen = (
  asks: readonly CodeAsk[],
  { kind, ref, branch, head }: { kind: 'push' | 'pull'; ref: string; branch: string; head: string | null }, // prettier-ignore
) =>
  asks.find(
    (ask) =>
      ask.kind === kind &&
      ask.folder === ref &&
      ask.state === 'open' &&
      ask.card.branch === branch &&
      (ask.kind === 'pull' || ask.card.commits[0]?.id === head),
  )
