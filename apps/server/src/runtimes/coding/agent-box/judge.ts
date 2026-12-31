import { ASKS_FIRST, COMMAND_IN_BOX, UNTIL_TURN_ENDS } from '@score/contract'
import type { AskedQuestion } from '../asks/ask-session.ts'
import { folderOf } from '../asks/files.ts'
import { ruleOn } from '../asks/judge-command.ts'
import { judgeQuestion } from '../asks/question.ts'
import { no, ODD, type Asking, type Judged, type Question } from '../asks/question-types.ts'
import { shownText } from '../asks/shown.ts'
import { sha256 } from '../../score/tools/digest.ts'
import { NOT_SHOWN_TEXT } from '../../score/tools/card.ts'
import { isReader } from './leaving.ts'
import type { QuestionBox } from './turn-box.ts'

// The questions of a turn whose commands run in the box (decision 266).

const WORDS_MAX = 500
export const DOWNLOADS = 'May download packages from the npm registry'

const OUTSIDE = 'It lies outside the folder that the agent works in.'

const commandOf = ({ input }: AskedQuestion): { command: string; description: string } | null => {
  const { command, description = '' } = (input ?? {}) as Record<string, unknown>
  return typeof command === 'string' && command !== '' && typeof description === 'string'
    ? { command, description }
    : null
}

/** Not an ordinary question: a check or a rule wants a person to see this very command. */
const wantsPerson = ({ why }: AskedQuestion): boolean => why !== undefined && why.kind !== 'other'

/** One card for the whole job, whichever command came first. */
function judgeDownload(command: string, description: string): Judged {
  const shown = shownText(command)
  if (!shown) return no(NOT_SHOWN_TEXT.hidden_text)
  const words = shownText(description.trim().replace(/\s+/g, ' '))
  return {
    ...{ ok: true, title: DOWNLOADS, text: shown.text, hides: shown.hides },
    words: words?.text.slice(0, WORDS_MAX) || null,
    reason: 'For this job. The command stays in the box.',
    warnings: [],
    grant: 'Downloading packages from the npm registry, in the box',
    grantKey: sha256('coding-ask:npm-registry:v1'),
    digest: sha256('coding-ask:download:v1'),
    box: 'downloads',
  }
}

/** A check or a rule of the project wants a person to look. The command still runs in the box, so its yes is for nothing else. */
function judgeInside(question: AskedQuestion, at: Asking): Judged {
  const judged = judgeQuestion(question, at)
  if (!judged.ok) return judged
  return {
    ...{ ...judged, title: COMMAND_IN_BOX, box: 'stays' },
    // “On this computer” isn't why this one asks; the check's own words follow.
    reason: judged.reason.replace(ASKS_FIRST, () => '').trim(),
    grantKey: sha256(`coding-ask:in-box:v1\n${judged.grantKey}`),
    digest: sha256(`coding-ask:in-box:v1\n${judged.digest}`),
  }
}

/** A download that a person is to see: its yes is for this command, never for the job or another one (AB-11). */
function judgeSeenDownload(question: AskedQuestion, at: Asking): Judged {
  const judged = judgeInside(question, at)
  if (!judged.ok) return judged
  return {
    ...{ ...judged, title: DOWNLOADS, box: 'downloads', grant: null },
    reason: `${UNTIL_TURN_ENDS} The command stays in the box. ${judged.reason}`.trim(),
    digest: sha256(`coding-ask:seen-download:v1\n${judged.digest}`),
  }
}

export function judgeWithBox(box: QuestionBox, question: AskedQuestion, at: Asking): Judged {
  if (!box.staysIn(question)) {
    const judged = judgeQuestion(question, { ...at, folderOf })
    if (!judged.ok) return judged
    if (question.leaves) return { ...judged, box: 'leaves' }
    return isReader(question.tool) ? { ...judged, reason: OUTSIDE } : judged
  }
  const asked = commandOf(question)
  if (!asked) return no(ODD)
  // What the person or Score never allows is refused in the box too.
  const { decision } = ruleOn(asked.command, at)
  if (decision.do === 'block') return no(decision.text)
  const seen = wantsPerson(question)
  if (box.wantsDoor(question))
    return seen ? judgeSeenDownload(question, at) : judgeDownload(asked.command, asked.description)
  return seen ? judgeInside(question, at) : IN_BOX
}

const IN_BOX: Question = {
  inBox: true,
  ...{
    ok: true,
    title: COMMAND_IN_BOX,
    text: '',
    hides: false,
    words: null,
    reason: '',
  },
  ...{ warnings: [], grant: null, grantKey: '', digest: '' },
}

/** Nobody has to be asked. */
export const judgeInBox = (box: QuestionBox, question: AskedQuestion, judged: Question): boolean =>
  judged.inBox === true || box.readsOwn(question)
