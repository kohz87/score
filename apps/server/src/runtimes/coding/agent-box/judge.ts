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
  if (box.wantsDoor(question)) return judgeDownload(asked.command, asked.description)
  // A check or a rule of the project wants a person to look: it gets its card, and the command still runs in the box.
  if (question.why && question.why.kind !== 'other') return judgeQuestion(question, at)
  return IN_BOX
}

const IN_BOX: Question = {
  inBox: true,
  ...{
    ok: true,
    title: 'Run a command in the box',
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
