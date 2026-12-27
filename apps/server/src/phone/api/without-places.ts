// What a program says when it fails names the computer: its addresses, its other machines, its folders and who lives in them. On a phone
// that helps nobody, and it would leave the computer (decision 235). So such a word gives way to a plain one.

const ADDRESS = 'an address'
const FILE = 'a file'
/** What stands before a number in a sentence and is no computer. */
const NO_HOST = /^(?:error|status|code|line|exit|step|page|row|column|task|port|https?)$/i
/** Of a moment, before its minutes. */
const DAY = /^\d{4}-\d\d-\d\dT\d\d$/
const ROOTS =
  /^[\\/](?:app|data|dev|etc|home|media|mnt|opt|private|proc|root|run|srv|sys|tmp|usr|var|users|volumes)(?![\w-])/i

/** The mark that ends the sentence isn't part of the name. */
const keepEnd = (found: string, word: string) => word + (/[.,;:!?)\]}]+$/.exec(found)?.[0] ?? '')

const URL = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'<>`]+/gi
/** In quotes it can have any sign in it, a space too. */
const QUOTED =
  /(["'`])(?:~[\w.-]*[\\/]|\.{1,2}[\\/]|\$\{?[a-z_]\w*\}?[\\/]|[a-z]:[\\/]|[\\/])[^\n]{0,500}?\1(?!\w)/gi
/** The same without such a beginning. */
const QUOTED_NAME = /(["'`])[^\n"'`]{0,300}[\\/][^\n"'`]{0,300}\.[a-z][a-z0-9]{0,9}\1(?!\w)/gi
/** From its root, a drive, a home or here. */
const PATH = /(?<![\w.~\\/])(?:~[\w.-]*|\.{1,2}|\$\{?[a-z_]\w*\}?|[a-z]:)?[\\/][^\s"'<>|`]*/gi
/** A folder can have a space in its name: words that lead to one more slash, or to the ending of a file. */
const MORE =
  /^(?:(?: [^\s\\/:"'<>|`]+){1,5}[\\/][^\s"'<>|`]*)*(?:(?: [^\s\\/:"'<>|`]+){0,4} [^\s\\/:"'<>|`]*\.[a-z][a-z0-9]{0,4}(?![\w]))?/i
const NAMED = /[^\s"'<>|`(]*[\\/][^\s"'<>|`]*/g
const HAS_ENDING = /\.[a-z][a-z0-9]{0,9}(?::\d+)*[.,;:!?)\]}]*$/i

const V6 =
  /(?<![\w:])\[?(?:[0-9a-f]{0,4}:){2,8}(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{0,4})(?:%\w+)?\]?(?::\d{1,5})?(?![\w:])/gi
const V4 = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?!\w|\.\d)/g
const HOST_PORT = /(?<![\w.-])([\w-][\w.-]{0,252}):\d{2,5}(?!\w|[.:]\d)/g
/** Names that mean something in a house or an office only. */
const OWN_NAME =
  /(?<![\w.-])(?:localhost|[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}\.(?:local|localdomain|lan|internal|intranet|home|arpa|ts\.net))(?![\w-]|\.\w)/gi
const LOOKED_UP = /\b(ENOTFOUND|EAI_AGAIN) +[^\s"',;()]+/g

function withoutPaths(text: string): string {
  let rest = text
  let done = ''
  for (;;) {
    PATH.lastIndex = 0
    const found = PATH.exec(rest)
    if (!found) return done + rest
    const [path] = found
    // A mark at its end closes it. Otherwise its name may go on after a space.
    const more = /[.,;:!?)\]}]$/.test(path)
      ? ''
      : MORE.exec(rest.slice(found.index + path.length))![0]
    const inner = (path + more).replace(/[.,;:!?)\]}]+$/, '')
    const isPath =
      !/^[\\/]/.test(inner) ||
      ROOTS.test(inner) ||
      (inner.match(/[\\/]+[^\\/]/g)?.length ?? 0) > 1 ||
      HAS_ENDING.test(inner)
    const end = found.index + path.length
    if (!isPath) {
      done += rest.slice(0, end)
      rest = rest.slice(end)
      continue
    }
    done += rest.slice(0, found.index) + keepEnd(path + more, FILE)
    rest = rest.slice(end + more.length)
  }
}

/** One line of a reason, without the addresses and files of the computer. A plain sentence stays as it is. */
export function withoutPlaces(line: string): string {
  const paths = withoutPaths(
    line
      .replace(URL, (url) => keepEnd(url, /^file:/i.test(url) ? FILE : ADDRESS))
      .replace(QUOTED, FILE)
      .replace(QUOTED_NAME, FILE),
  ).replace(NAMED, (word) => (HAS_ENDING.test(word) ? keepEnd(word, FILE) : word))
  return paths
    .replace(V6, (found) => {
      const isOne = /[0-9a-f]/i.test(found) && (found.includes('::') || found.split(':').length > 5)
      return isOne ? ADDRESS : found
    })
    .replace(V4, ADDRESS)
    .replace(HOST_PORT, (found, host: string) =>
      /[a-z]/i.test(host) && !NO_HOST.test(host) && !DAY.test(host) ? ADDRESS : found,
    )
    .replace(OWN_NAME, ADDRESS)
    .replace(LOOKED_UP, `$1 ${ADDRESS}`)
}
