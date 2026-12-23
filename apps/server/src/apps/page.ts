import { createHash } from 'node:crypto'
import { quiet } from '../http/page-guard.ts'
import { FIRST, frameAround } from '../http/page-view.ts'
import { rewrite, type Attribute } from './scan.ts'

/**
 * RT.U3-1: an app as a page whose scripts run and reach nothing. Score's page around it holds it in a frame, and both
 * have one policy (page-view.ts says why two). It allows no address and, by their hashes, only the scripts written here.
 * - No policy covers WebRTC. So each of these scripts begins with GUARD, which takes it out of the window it runs in. A
 *   frame the app writes has a fresh one, but there too only these scripts run.
 * - No handler in the markup, no text as code and no script made later runs: none of them has a hash.
 */
export interface AppPage {
  page: string
  policy: string
  /** What was left out of the app because it can't work here. */
  left: Problem[]
}
export interface Problem {
  kind:
    'outside script' | 'import' | 'import map' | 'speculation rules' | 'handler' | 'script address'
  /** The address of the script, or the attribute; empty when there is nothing to name. */
  name: string
}

/**
 * A script's own functions exist before its first line, so the guard uses no name that one of them could take: not `self`,
 * `Object` or `Reflect`. What can't be taken away stops the script, once all the rest is gone.
 */
const names = '({}).constructor.getOwnPropertyNames(this)'
export const GUARD =
  `for(const n of ${names})if(/RTC|WebTransport/.test(n))try{delete this[n]}catch{}` +
  `for(const n of ${names})if(/RTC|WebTransport/.test(n))throw n;`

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
  /\bimport(?:\s*(?:[("'{*]|\.\s*meta\b)|\s+[\w$]+(?:\s+from\b|\s*,))|(?:^|[;}\n])\s*export\b/

const JAVASCRIPT =
  /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/
const valueOf = (attributes: Attribute[], name: string): string | undefined =>
  attributes.find((one) => one.name === name)?.value

function kindOf(attributes: Attribute[]): string {
  const [type, language] = [valueOf(attributes, 'type'), valueOf(attributes, 'language')]
  const said = type ?? (language ? `text/${language}` : '')
  const kind = said.trim().toLowerCase()
  return said === '' || JAVASCRIPT.test(kind) ? 'script' : kind
}

const WITH_ADDRESS = /^(?:href|xlink:href|src|action|formaction|data)$/
const isScriptAddress = ({ name, value }: Attribute): boolean =>
  WITH_ADDRESS.test(name) &&
  /^javascript:/i.test(
    value
      .replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));?/gi, (_, hex?: string, ten?: string) => {
        const code = hex ? parseInt(hex, 16) : Number(ten)
        return code < 0x80 ? String.fromCharCode(code) : '?'
      })
      .replace(/&colon;/g, ':')
      .replace(/&(?:Tab|NewLine);/g, '')
      .replace(/^[\0- ]+|[\t\n\r]/g, ''),
  )

const policy = (hashes: Iterable<string>): string =>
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
  ].join('; ')

export function appPage(html: string): AppPage {
  const hashes = new Set<string>()
  const left = new Map<string, Problem>()
  const leave = (kind: Problem['kind'], name = ''): string => {
    const problem = { kind, name: name.trim().slice(0, 200) }
    left.set(`${kind} ${problem.name}`, problem)
    return ''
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
      const module = kind === 'module'
      // Data for a script of the app; the browser runs none of it.
      if (!module && kind !== 'script') return element(attributes, text)
      const src = attributes.find(({ name }) => name === 'src')
      if (src) return leave('outside script', src.value)
      if (!module) return run(attributes, guarded(text))
      if (IMPORTS.test(text)) return leave('import')
      const others = attributes.filter(({ name }) => !['type', 'nomodule'].includes(name))
      return run(others, asScript(text))
    },
    keeps,
  })
  return {
    page: frameAround(FIRST + held, 'App', 'sandbox="allow-scripts" allow="" referrerpolicy="no-referrer"'), // prettier-ignore
    policy: policy(hashes),
    left: [...left.values()],
  }
}
