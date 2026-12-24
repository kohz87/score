import { z } from 'zod'
import { redact } from '../../../redact.ts'
import { escapeUnseen, NOT_SHOWN_TEXT } from '../../score/tools/card.ts'
import { keptPath, wholePath } from './protected.ts'
import {
  KEPT,
  no,
  ODD,
  type Asking,
  type Given,
  type Judged,
  type Whole,
} from './question-types.ts'
import { extras, shownText } from './shown.ts'

// The card of a file that the program would write or change (RT.CC-11).

interface Change {
  path: string
  changes: { before?: string; after: string; everywhere?: boolean | undefined }[]
}
const Path = z.string().min(1).max(4096)
const Replace = {
  old_string: z.string(),
  new_string: z.string(),
  replace_all: z.boolean().optional(),
}
const asChange = (one: z.infer<z.ZodObject<typeof Replace>>) => ({
  before: one.old_string,
  after: one.new_string,
  everywhere: one.replace_all,
})

/** The tools that write files, what each is given, and the fields its card shows in a way of its own. */
export const FILE_TOOLS: Readonly<
  Record<string, { title: string; known: readonly string[]; read: z.ZodType<Change> }>
> = {
  Write: {
    title: 'Write a file',
    known: ['file_path', 'content'],
    read: z
      .looseObject({ file_path: Path, content: z.string() })
      .transform(({ file_path: path, content }) => ({ path, changes: [{ after: content }] })),
  },
  Edit: {
    title: 'Change a file',
    known: ['file_path', 'old_string', 'new_string', 'replace_all'],
    read: z
      .looseObject({ file_path: Path, ...Replace })
      .transform((one) => ({ path: one.file_path, changes: [asChange(one)] })),
  },
  MultiEdit: {
    title: 'Change a file',
    known: ['file_path', 'edits'],
    read: z
      .looseObject({ file_path: Path, edits: z.array(z.strictObject(Replace)).min(1) })
      .transform(({ file_path: path, edits }) => ({ path, changes: edits.map(asChange) })),
  },
  NotebookEdit: {
    title: 'Change a file',
    known: ['notebook_path', 'new_source'],
    read: z
      .looseObject({ notebook_path: Path, new_source: z.string() })
      .transform((one) => ({ path: one.notebook_path, changes: [{ after: one.new_source }] })),
  },
}

const marked = (mark: string, text: string): string =>
  text
    .split('\n')
    .map((line) => `${mark} ${line}`)
    .join('\n')

const FILE_REASON =
  'Files outside its folder ask first. What stands in a file may run later, like a start-up script.'

export function judgeFile(input: Given, at: Asking, whole: Whole): Judged {
  const { title, known, read } = FILE_TOOLS[whole.tool]!
  const { data } = read.safeParse(input)
  if (!data || /[\n\t]/.test(data.path)) return no(ODD)
  if (keptPath(data.path, at.folder, at.kept)) return no(KEPT)
  // Which file it is must be readable whole.
  const full = wholePath(data.path, at.folder, at.kept.home)
  const real = at.kept.real(full)
  const rest = extras(input, known)
  if (redact(full) !== full || redact(real) !== real || rest === null)
    return no(NOT_SHOWN_TEXT.hidden_text)
  const lines = [
    escapeUnseen(full),
    ...(real === full ? [] : [`This leads to ${escapeUnseen(real)}`]),
  ]
  let hides = false
  for (const { before, after, everywhere } of data.changes) {
    const [was, is] = [shownText(before ?? ''), shownText(after)]
    if (!was || !is) return no(NOT_SHOWN_TEXT.hidden_text)
    hides ||= was.hides || is.hides
    if (everywhere) lines.push('Everywhere in the file:')
    lines.push('', ...(before === undefined ? [] : [marked('-', was.text)]), marked('+', is.text))
  }
  return {
    ...{ ok: true, title, text: lines.join('\n'), hides, words: null, warnings: [] },
    reason: `${FILE_REASON}${rest ? ` It was also given: ${rest}.` : ''}`,
    grant: 'Exactly this change to exactly this file',
    grantKey: whole.key(input, real),
    digest: whole.digest(real),
  }
}
