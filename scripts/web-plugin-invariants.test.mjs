// EG.8: static checks of rules that apps/web and hermes-plugin assume but never stated. Each test reads every relevant
// source file; a failure names the file. Status table: docs/invariants/web-plugin.md.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, test } from 'vitest'
import { BridgeEventSchema } from '../packages/contract/src/bridge.ts'
import { GapPayloadSchema } from '../apps/server/src/hermes/bridge/translate-schemas.ts'

const root = join(import.meta.dirname, '..')
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) return []
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
const rel = (path) => relative(root, path).split(sep).join('/')
const read = (path) => readFileSync(path, 'utf8')
const webSrc = walk(join(root, 'apps/web/src'))
const isTest = (path) => /\.test\.(ts|tsx|mjs)$/.test(path) || path.includes('/test/')
const webCode = webSrc.filter((path) => /\.tsx?$/.test(path) && !isTest(path))
const webCss = webSrc.filter((path) => path.endsWith('.css'))
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** [selector, body] of every innermost rule (rules nested in @media/@layer included). */
const rules = (css) =>
  [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]])

describe('protected surfaces', () => {
  const protectedCss = read(join(root, 'apps/web/src/styles/protected.css'))
  const styled = new Set(
    [...protectedCss.matchAll(/\[data-protected=['"]?([a-z-]+)['"]?\]/g)].map((m) => m[1]),
  )

  test('every data-protected kind written anywhere in the web code has a rule in protected.css', () => {
    const missing = []
    for (const file of webCode)
      for (const m of read(file).matchAll(/data-protected(?:=\{?["']([a-z-]*)["']\}?)?/g)) {
        const kind = m[1] ?? 'any'
        if (!styled.has(kind)) missing.push(`${rel(file)}: ${kind}`)
      }
    expect(missing).toEqual([])
  })

  test('every kind protected.css styles is written by some source file (no rule for a kind nobody uses)', () => {
    const used = new Set(
      webCode.flatMap((file) =>
        [...read(file).matchAll(/data-protected(?:=\{?["']([a-z-]*)["']\}?)?/g)].map(
          (m) => m[1] ?? 'any',
        ),
      ),
    )
    expect([...styled].filter((kind) => !used.has(kind))).toEqual([])
  })

  test('every rule of protected.css sits inside the score-protected layer', () => {
    expect(stripComments(protectedCss).trimStart().startsWith('@layer score-protected')).toBe(true)
    const top = stripComments(protectedCss).replace(/@layer score-protected\s*\{/, '')
    // After the layer opens, one closing brace ends it; nothing but whitespace may follow.
    let depth = 1
    let end = -1
    for (let i = 0; i < top.length; i++) {
      if (top[i] === '{') depth++
      if (top[i] === '}' && --depth === 0) {
        end = i
        break
      }
    }
    expect(end).toBeGreaterThan(0)
    expect(top.slice(end + 1).trim()).toBe('')
  })
})

describe('fixed and sticky elements', () => {
  const overlays = read(join(root, 'apps/web/src/themes/guard-overlays.ts'))
  const listed = [...overlays.matchAll(/'\.([a-z][\w-]*)'/g)].map((m) => m[1])

  test('every rule that makes something fixed or sticky names a class listed in KNOWN_OVERLAYS or the backdrops', () => {
    const known = new Set(overlays.match(/\.[a-z][\w-]*/g)?.map((c) => c.slice(1)))
    const missing = []
    for (const file of webCss)
      for (const [selector, body] of rules(read(file))) {
        if (!/position:\s*(fixed|sticky)/.test(body)) continue
        const unhittable = /pointer-events:\s*none/.test(body)
        for (const part of selector.split(',')) {
          if (unhittable && /::(before|after)\s*$/.test(part.trim())) continue
          const classes = part.match(/\.[a-z][\w-]*/g) ?? []
          if (classes.length > 0 && !classes.some((c) => known.has(c.slice(1))))
            missing.push(`${rel(file)}: ${part.trim()}`)
        }
      }
    expect(missing).toEqual([])
  })

  test('every class in KNOWN_OVERLAYS is used by some stylesheet or component (no stale entry exempting nothing)', () => {
    const corpus = [...webCss, ...webCode]
      .filter((file) => !file.endsWith('guard-overlays.ts'))
      .map(read)
      .join('\n')
    expect(listed.filter((name) => !corpus.includes(name))).toEqual([])
  })
})

describe('the bold look stays inside the bold shell', () => {
  const boldDeclarations = []
  for (const file of webCss)
    for (const [selector, body] of rules(read(file)))
      if (/(^|[;\s])--bold-[\w-]+\s*:/.test(body))
        boldDeclarations.push({ file: rel(file), selector })

  test('every rule in apps/web/src/bold/tokens.css is scoped to [data-ui=bold]', () => {
    const outside = rules(read(join(root, 'apps/web/src/bold/tokens.css'))).filter(
      ([selector]) => !/data-ui=.bold./.test(selector),
    )
    expect(outside).toEqual([])
  })

  test('--bold-* custom properties are declared only under [data-ui=bold] or the custom-look root (the known exception)', () => {
    const stray = boldDeclarations.filter(
      ({ selector }) =>
        !/data-ui=.bold./.test(selector) && !/^:root\[data-look='custom'\]/.test(selector),
    )
    expect(stray).toEqual([])
  })

  test('--bold-* is written from TypeScript only by themes/engine.ts (an inline style on the root, outside [data-ui=bold])', () => {
    const writers = webCode.filter((file) => read(file).includes('--bold-')).map(rel)
    expect(writers).toEqual(['apps/web/src/themes/engine.ts'])
  })

  test('the custom-look root declarations are inert: nothing outside src/bold reads a --bold-* variable', () => {
    const readers = webCss
      .filter((file) => !rel(file).startsWith('apps/web/src/bold/'))
      .filter((file) => /var\(--bold-/.test(read(file)))
      .map(rel)
    expect(readers).toEqual([])
  })

  test('the custom-look root declarations are exactly the ones in bold-shape.css (so a new one is noticed)', () => {
    const outsideBold = boldDeclarations.filter(({ selector }) => !/data-ui=.bold./.test(selector))
    expect(new Set(outsideBold.map((d) => d.file))).toEqual(
      new Set(['apps/web/src/bold/bold-shape.css']),
    )
  })
})

describe('web code conventions', () => {
  test('no default exports in the web code (AGENTS.md naming)', () => {
    expect(webCode.filter((file) => /^\s*export\s+default\b/m.test(read(file))).map(rel)).toEqual(
      [],
    )
  })

  test('fonts come from @fontsource only: no Google Fonts or other remote font in any stylesheet, component or index.html', () => {
    const offenders = []
    for (const file of [...webCss, ...webCode, join(root, 'apps/web/index.html')])
      if (
        /fonts\.googleapis|fonts\.gstatic|@import\s+url\(\s*['"]?https?:|url\(\s*['"]?https?:/.test(
          read(file),
        )
      )
        offenders.push(rel(file))
    expect(offenders).toEqual([])
  })

  // COUNTEREXAMPLE (OPEN, the contract is the lead's): recipe-model-helpers.ts imports the server's workflow validator
  // straight from apps/server/src. The fix is to move validateDefinition into packages/contract. This list must hold
  // exactly that file, so a new offender fails and a fix (the file leaving the list) is noticed.
  const KNOWN_SERVER_IMPORTS = ['apps/web/src/bold/recipe-model-helpers.ts']

  test('the web code imports the server only in the known exception, and never names a Hermes credential file', () => {
    const imports = []
    const credentials = []
    for (const file of webCode) {
      const text = read(file)
      if (/from\s+['"][^'"]*(apps\/server|@score\/server|\/hermes\/)/.test(text))
        imports.push(rel(file))
      // Display text such as "hermes import ~/.hermes/backups/…" is fine; a credential file is not.
      if (/auth\.json|\.hermes\/\.env/.test(text)) credentials.push(rel(file))
    }
    expect(imports).toEqual(KNOWN_SERVER_IMPORTS)
    expect(credentials).toEqual([])
  })

  test('every web source file stays at or under 450 lines unless it is on the exception list', () => {
    const exceptions = new Set(
      JSON.parse(read(join(root, 'scripts/size-exceptions.json'))).map((e) => e.path),
    )
    const long = [...webCode, ...webCss]
      .filter((file) => read(file).split('\n').length - 1 > 450 && !exceptions.has(rel(file)))
      .map(rel)
    expect(long).toEqual([])
  })
})

describe('the plugin and the server agree on the hooks', () => {
  test('every hook score_bridge registers is a string the server bridge translation knows', () => {
    const init = read(join(root, 'hermes-plugin/score_bridge/__init__.py'))
    const hooks = [...init.match(/HOOKS = \(([\s\S]*?)\n\)/)[1].matchAll(/"([a-z_]+)"/g)].map(
      (m) => m[1],
    )
    expect(hooks.length).toBeGreaterThanOrEqual(14)
    const server = walk(join(root, 'apps/server/src/hermes/bridge'))
      .filter((f) => f.endsWith('.ts') && !isTest(f))
      .map(read)
      .join('\n')
    expect(hooks.filter((hook) => !server.includes(`'${hook}'`))).toEqual([])
  })
})

describe('the events the plugin builds satisfy the contract', () => {
  const fixture = JSON.parse(
    read(join(root, 'hermes-plugin/tests/fixtures/invariant-bridge-events.json')),
  )

  test('every event the plugin builds (one per hook, plus gaps) parses with the contract BridgeEventSchema', () => {
    expect(fixture.length).toBeGreaterThanOrEqual(17)
    for (const event of fixture)
      expect(BridgeEventSchema.safeParse(event).success, event.hook).toBe(true)
  })

  test('the fixture events of hook bridge.gap pass the server gap schema, and the plugin and server agree on every first/last/dropped in a grid', () => {
    const gaps = fixture.filter((event) => event.hook === 'bridge.gap')
    expect(gaps.length).toBe(3)
    for (const gap of gaps) expect(GapPayloadSchema.safeParse(gap.payload).success).toBe(true)
    for (let first = -1; first <= 7; first++)
      for (let last = -1; last <= 7; last++)
        for (let dropped = -1; dropped <= 9; dropped++) {
          const plugin = first > 0 && first <= last && dropped === last - first + 1
          const server = GapPayloadSchema.safeParse({
            from_counter: first,
            to_counter: last,
            dropped,
          }).success
          expect(server, `${first} ${last} ${dropped}`).toBe(plugin)
        }
  })
})

describe('the Hermes boundary of the plugin (source scan; the AST version is hermes-plugin/tests/test_invariants_boundary.py)', () => {
  test('only hermes_private.py names a Hermes module to import', () => {
    const offenders = []
    for (const file of walk(join(root, 'hermes-plugin/score_bridge')).filter((f) =>
      f.endsWith('.py'),
    )) {
      if (file.endsWith('hermes_private.py')) continue
      for (const m of read(file).matchAll(
        /^\s*(?:from|import)\s+(agent|gateway|hermes_cli|run_agent|tools|hermes)\b/gm,
      ))
        offenders.push(`${rel(file)}: ${m[0].trim()}`)
      if (/import_module\(/.test(read(file))) offenders.push(`${rel(file)}: import_module`)
    }
    expect(offenders).toEqual([])
  })
})
