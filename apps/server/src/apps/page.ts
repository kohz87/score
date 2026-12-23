import { APP_SCRIPTS_MAX } from '@score/contract'
import { createHash } from 'node:crypto'
import { quiet } from '../http/page-guard.ts'
import { FIRST, frameAround } from '../http/page-view.ts'
import { OWN_SCRIPT } from './own-script.ts'
import { rewrite, type Attribute } from './scan.ts'

/**
 * RT.U3-1: an app as a page whose scripts run and reach nothing. Score's page around it holds it in a frame, and both
 * have one policy (page-view.ts says why two). It allows no address and, by their hashes, only the scripts written here.
 * - No policy covers WebRTC. So each of these scripts begins with GUARD, which takes it out of the window it runs in. A
 *   frame the app writes has a fresh one, but there too only these scripts run.
 * - No handler in the markup, no text as code and no script made later runs: none of them has a hash.
 * - Before all of them stands one of Score's own (own-script.ts). It is there in a page without scripts too, or Score would
 *   take that one for an app that hangs.
 * - A hash also lets in a script from any address that is asked for with it as its `integrity`, and an app can compute the
 *   hash of its own text. So a second policy, which a script must pass too, lets in only scripts that stand in a page.
 */
export interface AppPage {
  page: string
  /** As the header has it: two policies, with a comma between them. */
  policy: string
  /** What was left out of the app because it can't work here. */
  left: Problem[]
}
export interface Problem {
  kind:
    | 'outside script'
    | 'import'
    | 'import map'
    | 'speculation rules'
    | 'handler'
    | 'script address'
    | 'too many scripts'
  /** The address of the script, the attribute, or how many scripts; empty when there is nothing to name. */
  name: string
}

/**
 * A script's own functions exist before its first line, so the guard uses no name that one of them could take: not `self`,
 * `Object` or `Reflect`. What can't be taken away stops the script, once all the rest is gone. Speech goes too: a voice of
 * Chrome's that isn't on the computer sends the text away, and so does listening.
 */
const OUT = '/RTC|WebTransport|[Ss]peech/'
const names = '({}).constructor.getOwnPropertyNames(this)'
export const GUARD =
  `for(const n of ${names})if(${OUT}.test(n))try{delete this[n]}catch{}` +
  `for(const n of ${names})if(${OUT}.test(n))throw n;`

const SPACE = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\//y
/** Whether the script asks for strict mode, which only its first statement can do. */
function isStrict(code: string): boolean {
  SPACE.lastIndex = 0
  let at = 0
  while (SPACE.test(code)) at = SPACE.lastIndex
  return /^(['"])use strict\1[ \t]*(?:;|\n|$)/.test(code.slice(at, at + 200))
}
const guarded = (code: string): string => `${isStrict(code) ? "'use strict';" : ''}${GUARD}${code}`

/**
 * A module has no `this`, so nothing in it is safe from its own functions. Without imports it does the same as an
 * ordinary script that waits until the page is read.
 */
const asScript = (code: string): string =>
  `'use strict';${GUARD}(async function(){` +
  "if(document.readyState==='loading')await new Promise(r=>document.addEventListener('readystatechange',r,{once:true}));" +
  `${code}\n}).call(undefined)`
const IMPORTS =
  /\bimport(?:\s*(?:[("'{*]|\.\s*meta\b)|\s+[\w$]+(?:\s+from\b|\s*,))|(?:^|[;}\n])[^\S\n]*export\b/

const JAVASCRIPT =
  /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/
/** As the browser reads it, as far as a type or `javascript:` can need it; any other letter is a `?`. */
const decoded = (text: string): string =>
  text
    .replace(/&#(?:x([\da-f]+)|(\d+));?/gi, (_, hex?: string, ten?: string) => {
      const code = hex ? parseInt(hex, 16) : Number(ten)
      return code < 0x80 ? String.fromCharCode(code) : '?'
    })
    .replace(/&(colon|sol|period|Tab|NewLine);/g, (_, name: string) => NAMED[name]!)
const NAMED: Record<string, string> = {
  colon: ':',
  sol: '/',
  period: '.',
  Tab: '\t',
  NewLine: '\n',
}
const valueOf = (attributes: Attribute[], name: string): string | undefined => {
  const found = attributes.find((one) => one.name === name)
  return found && decoded(found.value)
}

function kindOf(attributes: Attribute[]): string {
  const [type, language] = [valueOf(attributes, 'type'), valueOf(attributes, 'language')]
  const said = type ?? (language ? `text/${language}` : '')
  const kind = said.trim().toLowerCase()
  return said === '' || JAVASCRIPT.test(kind) ? 'script' : kind
}

const WITH_ADDRESS = /^(?:href|xlink:href|src|action|formaction|data)$/
const isScriptAddress = ({ name, value }: Attribute): boolean =>
  WITH_ADDRESS.test(name) && /^javascript:/i.test(decoded(value).replace(/^[\0- ]+|[\t\n\r]/g, ''))
/** Of a script; in a drawing it is `href`. */
const ADDRESS = /^(?:src|href|xlink:href)$/

const ONLY_IN_THE_PAGE = "script-src 'unsafe-inline'"
const policies = (hashes: ReadonlySet<string>): string[] => [
  [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src ${[...hashes].map((hash) => `'sha256-${hash}'`).join(' ') || "'none'"}`,
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    'base-uri about:',
    "frame-ancestors 'self'",
  ].join('; '),
  ONLY_IN_THE_PAGE,
]

/** Said above the app. */
const tooMany = (count: number): string =>
  `This app has ${count} different scripts, and Score runs at most ${APP_SCRIPTS_MAX}. So none of them runs here. ` +
  'Ask for a page that has them in one script.'

export function appPage(html: string): AppPage {
  const hashes = new Set<string>()
  const left = new Map<string, Problem>()
  const leave = (kind: Problem['kind'], name = ''): string => {
    const problem = { kind, name: name.trim().slice(0, 200) }
    left.set(`${kind} ${problem.name}`, problem)
    // Not nothing: what stood before and after it could become a tag together.
    return ' '
  }
  const keeps = (attribute: Attribute): boolean => {
    const { name } = attribute
    if (/^on[a-z]+$/.test(name)) leave('handler', name)
    else if (isScriptAddress(attribute)) leave('script address', name)
    else return true
    return false
  }
  const element = (attributes: Attribute[], text: string): string => {
    const kept = attributes.filter(keeps).map(({ name, value }) => ` ${name}="${value.replaceAll('"', '&quot;')}"`) // prettier-ignore
    return `<script${kept.join('')}>${text}</script>`
  }
  const run = (attributes: Attribute[], code: string): string => {
    hashes.add(createHash('sha256').update(code).digest('base64'))
    return element(attributes, code)
  }
  // As the browser will have it when it compares a script with its hash.
  const read = quiet(html).replace(/\r\n?/g, '\n').replaceAll('\0', '\uFFFD')
  const held = rewrite(read, {
    script: (attributes, text) => {
      const kind = kindOf(attributes)
      if (kind === 'importmap') return leave('import map')
      if (kind === 'speculationrules') return leave('speculation rules')
      // Whatever its type: then a type that is read wrongly here lets nothing out.
      const address = attributes.find(({ name }) => ADDRESS.test(name))
      if (address) return leave('outside script', address.value)
      const module = kind === 'module'
      // Data for a script of the app; the browser runs none of it.
      if (!module && kind !== 'script') return element(attributes, text)
      if (!module) return run(attributes, guarded(text))
      if (IMPORTS.test(text)) return leave('import')
      const others = attributes.filter(({ name }) => !['type', 'nomodule'].includes(name))
      return run(others, asScript(text))
    },
    keeps,
  })
  const count = hashes.size
  const over = count > APP_SCRIPTS_MAX
  if (over) {
    leave('too many scripts', String(count))
    hashes.clear()
  }
  const own = run([], GUARD + OWN_SCRIPT)
  const both = policies(hashes)
  return {
    page: frameAround(
      FIRST + own + held,
      'App',
      'sandbox="allow-scripts" allow="" referrerpolicy="no-referrer"',
      both,
      over ? tooMany(count) : '',
    ),
    policy: both.join(', '),
    left: [...left.values()],
  }
}
