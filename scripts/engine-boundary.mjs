// Code every engine uses must not depend on Hermes (RT.R1a, docs/invariants/v2-runtime.md). runtimes/ may import
// from hermes/ only what is listed below; domain/engine/ may not reach hermes/ at all, not even through other files.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

/** What runtimes/ still takes from hermes/. The list may only get shorter: lower MAX_ALLOWED with each removal. */
export const ALLOWED = [
  {
    file: 'apps/server/src/runtimes/coding/port.ts',
    name: 'HermesPort',
    reason:
      'the coding runtime is a Proxy over the Hermes port; RT.R1b replaces it with the engine registry',
  },
]
export const MAX_ALLOWED = 1

const posix = (path) => path.split(sep).join('/')
const within = (path, dir) => path === dir || path.startsWith(dir + sep)

function sources(dir, files = []) {
  if (!existsSync(dir)) return files
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = join(dir, entry.name)
    if (entry.isDirectory()) sources(child, files)
    else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(child)
  }
  return files
}

/** The names an import or re-export takes; '*' for a whole module. */
function namesOf(clause) {
  if (!clause) return ['*']
  if (ts.isNamedExports(clause)) return clause.elements.map((e) => (e.propertyName ?? e.name).text)
  if (ts.isNamedImports(clause)) return clause.elements.map((e) => (e.propertyName ?? e.name).text)
  return ['*']
}

/** Every module a file refers to: static imports, re-exports, import() and import types. */
function references(path) {
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ESNext, true)
  const found = []
  const add = (node, names) => {
    if (node && ts.isStringLiteralLike(node)) found.push({ spec: node.text, names })
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const names = clause?.name ? ['*'] : namesOf(clause?.namedBindings)
      add(node.moduleSpecifier, names)
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, namesOf(node.exportClause))
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, [node.qualifier?.getText().split('.')[0] ?? '*'])
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments
      if (arg && ts.isStringLiteralLike(arg)) add(arg, ['*'])
      // Built at run time: judged by its fixed prefix, so `../hermes/${name}` is still seen.
      else if (arg && ts.isTemplateExpression(arg))
        found.push({ spec: arg.head.text, names: ['*'] })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

const targetOf = (path, spec) => (spec.startsWith('.') ? resolve(dirname(path), spec) : null)

export function checkEngineBoundary(root = process.cwd(), allowed = ALLOWED, max = MAX_ALLOWED) {
  const src = join(root, 'apps/server/src')
  const neutral = join(src, 'domain/engine')
  if (!existsSync(neutral)) return []
  const hermes = join(src, 'hermes')
  const errors = []
  const used = new Set()

  for (const path of sources(join(src, 'runtimes'))) {
    const rel = posix(relative(root, path))
    for (const { spec, names } of references(path)) {
      const target = targetOf(path, spec)
      if (!target || !within(target, hermes)) continue
      for (const name of names) {
        const entry = allowed.find((item) => item.file === rel && item.name === name)
        if (entry) used.add(entry)
        else errors.push(`${rel} imports ${name} from ${spec}: runtimes/ must not use hermes/.`)
      }
    }
  }

  const queue = sources(neutral).map((path) => ({ path, from: posix(relative(root, path)) }))
  const seen = new Set(queue.map((item) => item.path))
  for (const { path, from } of queue) {
    for (const { spec } of references(path)) {
      const target = targetOf(path, spec)
      if (!target) continue
      if (within(target, hermes))
        errors.push(`${from} reaches ${posix(relative(root, target))}: domain/engine/ is neutral.`)
      else if (!seen.has(target) && existsSync(target) && statSync(target).isFile()) {
        seen.add(target)
        queue.push({ path: target, from })
      }
    }
  }

  for (const entry of allowed) {
    if (!used.has(entry))
      errors.push(`${entry.file} no longer imports ${entry.name}: remove it from the allowlist.`)
    if (!entry.reason) errors.push(`${entry.file} ${entry.name} needs a reason.`)
  }
  if (allowed.length > max) errors.push(`The hermes/ allowlist grew past ${max}: it only shrinks.`)
  return errors
}
