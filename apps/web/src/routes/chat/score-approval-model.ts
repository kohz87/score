import { canApprove, type Approval } from '@score/contract'
import { clock } from '../../live/resolved.ts'

export {
  approvalKind,
  boxFacts,
  boxReasons,
  boxWords,
  approvalReasons,
  canApprove,
  NOT_ALL_SEEN,
  placeLine,
  programFacts,
  UNKNOWN_PLACE,
} from '@score/contract'

// What the card of a Score agent's question says beside the words of `approval-words.ts` (contract): the parts only a page has.

export const isScoreApproval = (approval: Pick<Approval, 'origin'>) =>
  approval.origin === 'score-agent'

/** What `session` covers, in the server's words; null: the button isn't drawn. */
export const jobGrant = (approval: Approval) =>
  approval.choices.includes('session') && canApprove(approval) && approval.grant?.trim()
    ? approval.grant
    : null

/** Many lines, or few that wrap: about what twelve lines of the narrowest card hold. */
const LINES = 12
const NARROW = 36
export const isLongCall = (command: string) =>
  command.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / NARROW)), 0) >
  LINES

export const waitsUntil = ({ expiresAt }: Pick<Approval, 'expiresAt'>) =>
  expiresAt === null ? null : `Waits until ${clock(expiresAt)}`
