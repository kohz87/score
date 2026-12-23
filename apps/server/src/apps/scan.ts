/**
 * Reads the HTML of an app far enough to find its scripts (RT.U3-1), by the rules of the HTML standard. Where it reads a page
 * differently from the browser, a script stays off: only one it found runs, and only as `script` gave it back (page.ts).
 * That rests on both policies of page.ts. With the hashes alone, a script it missed could come from an address.
 */
export interface Attribute {
  name: string
  value: string
}
export interface Visitor {
  /** The element to put in place of an inline or outside script. */
  script: (attributes: Attribute[], text: string) => string
  /** Whether the tag keeps the attribute. */
  keeps: (attribute: Attribute) => boolean
}

const SPACE = '\\t\\n\\f\\r '
/** A comment, a tag, or what the browser reads as a comment up to the next `>`. */
const MARK = new RegExp(`<(?:(!--)|/?([a-z][^${SPACE}/>]*)|[!?]|/(?=[^a-z]))`, 'gi')
const ATTRIBUTE = new RegExp(
  `[${SPACE}/]*(?:([^${SPACE}/>][^${SPACE}/>=]*)(?:[${SPACE}]*=[${SPACE}]*(?:"([^"]*)"|'([^']*)'|(?!["'])([^${SPACE}>]*)))?)`,
  'y',
)
const TAG_END = new RegExp(`[${SPACE}/]*>`, 'y')
/** What they hold is text, up to their own end tag. */
const TEXT_ONLY =
  /^(?:style|textarea|title|xmp|iframe|noembed|noframes|noscript|script|plaintext)$/i
const SCRIPT_MARK = new RegExp(`<!--|-->|<(/?)script(?=[${SPACE}/>])`, 'gi')

const from = (pattern: RegExp, text: string, at: number): RegExpExecArray | null => {
  pattern.lastIndex = at
  return pattern.exec(text)
}

/** Where the text of a script ends: `<!-- <script>` hides the next `</script>`. */
function scriptEnd(html: string, start: number): number {
  let [hidden, inner, at] = [false, false, start]
  for (;;) {
    const mark = from(SCRIPT_MARK, html, at)
    if (!mark) return -1
    at = mark.index + mark[0].length
    if (mark[0] === '<!--') {
      hidden = true
      at -= 2 // `<!-->` ends what it began.
    } else if (mark[0] === '-->') hidden = inner = false
    else if (!mark[1]) inner = hidden
    else if (inner) inner = false
    else return mark.index
  }
}

function textEnd(html: string, name: string, start: number): number {
  if (/^script$/i.test(name)) return scriptEnd(html, start)
  if (/^plaintext$/i.test(name)) return -1
  return from(new RegExp(`</${name}(?=[${SPACE}/>])`, 'gi'), html, start)?.index ?? -1
}

export function rewrite(html: string, { script, keeps }: Visitor): string {
  const out: string[] = []
  let done = 0
  let at = 0
  let drawing = false
  for (;;) {
    const mark = from(MARK, html, at)
    if (!mark) break
    at = mark.index + mark[0].length
    const [, comment, name] = mark
    if (!name) {
      const end = comment
        ? (from(/-?>/y, html, at) ?? from(/--!?>/g, html, at))
        : from(/>/g, html, at)
      if (!end) break
      at = end.index + end[0].length
      continue
    }
    const closing = mark[0][1] === '/'
    const isScript = !closing && /^script$/i.test(name)
    const attributes = new Map<string, Attribute>()
    let tag = mark[0]
    for (;;) {
      const end = from(TAG_END, html, at)
      if (end) {
        tag += end[0]
        break
      }
      const found = from(ATTRIBUTE, html, at)
      if (!found) return out.join('') + html.slice(done) // A tag without an end is no tag.
      const one = { name: found[1]!.toLowerCase(), value: found[2] ?? found[3] ?? found[4] ?? '' }
      if (!attributes.has(one.name)) attributes.set(one.name, one) // The first one counts.
      tag += isScript || keeps(one) ? found[0] : ' '
      at = ATTRIBUTE.lastIndex
    }
    at = TAG_END.lastIndex
    if (/^(?:svg|math)$/i.test(name)) drawing = !closing
    // Only there does a script end itself.
    if (isScript && drawing && tag.endsWith('/>')) {
      out.push(html.slice(done, mark.index), script([...attributes.values()], ''))
      done = at
      continue
    }
    if (!isScript) {
      out.push(html.slice(done, mark.index), tag)
      done = at
      if (closing || !TEXT_ONLY.test(name)) continue
    }
    const end = textEnd(html, name, at)
    if (end === -1) break
    if (isScript) {
      out.push(html.slice(done, mark.index), script([...attributes.values()], html.slice(at, end)))
      const close = from(/>/g, html, end)
      if (!close) return out.join('')
      done = at = close.index + 1
    } else at = end
  }
  return out.join('') + html.slice(done)
}
