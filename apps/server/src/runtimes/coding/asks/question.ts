import { z } from 'zod'
import { redact } from '../../../redact.ts'
import { escapeUnseen, NOT_SHOWN_TEXT, siteWords } from '../../score/tools/card.ts'
import { canonicalJson, sha256 } from '../../score/tools/digest.ts'
import { hostKeyOf } from '../../score/tools/host-key.ts'
import type { AskedQuestion } from './ask-session.ts'
import { judgeCommand } from './judge-command.ts'
import { FILE_TOOLS, judgeFile } from './judge-file.ts'
import { judgeTool } from './judge-tool.ts'
import {
  no,
  ODD,
  SHOWN_MAX_BYTES,
  type Asking,
  type Given,
  type Judged,
  type Whole,
} from './question-types.ts'
import { extras, shownText } from './shown.ts'

// What a question of Claude Code becomes on its card (RT.CC-11). The same question with the same rules and files always gives
// the same answer, so it is read again before an "allow" goes out. What can't be shown whole is refused and nobody is asked.

const NOT_IN_SCORE = 'This doesn’t work in Score. Write it in your reply instead.'
/** These speak with the person in a way that Score has no place for yet, or belong to a server that Score didn't name. */
const NEVER_ASKED = /^(?:AskUserQuestion|ExitPlanMode|EnterPlanMode|mcp__.*)$/

const Input = z.record(z.string(), z.unknown())
const Fetch = z.looseObject({ url: z.string().min(1), prompt: z.string().optional() })

const keyOf = (kind: string, value: unknown): string =>
  sha256(`coding-ask:${kind}:v1\n${canonicalJson(value)}`)

function judgePage(input: Given, whole: Whole): Judged {
  const { data } = Fetch.safeParse(input)
  const host = data ? hostKeyOf(data.url) : null
  if (!data || host === null) return no(ODD)
  const url = shownText(data.url)
  const prompt = shownText(data.prompt ?? '')
  const rest = extras(input, ['url', 'prompt'])
  // The site itself must be readable, whatever else is a key in the address.
  const readable = hostKeyOf(redact(data.url)) === host && !/[\n\t]/.test(data.url)
  if (!url || !prompt || rest === null || !readable) return no(NOT_SHOWN_TEXT.hidden_text)
  const site = escapeUnseen(siteWords(host))
  return {
    ...{ ok: true, title: 'Open a web page', words: null, warnings: [] },
    text: [url.text, prompt.text && `What it asks about the page:\n${prompt.text}`]
      .filter(Boolean)
      .join('\n\n'),
    hides: url.hides || prompt.hides,
    reason: `The page is on ${site}. Each new site asks first.${rest ? ` It was also given: ${rest}.` : ''}`,
    grant: `Every page of ${site}`,
    grantKey: whole.site(host),
    digest: whole.digest(null),
  }
}

export function judgeQuestion({ tool, input: given }: AskedQuestion, at: Asking): Judged {
  if (NEVER_ASKED.test(tool)) return no(NOT_IN_SCORE)
  const { data: input } = Input.safeParse(given)
  if (!input) return no(ODD)
  const { folder } = at
  const whole: Whole = {
    ...{ tool, folder },
    key: (value, real = null) => keyOf('exact', { tool, input: value, folder, real }),
    digest: (real) => keyOf('digest', { tool, input, folder, real }),
    site: (host) => keyOf('site', { host, folder }),
    reads: (place) => keyOf('reads', { place, folder }),
  }
  const judged =
    // Whatever the tool is called: what has a command runs it.
    tool === 'Bash' || typeof input['command'] === 'string'
      ? judgeCommand(input, at, whole)
      : tool === 'WebFetch'
        ? judgePage(input, whole)
        : Object.hasOwn(FILE_TOOLS, tool)
          ? judgeFile(input, at, whole)
          : judgeTool(input, at, whole)
  if (!judged.ok) return judged
  const { text } = judged
  if (text.trim() === '' || Buffer.byteLength(text) > SHOWN_MAX_BYTES)
    return no(NOT_SHOWN_TEXT.too_long)
  // The parts were read one by one. What only shows in the whole would be hidden without anybody having looked at it.
  return redact(text) === text ? judged : no(NOT_SHOWN_TEXT.hidden_text)
}
