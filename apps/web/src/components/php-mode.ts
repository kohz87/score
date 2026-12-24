import type { StreamParser, StringStream } from '@codemirror/language'
import { clike } from '@codemirror/legacy-modes/mode/clike'
import { html } from '@codemirror/legacy-modes/mode/xml'

// PHP (RT.U4-13): there is no grammar of it among those Score has, so it is one of the C family with names after `$`, inside a page.

const words = (text: string) => Object.fromEntries(text.split(' ').map((word) => [word, true]))
const inner = clike({
  name: 'php',
  keywords: words(
    'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield',
  ),
  types: words('bool float int iterable mixed never object string void self parent'),
  blockKeywords: words('catch do else elseif for foreach if switch try while finally'),
  defKeywords: words('class enum function interface namespace trait'),
  atoms: words('true false null TRUE FALSE NULL __CLASS__ __DIR__ __FILE__ __LINE__ __METHOD__'),
  multiLineStrings: true,
  hooks: {
    $: (stream: StringStream) => (stream.match(/^\w+/) ? 'variableName.special' : null),
    '#': (stream: StringStream) => {
      // `#[…]` is an attribute.
      if (stream.peek() === '[') return 'meta'
      lineComment(stream)
      return 'comment'
    },
    '/': (stream: StringStream) => {
      if (!stream.eat('/')) return false
      lineComment(stream)
      return 'comment'
    },
  },
} as Parameters<typeof clike>[0]) as StreamParser<unknown>
/** `?>` ends the code in the middle of one, too. */
function lineComment(stream: StringStream) {
  while (!stream.eol() && !stream.match('?>', false)) stream.next()
}

interface State {
  /** Null: in the page around the code. */
  code: unknown
  page: unknown
}
const copy = <T>(mode: StreamParser<T>, state: T): T =>
  mode.copyState ? mode.copyState(state) : ({ ...state } as T)
const page = html as StreamParser<unknown>

export const php: StreamParser<State> = {
  name: 'php',
  startState: (unit) => ({ code: null, page: page.startState!(unit) }),
  copyState: ({ code, page: around }) => ({
    code: code === null ? null : copy(inner, code),
    page: copy(page, around),
  }),
  token(stream, state) {
    if (state.code === null) {
      if (!stream.match(/^<\?(?:php\b|=)?/)) return page.token(stream, state.page)
      state.code = inner.startState!(stream.indentUnit)
      return 'meta'
    }
    if (!stream.match('?>')) return inner.token(stream, state.code)
    state.code = null
    return 'meta'
  },
  indent: ({ code, page: around }, text, context) =>
    code === null
      ? (page.indent?.(around, text, context) ?? null)
      : (inner.indent?.(code, text, context) ?? null),
  languageData: {
    ...inner.languageData,
    commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
  },
}
