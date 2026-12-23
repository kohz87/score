import type { CodeAsk } from '@score/contract'
import { redactKeys } from '../../redact-keys.ts'
import { plainOutput } from '../../runtimes/score/sandbox/clean-pieces.ts'
import type { GitEnd } from './remote-git.ts'

// How a push or a fetch ended, as a person reads it (RT.U4-5). Pure. A sentence of Score's, and then Git's own words, in which
// the remote's stand too. "Failed" is only said when nothing can have arrived; whatever isn't sure is "unknown".

export type Result = NonNullable<CodeAsk['result']>

const WORDS_MAX = 2000
export const LOOK_FIRST = 'Look at the remote before you push again.'

/** The last of what Git printed, whole lines, without keys and control codes. */
export function gitWords(...printed: Buffer[]): string {
  const text = printed
    .map((part) => plainOutput(part.toString('utf8')).trim())
    .filter(Boolean)
    .join('\n')
  const clean = redactKeys(text)
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
  if (clean.length <= WORDS_MAX) return clean
  const end = clean.slice(-WORDS_MAX)
  return `…\n${end.slice(end.indexOf('\n') + 1)}`
}
const withWords = (sentence: string, ...printed: Buffer[]) => {
  const words = gitWords(...printed)
  return words === '' ? sentence : `${sentence}\n${words}`
}

/** Each of these is said before anything is sent. The first that fits. */
const BEFORE: readonly (readonly [RegExp, (again: string) => string])[] = [
  [
    /REMOTE HOST IDENTIFICATION HAS CHANGED/,
    () =>
      'The host isn’t the one this computer knows by this name, so nothing was sent. Find out why before you try again.',
  ],
  [
    /Host key verification failed/,
    (again) =>
      `This computer doesn’t know this host yet. Connect to it once in your own terminal and look at its key, then press ${again} again.`,
  ],
  [
    /could not read (?:Username|Password)|terminal prompts disabled|Authentication failed|Permission denied \(|returned error: 401/,
    (again) => `Sign in to Git in your own terminal once, then press ${again} again.`,
  ],
  [
    /returned error: 403|^(?:ERROR: )?Permission to .* denied/m,
    () => 'Your Git sign-in isn’t allowed to do this at the remote.',
  ],
  [
    /returned error: 30\d|unable to update url base from redirection|redirect/i,
    () =>
      'This address sends on to another one, which Score doesn’t follow. Give the folder’s remote its new address.',
  ],
  [
    /Could not resolve host|Failed to connect|Could not connect|Connection (?:refused|timed out)|Network is unreachable|No route to host/i,
    () => 'Score couldn’t reach the remote.',
  ],
  [
    /repository .*not found|does not appear to be a git repository|returned error: 404/i,
    () => 'There is no repository at this address, or your sign-in can’t see it.',
  ],
  [
    /transport '.*' not allowed/,
    () => 'Code pushes to and pulls from https and ssh addresses only.',
  ],
  [/unable to access|Could not read from remote repository/, () => 'Git couldn’t open the remote.'],
]
/** The connection broke after it was open: whatever else is said, the commits may have arrived. */
const BROKE = /^error: RPC failed|^Read from remote host|^client_loop:|remote end hung up/m
const LINE_MAX = 1000
/** Git's own lines: those that begin with `remote:` are the other side's. */
const ownLines = (err: Buffer): string =>
  plainOutput(err.toString('utf8'))
    .split('\n')
    .filter((line) => !line.startsWith('remote:'))
    .map((line) => line.slice(0, LINE_MAX))
    .join('\n')
const before = (end: GitEnd, again: string): string | null =>
  BEFORE.find(([pattern]) => pattern.test(ownLines(end.err)))?.[1](again) ?? null

const NOT_STARTED = 'Git didn’t start, so nothing was done.'

export function pushResult(end: GitEnd, branch: string): Result {
  const said = (state: Result['state'], sentence: string): Result => ({
    ...{ state, text: withWords(sentence, end.out, end.err) },
  })
  if (end.why === 'not_started') return { state: 'failed', text: NOT_STARTED }
  // `<flag> TAB <from>:<to> TAB <what>`: only one branch was asked for.
  const [, flag, what = ''] =
    /^([ +\-*!=])\t[^\t\n]*:refs\/heads\/[^\t\n]*\t([^\n]*)$/m.exec(end.out.toString('utf8')) ?? []
  if (flag === '!' && !what.startsWith('[remote failure]')) {
    if (/\((?:fetch first|non-fast-forward)\)/.test(what))
      return said(
        'failed',
        `The remote has commits on “${branch}” that this folder doesn’t have, so nothing was pushed. Pull first.`,
      )
    return said('failed', 'The remote didn’t take it.')
  }
  if (end.code === 0 && flag === '=')
    return said('ok', `The remote had all of it already on “${branch}”.`)
  if (end.code === 0 && (flag === ' ' || flag === '*')) return said('ok', `Pushed to “${branch}”.`)
  if (end.why === 'late')
    return said('unknown', `This took longer than 2 minutes and was stopped. ${LOOK_FIRST}`)
  if (end.why === 'stopped')
    return said('unknown', `Score was stopped while it pushed. ${LOOK_FIRST}`)
  const why = flag === undefined && !BROKE.test(ownLines(end.err)) ? before(end, 'Push') : null
  return why === null
    ? said('unknown', `Score can’t tell whether this arrived. ${LOOK_FIRST}`)
    : said('failed', why)
}

/** Why nothing was fetched. A fetch only reads, so that is all there is to say. */
export function fetchProblem(end: GitEnd, branch: string): Result {
  const said = (sentence: string): Result => ({
    ...{ state: 'failed', text: withWords(sentence, end.err) },
  })
  if (end.why === 'not_started') return { state: 'failed', text: NOT_STARTED }
  if (end.why === 'late')
    return said('This took longer than 2 minutes and was stopped. Nothing was changed.')
  if (end.why === 'stopped') return said('Score was stopped while it pulled. Nothing was changed.')
  if (/couldn't find remote ref/.test(ownLines(end.err)))
    return said(`The remote has no branch “${branch}” yet.`)
  return said(before(end, 'Pull') ?? 'Git couldn’t pull, so nothing was changed.')
}
