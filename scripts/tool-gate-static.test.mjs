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

  const named = (type) =>
    type &&
    ts.isTypeReferenceNode(type) &&
    RUNNER_TYPES.test(type.typeName.getText(file).split('.').at(-1))
  const holdsRunner = (type) =>
    type !== undefined &&
    (named(type) || (ts.isTypeReferenceNode(type) && (type.typeArguments ?? []).some(named)))
  const startsWithTake = (fn) => {
    if (!fn.body) return false
    const start = ts.isBlock(fn.body) ? fn.body.statements[0] : fn.body
    return start !== undefined && /\btake\(\s*\w+\s*\)/.test(start.getText(file))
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
  ['another file of that name', 'domain/x.ts', "import { allow } from './allowed.ts'"],
])('accepted: %s', (_, rel, text) => {
  expect(faults(rel, text)).toEqual([])
})
