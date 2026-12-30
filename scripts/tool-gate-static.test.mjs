// RT.R3-1: `runtimes/score/tools/allowed.ts` is the only door to a tool. `gate.ts` alone may import `allow`, and every
// runner takes the permission it was given. It is a check of the syntax tree. Not seen: a runner that never names a type of
// `tools/types.ts` or `tools/allowed.ts` and gets its type from the place it is handed to.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

const DOOR = 'runtimes/score/tools/allowed.ts'
const GATE = 'runtimes/score/gate.ts'
const SOURCE = /\.[cm]?[jt]sx?$/

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return SOURCE.test(entry.name) ? [path] : []
  })

/** Whether a module text names the door, with any extension or none. A computed one is judged by its fixed part. */
const isDoor = (rel, spec) =>
  spec.startsWith('.') &&
  posix.join(dirname(rel), spec).replace(SOURCE, '') === DOOR.replace(SOURCE, '')

const RUNNER_TYPES = /^(?:ToolRunner|Allowed)$/

/** What is wrong with one file; `rel` is its path under apps/server/src. */
export function faults(rel, text) {
  if (rel === DOOR) return []
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.ESNext, true)
  const found = []
  let takes = false // `take` imported from the door, under its own name
  let runs = 0 // functions that are given a permission
  let first = 0 // … whose first statement uses `take`
  let otherTake = false // something else in the file is called `take`
  let allowName = null // what the gate calls `allow`

  const named = (type) =>
    type &&
    ts.isTypeReferenceNode(type) &&
    RUNNER_TYPES.test(type.typeName.getText(file).split('.').at(-1))
  const holdsRunner = (type) =>
    type !== undefined &&
    (named(type) || (ts.isTypeReferenceNode(type) && (type.typeArguments ?? []).some(named)))
  /** Whether `take(<name>)` runs before anything else in the expression: only what is always evaluated first counts. */
  const takesFirst = (node, name) => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isPropertyAccessExpression(node)
    )
      return takesFirst(node.expression, name)
    if (!ts.isCallExpression(node) || node.questionDotToken || !ts.isIdentifier(node.expression))
      return false
    const [arg] = node.arguments
    if (arg === undefined) return false
    return node.expression.text === 'take'
      ? ts.isIdentifier(arg) && arg.text === name
      : takesFirst(arg, name)
  }
  /** The first statement takes the parameter that holds the permission, and nothing can run before it. */
  const startsWithTake = (fn) => {
    const given = fn.parameters.find((p) => p.type?.getText(file) === 'Allowed') ?? fn.parameters[0]
    if (!fn.body || !given || !ts.isIdentifier(given.name)) return false
    // A default value runs before the body does.
    if (fn.parameters.some((p) => p.initializer || !ts.isIdentifier(p.name))) return false
    const start = ts.isBlock(fn.body) ? fn.body.statements[0] : fn.body
    if (start === undefined) return false
    const first = ts.isVariableStatement(start)
      ? start.declarationList.declarations[0].initializer
      : ts.isExpressionStatement(start) || ts.isReturnStatement(start)
        ? start.expression
        : ts.isBlock(fn.body)
          ? undefined
          : start
    return first !== undefined && takesFirst(first, given.name.text)
  }
  /** The `run` functions inside a node: a method, or a property that holds a function. */
  const runners = (node, visit) => {
    const name = node.name && ts.isIdentifier(node.name) ? node.name.text : null
    if (name === 'run') {
      if (ts.isMethodDeclaration(node)) visit(node)
      else if (
        (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) &&
        node.initializer &&
        ts.isFunctionLike(node.initializer)
      )
        visit(node.initializer)
      // `run: other` or `{ run }`: what it does isn't here to be read.
      else if (
        ts.isPropertyAssignment(node) ||
        ts.isPropertyDeclaration(node) ||
        ts.isShorthandPropertyAssignment(node)
      )
        found.push('has a run that is made elsewhere')
    }
    ts.forEachChild(node, (child) => runners(child, visit))
  }
  const seen = new Set()
  const checkRuns = (node) => {
    let count = 0
    runners(node, (fn) => {
      count += 1
      if (seen.has(fn)) return
      seen.add(fn)
      runs += 1
      if (startsWithTake(fn)) first += 1
    })
    return count
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && isDoor(rel, node.moduleSpecifier.text)) {
      const bindings = node.importClause?.namedBindings
      if (!bindings || !ts.isNamedImports(bindings) || node.importClause.name)
        found.push('imports the whole door')
      else
        for (const element of bindings.elements) {
          const name = (element.propertyName ?? element.name).text
          if (name === 'allow' && rel !== GATE) found.push('imports allow')
          if (name === 'allow' && rel === GATE) allowName = element.name.text
          if (name === 'take' && element.name.text === 'take') takes = true
        }
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      isDoor(rel, node.moduleSpecifier.text)
    ) {
      found.push('exports from the door')
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments
      if (!arg || !ts.isStringLiteralLike(arg)) {
        if (rel.startsWith('runtimes/score/')) found.push('imports a computed module')
      } else if (isDoor(rel, arg.text)) found.push('imports the whole door')
    }
    // The gate may call `allow` and nothing else: no export, no other name for it, no handing it on.
    if (
      allowName !== null &&
      ts.isIdentifier(node) &&
      node.text === allowName &&
      !ts.isImportSpecifier(node.parent) &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    )
      found.push('hands allow on')
    if (
      node.name &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'take' &&
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionLike(node) ||
        ts.isClassLike(node))
    )
      otherTake = true
    // A runner: a class, a value or a function's answer with the type `ToolRunner`.
    if (
      ts.isClassLike(node) &&
      node.heritageClauses?.some((c) => /\bToolRunner\b/.test(c.getText(file)))
    ) {
      if (!checkRuns(node)) found.push('has a runner without a run of its own')
    } else if (
      (ts.isVariableDeclaration(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isAsExpression(node)) &&
      holdsRunner(node.type) &&
      (node.initializer ?? node.expression)
    ) {
      checkRuns(node)
    } else if (ts.isFunctionLike(node) && node.body && holdsRunner(node.type)) {
      checkRuns(node)
    }
    // Any function that is given an `Allowed` by name.
    if (
      ts.isFunctionLike(node) &&
      node.body &&
      !seen.has(node) &&
      rel !== GATE &&
      node.parameters?.some((parameter) => parameter.type?.getText(file) === 'Allowed')
    ) {
      seen.add(node)
      runs += 1
      if (startsWithTake(node)) first += 1
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  if (runs > 0 && otherTake) found.push('has another take')
  if (runs > 0 && !takes) found.push('runs a tool without take from the door')
  if (first < runs) found.push('has a run whose first line isn’t take')
  return found
}

test('only the gate imports allow, and every runner takes its permission first', () => {
  const root = 'apps/server/src'
  expect(existsSync(join(root, DOOR))).toBe(true)
  const wrong = files(root).flatMap((path) => {
    const rel = path
      .slice(root.length + 1)
      .split(sep)
      .join('/')
    return faults(rel, readFileSync(path, 'utf8')).map((fault) => `${rel} ${fault}`)
  })
  expect(wrong).toEqual([])
})

/** What leads to an agent's browser, or out of its desk, and the only files that may name it (R6-8b). */
const TO_A_DESK = {
  buildDesks: ['start-server-desks.ts', 'start-server.ts'],
  joinDesks: ['desks/desk-join.ts', 'start-server-desks.ts'],
  createDesks: ['desks/desks.ts', 'start-server-desks.ts'],
  createFakeDesks: ['desks/fake-desks.ts', 'start-server-desks.ts'],
  createDeskProxy: [
    'desks/proxy/desk-proxy.ts',
    // Of its own, for the npm registry and no other place, once the person has said yes (decision 266): it leads to no browser.
    'runtimes/coding/agent-box/package-door.ts',
    // Of its own, for connectors that are programs (RT.R3-11): it leads out of their boxes and to no browser.
    'start-server-connector-programs.ts',
    'start-server-desks.ts',
  ],
  createBrowserLines: ['desks/browser-lines.ts', 'desks/desk-join.ts'],
  createScoreLease: ['desks/desk-join.ts', 'desks/score-lease.ts'],
  createWire: ['desks/browser-lines.ts', 'desks/browser/wire.ts'],
  createBrowser: ['desks/browser-lines.ts', 'desks/browser/page.ts'],
  createBrowserTool: ['runtimes/score/tools/browser.ts', 'start-server-score-tools.ts'],
  checkedConnect: ['desks/proxy/desk-proxy.ts', 'net/checked-connect.ts'],
}

/** Which of these names a file uses as code, imported under another name too. */
export function namesIn(text) {
  const file = ts.createSourceFile('x.ts', text, ts.ScriptTarget.ESNext, true)
  const found = new Set()
  const visit = (node) => {
    if (
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
      Object.hasOwn(TO_A_DESK, node.text)
    )
      found.add(node.text)
    // A whole module would hand all of its names on.
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      /\/(?:desks|desk-join|fake-desks|desk-proxy|browser-lines|score-lease|wire|checked-connect)\.ts$/.test(
        node.moduleSpecifier?.text ?? '',
      ) &&
      (ts.isExportDeclaration(node)
        ? !node.isTypeOnly
        : node.importClause?.namedBindings && ts.isNamespaceImport(node.importClause.namedBindings))
    )
      found.add('a whole module')
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

test('R6-8b: only the listed files lead to an agent’s browser or out of its desk', () => {
  const root = 'apps/server/src'
  const users = Object.fromEntries(Object.keys(TO_A_DESK).map((name) => [name, []]))
  users['a whole module'] = []
  for (const path of files(root)) {
    const rel = path
      .slice(root.length + 1)
      .split(sep)
      .join('/')
    for (const name of namesIn(readFileSync(path, 'utf8'))) users[name].push(rel)
  }
  for (const list of Object.values(users)) list.sort()
  expect(users).toEqual({ ...TO_A_DESK, 'a whole module': [] })
  // Under another name, and by a whole module, it is seen too.
  expect([...namesIn("import { createWire as line } from './wire.ts'")]).toEqual(['createWire'])
  expect([...namesIn("import * as all from '../desks/desks.ts'")]).toEqual(['a whole module'])
  expect([...namesIn("export * from './desks/browser-lines.ts'")]).toEqual(['a whole module'])
  expect([...namesIn('// createWire\nconst x = 1')]).toEqual([])
})

const TOOL = 'runtimes/score/tools/example.ts'
const TAKE = "import { take, type Allowed } from './allowed.ts'\n"

test.each([
  ['a value import', TOOL, "import { allow } from './allowed.ts'"],
  ['another name', TOOL, "import { allow as give } from './allowed.ts'"],
  ['another folder', 'domain/x.ts', "import { allow } from '../runtimes/score/tools/allowed.ts'"],
  ['no extension', TOOL, "import { allow } from './allowed'"],
  ['the whole module', TOOL, "import * as door from './allowed.ts'"],
  ['a re-export', TOOL, "export { take } from './allowed.ts'"],
  ['a re-export of all', TOOL, "export * from './allowed.ts'"],
  ['a dynamic import', TOOL, "const door = await import('./allowed.ts')"],
  ['a computed import', TOOL, 'const door = await import(`./${name}.ts`)'],
  ['a class without take', TOOL, 'class A implements ToolRunner { async run(a) { go(a.call) } }'],
  ['a value without take', TOOL, 'const a: ToolRunner = { run: async (a) => go(a.call) }'],
  ['a factory without take', TOOL, 'const f = (): ToolRunner => ({ async run(a) { go(a.call) } })'],
  ['a function given Allowed', TOOL, 'export function run(a: Allowed) { return go(a.call) }'],
  [
    'take after something else',
    TOOL,
    `${TAKE}const a: ToolRunner = { async run(a) { await go(a.call); take(a) } }`,
  ],
  [
    'one runner of two',
    TOOL,
    `${TAKE}const a: ToolRunner = { async run(a) { take(a) } }\nconst b: ToolRunner = { async run(b) { go(b) } }`,
  ],
  [
    'a take of its own',
    TOOL,
    'const take = (a) => a.call\nconst a: ToolRunner = { async run(a) { take(a) } }',
  ],
  // The review of RT.R3-1, finding 5: each of these passed.
  ['the gate exports allow', GATE, "import { allow } from './tools/allowed.ts'\nexport { allow }"],
  [
    'the gate exports it under another name',
    GATE,
    "import { allow as give } from './tools/allowed.ts'\nexport { give as make }",
  ],
  [
    'the gate exports a copy',
    GATE,
    "import { allow } from './tools/allowed.ts'\nexport const make = allow",
  ],
  [
    'the gate exports it by default',
    GATE,
    "import { allow } from './tools/allowed.ts'\nexport default allow",
  ],
  [
    'the gate hands it to a caller',
    GATE,
    "import { allow } from './tools/allowed.ts'\nexport const gate = () => ({ allow })",
  ],
  ...[
    ['take under a condition', 'if (x) take(a)'],
    ['take in a function that may never run', 'go(a.call, () => take(a))'],
    ['take after an argument that runs', 'go(start(a.call), take(a))'],
    ['take behind an and', 'x && take(a)'],
    ['take of something else', 'take(b)'],
    ['take as a second declaration', 'const x = go(a.call), call = take(a)'],
    ['take in a loop', 'for (const x of list) take(a)'],
  ].map(([name, body]) => [
    name,
    TOOL,
    `${TAKE}const r: ToolRunner = { async run(a) { ${body} } }`,
  ]),
  [
    'a default value that runs first',
    TOOL,
    `${TAKE}const r: ToolRunner = { async run(a, x = go(a.call)) { take(a) } }`,
  ],
  [
    'a take that is a parameter',
    TOOL,
    `${TAKE}const r: ToolRunner = { async run(a, take) { take(a) } }`,
  ],
  ['a run made elsewhere', TOOL, `${TAKE}const r: ToolRunner = { run: other }`],
  ['a run made elsewhere, by name', TOOL, `${TAKE}const r: ToolRunner = { run }`],
])('refused: %s', (_, rel, text) => {
  expect(faults(rel, text)).not.toEqual([])
})

test.each([
  ['the gate', GATE, "import { allow, type Allowed } from './tools/allowed.ts'"],
  ['a type', 'runtimes/score/loop.ts', "import type { Allowed } from './tools/allowed.ts'"],
  ['a runner', TOOL, `${TAKE}const a: ToolRunner = { async run(a) { const call = take(a) } }`],
  [
    'a class',
    TOOL,
    `${TAKE}class A implements ToolRunner { async run(a: Allowed) { const call = take(a) } }`,
  ],
  [
    'a factory',
    TOOL,
    `${TAKE}export function make(): ToolRunner { return { run: async (a) => go(take(a)) } }`,
  ],
  [
    'a caller',
    'runtimes/score/loop.ts',
    'async function step(runner: ToolRunner) { await runner.run(x) }',
  ],
  [
    'a gate that calls allow',
    GATE,
    "import { allow } from './tools/allowed.ts'\nexport const ask = (facts) => ({ do: 'run', allowed: allow(facts) })",
  ],
  [
    'a runner that takes a field of the call',
    TOOL,
    `${TAKE}const r: ToolRunner = { async run(a) { const { url } = take(a) as Fetch } }`,
  ],
  ['another file of that name', 'domain/x.ts', "import { allow } from './allowed.ts'"],
])('accepted: %s', (_, rel, text) => {
  expect(faults(rel, text)).toEqual([])
})
