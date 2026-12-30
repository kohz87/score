import { hidesKeyInJson } from '../../../redact-keys.ts'
import { NOT_SHOWN_TEXT } from '../../score/tools/card.ts'
import { ruleOn } from './judge-command.ts'
import { keptInCommand, keptPath, wholePath } from './protected.ts'
import {
  KEPT,
  no,
  ODD,
  SHOWN_MAX_BYTES,
  type Asking,
  type Given,
  type Judged,
  type Whole,
} from './question-types.ts'
import { shownText } from './shown.ts'

// The card of any other tool: everything it was given, as it is (RT.CC-11).

interface Known {
  /** Fields that name files. */
  paths?: readonly string[]
  /** It only reads them. */
  reads?: true
  /** Fields that are words for a model or a search, never a command. */
  prose?: readonly string[]
  /** Said on its card. */
  says?: string
  /** What it does is said in a file of the folder, so there is no "always". */
  once?: true
}
const HELPER: Known = { prose: ['prompt', 'description'] }
/** The tools of Claude Code that Score knows, beside those with cards of their own. */
const KNOWN: Readonly<Record<string, Known>> = {
  Read: { paths: ['file_path'], reads: true },
  LS: { paths: ['path'], reads: true },
  Glob: { paths: ['path'], reads: true },
  Grep: { paths: ['path'], reads: true, prose: ['pattern'] },
  LSP: { paths: ['filePath', 'file_path'], reads: true },
  WebSearch: { prose: ['query'] },
  Agent: HELPER,
  Task: HELPER,
  TodoWrite: { prose: ['todos'] },
  Skill: {
    once: true,
    says: 'A skill can bring rights of its own: what it lists may then run without a question.',
  },
}
const NAMES_FILE = /path$|^(?:file|dir|directory|folder|cwd)$/i
/** More texts than this in one call aren't looked through. */
const MAX_TEXTS = 200

/** Every text in it, names too, and each list also as one line: `["npm", "publish"]` is a command as well. */
function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value !== 'object' || value === null) return []
  if (Array.isArray(value)) {
    const words = value.filter((one) => typeof one === 'string')
    return [...value.flatMap(textsIn), ...(words.length > 1 ? [words.join(' ')] : [])]
  }
  return Object.entries(value).flatMap(([name, one]) => [name, ...textsIn(one)])
}

export function judgeTool(input: Given, at: Asking, whole: Whole): Judged {
  const { tool, folder } = whole
  if (!/^[\w.-]{1,64}$/.test(tool)) return no(ODD)
  const known = Object.hasOwn(KNOWN, tool) ? KNOWN[tool]! : null
  const json = JSON.stringify(input, null, 2)
  if (Buffer.byteLength(json) > SHOWN_MAX_BYTES) return no(NOT_SHOWN_TEXT.too_long)
  if (hidesKeyInJson(input)) return no(NOT_SHOWN_TEXT.hidden_text)
  const shown = shownText(json)
  if (!shown) return no(NOT_SHOWN_TEXT.hidden_text)

  const paths = Object.entries(input).flatMap(([name, value]) =>
    typeof value === 'string' && (known?.paths?.includes(name) || NAMES_FILE.test(name))
      ? [{ name, value }]
      : [],
  )
  const use = known?.reads ? 'read' : 'write'
  // What Glob looks for begins in the folder it is given.
  if (tool === 'Glob' && typeof input['pattern'] === 'string') {
    const start = typeof input['path'] === 'string' ? input['path'] : ''
    const from = wholePath(start, folder, at.kept.home)
    if (keptPath(input['pattern'], from, at.kept, use)) return no(KEPT)
  }
  if (paths.some(({ value }) => keptPath(value, folder, at.kept, use))) return no(KEPT)
  const skip = [...(known?.prose ?? []), ...(known?.reads ? paths.map(({ name }) => name) : [])]
  const others = Object.fromEntries(Object.entries(input).filter(([name]) => !skip.includes(name)))
  const texts = [...new Set(textsIn(others))]
  if (texts.length > MAX_TEXTS) return no(NOT_SHOWN_TEXT.too_long)
  for (const text of texts) {
    if (use === 'write' && keptInCommand(text, folder, at.kept) !== null) return no(KEPT)
    const { decision } = ruleOn(text, at)
    // Of a tool nobody knows, a text that can't be read to its end may hold what is never run.
    if (decision.do === 'block' || (!known && decision.do === 'error')) return no(decision.text)
  }

  const reals = paths.map(({ name, value }) => {
    const full = wholePath(value, folder, at.kept.home)
    return { name, full, real: at.kept.real(full) }
  })
  const leads = shownText(
    reals
      .flatMap(({ name, full, real }) => (real === full ? [] : [`${name} leads to ${real}`]))
      .join('\n'),
  )
  if (!leads || leads.hides) return no(NOT_SHOWN_TEXT.hidden_text)
  const real = reals.map((one) => one.real).join('\n') || null
  const place = known?.reads && reals.length === 1 ? (at.folderOf?.(reals[0]!.real) ?? null) : null
  return {
    ...{ ok: true, title: `Use its tool ${tool}`, words: null, warnings: [] },
    text: [shown.text, leads.text].filter(Boolean).join('\n\n'),
    hides: shown.hides,
    reason: known
      ? ['Claude Code asks before it uses this tool.', known.says].filter(Boolean).join(' ')
      : 'Score doesn’t know this tool and can’t say what it does. Above is all it was given.',
    grant: known?.once
      ? null
      : place
        ? `Reading files that lie in ${place}, not those in folders below it`
        : 'Exactly this tool with exactly this',
    grantKey: place ? whole.reads(place) : whole.key(input, real),
    digest: whole.digest(real),
  }
}
