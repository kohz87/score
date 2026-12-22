// The text of a web page, in one pass over a hostile input: every step moves forward, and no pattern here has a repeat
// inside a repeat. What a browser wouldn't show as text because it is a script, a style or a comment is left out.

const SPACE = '[\\t\\n\\f\\r ]'
const SPACES = /[\t\n\f\r ]+/g
const TAG_NAME = /[^\t\n\f\r />]+/y
const ATTRIBUTE_GAP = /[\t\n\f\r /]*/y
const ATTRIBUTE_NAME = /=?[^\t\n\f\r />=]*/y
const EQUALS = /[\t\n\f\r ]*=[\t\n\f\r ]*/y
const BARE_VALUE = /[^\t\n\f\r >]*/y

/** Elements whose inside is raw text for a browser, and never text of the page. */
const RAW = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes'])
const RAW_END = new Map(
  [...RAW].map((name) => [name, new RegExp(`</${name}(?=${SPACE}|[/>])`, 'gi')]),
)
const SCRIPT_MARK = /<!--|-->|<\/?script(?=[\t\n\f\r />])/gi

const PARAGRAPH = new Set(
  'article aside blockquote dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header main nav ol p pre section table ul'.split(
    ' ',
  ),
)
const LINE = new Set(
  'address body br caption dd details div dt figcaption head hr html legend li option summary tbody tfoot thead title tr'.split(
    ' ',
  ),
)
const CELL = new Set(['td', 'th'])

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—',
  ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', euro: '€',
  pound: '£', times: '×', deg: '°', rarr: '→', larr: '←',
} // prettier-ignore
const ENTITY = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi

function decode(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : whole
    const code = decimal === undefined ? parseInt(hex!, 16) : Number(decimal)
    const readable =
      (code >= 32 && code < 127) ||
      (code > 159 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff))
    return code === 9 || code === 10 || code === 13
      ? ' '
      : readable
        ? String.fromCodePoint(code)
        : '�'
  })
}

/** Where the end tag of a script begins, or the end of the text. Inside `<!-- <script>` an end tag only ends the inner one. */
function scriptEnd(html: string, from: number): number {
  let state: 'plain' | 'comment' | 'inner' = 'plain'
  SCRIPT_MARK.lastIndex = from
  for (let mark = SCRIPT_MARK.exec(html); mark; mark = SCRIPT_MARK.exec(html)) {
    const text = mark[0]
    if (text === '-->') state = 'plain'
    else if (text === '<!--') {
      if (state === 'plain') state = 'comment'
      // `<!-->` is over at once: its dashes count for both.
      SCRIPT_MARK.lastIndex -= 2
    } else if (text[1] !== '/') {
      if (state === 'comment') state = 'inner'
    } else if (state === 'inner') state = 'comment'
    else return mark.index
  }
  return html.length
}

function rawEnd(html: string, name: string, from: number): number {
  if (name === 'script') return scriptEnd(html, from)
  const end = RAW_END.get(name)!
  end.lastIndex = from
  return end.exec(html)?.index ?? html.length
}

/** Moves a sticky pattern along and gives what it matched. */
function eat(pattern: RegExp, html: string, at: number): string {
  pattern.lastIndex = at
  return pattern.exec(html)?.[0] ?? ''
}

/** Reads the attributes of a tag as a browser does: a quote counts only after `=`. */
function readTag(html: string, from: number): { end: number; href: string | null } {
  let at = from
  let href: string | null = null
  for (;;) {
    at += eat(ATTRIBUTE_GAP, html, at).length
    if (at >= html.length) return { end: html.length, href }
    if (html[at] === '>') return { end: at + 1, href }
    const name = eat(ATTRIBUTE_NAME, html, at)
    at += name.length
    const equals = eat(EQUALS, html, at)
    if (equals === '') continue
    at += equals.length
    const quote = html[at]
    let value: string
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, at + 1)
      if (close < 0) return { end: html.length, href }
      value = html.slice(at + 1, close)
      at = close + 1
    } else {
      value = eat(BARE_VALUE, html, at)
      at += value.length
    }
    if (href === null && name.length === 4 && name.toLowerCase() === 'href') href = value
  }
}

const LINK_MAX = 2048

/** Text as it is written: spaces and line breaks wait until a word follows. */
class Writer {
  readonly #out: string[] = []
  #gap = ''
  /** Characters all links together may take: a short link on a page with a long address is written out in full. */
  #linkRoom = 2_000_000
  pre = 0

  break(gap: ' ' | '\n' | '\n\n'): void {
    if (gap.length > this.#gap.length || this.#gap === ' ') this.#gap = gap
  }

  text(raw: string): void {
    const text = decode(this.pre > 0 ? raw : raw.replace(SPACES, ' '))
    const words = this.pre > 0 ? text : text.trim()
    if (this.pre === 0 && text.startsWith(' ') && this.#gap === '') this.#gap = ' '
    if (words === '') return
    if (this.#out.length > 0) this.#out.push(this.#gap)
    this.#out.push(words)
    this.#gap = this.pre === 0 && text.endsWith(' ') ? ' ' : ''
  }

  link(href: string, base: string): void {
    if (href.length > LINK_MAX || this.#linkRoom <= 0 || /^[\t\n\f\r ]*(?:#|$)/.test(href)) return
    const url = URL.parse(decode(href), base)
    this.#linkRoom -= 64 + (url?.href.length ?? 0)
    if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return
    const gap = this.#gap
    this.#out.push(` (${url.href})`)
    this.#gap = gap
  }

  get size(): number {
    return this.#out.length
  }

  toString(): string {
    return this.#out.join('')
  }
}

/** `base` is the address of the page: links are written out in full. */
export function htmlText(html: string, base: string): string {
  const out = new Writer()
  let link: { href: string; from: number } | null = null
  const endLink = () => {
    // A link around a picture has no text to stand behind.
    if (link && out.size > link.from) out.link(link.href, base)
    link = null
  }
  let at = 0
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open < 0) {
      out.text(html.slice(at))
      break
    }
    if (open > at) out.text(html.slice(at, open))
    const closing = html[open + 1] === '/'
    const first = html[open + (closing ? 2 : 1)] ?? ''
    if (!/[a-z]/i.test(first)) {
      if (closing || first === '!' || first === '?') {
        const comment = html.startsWith('<!--', open)
        const end = comment ? html.indexOf('-->', open + 2) : html.indexOf('>', open + 2)
        at = end < 0 ? html.length : end + (comment ? 3 : 1)
      } else {
        out.text('<')
        at = open + 1
      }
      continue
    }
    const nameAt = open + (closing ? 2 : 1)
    const written = eat(TAG_NAME, html, nameAt)
    const name = written.length > 10 ? '' : written.toLowerCase()
    const tag = readTag(html, nameAt + written.length)
    at = tag.end
    if (!closing && RAW.has(name)) {
      at = rawEnd(html, name, at)
      continue
    }
    if (name === 'a') {
      endLink()
      if (!closing && tag.href !== null) link = { href: tag.href, from: out.size }
    } else if (PARAGRAPH.has(name)) out.break('\n\n')
    else if (LINE.has(name)) out.break('\n')
    else if (CELL.has(name)) out.break(' ')
    if (name === 'pre') out.pre = closing ? 0 : 1
  }
  endLink()
  return out.toString()
}
