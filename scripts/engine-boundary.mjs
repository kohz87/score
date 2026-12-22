// Code every engine uses must not depend on Hermes (RT.R1a, docs/invariants/v2-runtime.md). runtimes/ may import
// from hermes/ only what is listed below, as a type; domain/engine/ may not reach hermes/ at all, not even through
// other files; nothing outside hermes/ may `export … from` it.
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

// Every extension TypeScript or Node can load as code: .ts, .tsx, .mts, .cts, .js, .jsx, .mjs, .cjs.
const SOURCE = /\.[cm]?[jt]sx?$/

function sources(dir, files = []) {
  if (!existsSync(dir)) return files
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = join(dir, entry.name)
    if (entry.isDirectory()) sources(child, files)
    else if (entry.isFile() && SOURCE.test(entry.name)) files.push(child)
  }
  return files
}

/**
 * The names an import or re-export takes; '*' for a whole module. An empty list is a whole module too: under
 * verbatimModuleSyntax `import {} from` still loads it.
 */
function namesOf(clause) {
  if (clause && (ts.isNamedExports(clause) || ts.isNamedImports(clause)) && clause.elements.length)
    return clause.elements.map((e) => (e.propertyName ?? e.name).text)
  return ['*']
}

/**
 * Every module a file refers to (static imports, re-exports, import() and import types), and every way it loads
 * one that this check cannot read. `typeOnly` means the whole reference is erased: `import { type T }` is not.
 */
function references(path) {
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ESNext, true)
  const found = []
  const unreadable = new Set()
  const add = (node, names, kind, typeOnly = false) => {
    if (node && ts.isStringLiteralLike(node)) found.push({ spec: node.text, names, kind, typeOnly })
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const names = clause?.name ? ['*'] : namesOf(clause?.namedBindings)
      add(node.moduleSpecifier, names, 'import', clause?.isTypeOnly ?? false)
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, namesOf(node.exportClause), 'export', node.isTypeOnly)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, [node.qualifier?.getText().split('.')[0] ?? '*'], 'type', true)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments
      if (arg && ts.isStringLiteralLike(arg)) add(arg, ['*'], 'dynamic')
      else {
        unreadable.add('an import() that is not a plain string')
        // Its fixed prefix still shows where it points, so `../hermes/${name}` is named as hermes/.
        if (arg && ts.isTemplateExpression(arg))
          found.push({ spec: arg.head.text, names: ['*'], kind: 'prefix', typeOnly: false })
      }
    } else if (ts.isExternalModuleReference(node)) {
      unreadable.add('require')
    } else if (ts.isIdentifier(node) && /^(require|createRequire)$/.test(node.text)) {
      unreadable.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { found, unreadable }
}

const targetOf = (path, spec) => (spec.startsWith('.') ? resolve(dirname(path), spec) : null)

export function checkEngineBoundary(root = process.cwd(), allowed = ALLOWED, max = MAX_ALLOWED) {
  const src = join(root, 'apps/server/src')
  const neutral = join(src, 'domain/engine')
  if (!existsSync(neutral)) return []
  const hermes = join(src, 'hermes')
  const errors = []
  const used = new Set()

  const refuse = (rel, unreadable) => {
    for (const what of unreadable)
      errors.push(`${rel} uses ${what}: the boundary check cannot follow it.`)
  }

  for (const path of sources(join(src, 'runtimes'))) {
    const rel = posix(relative(root, path))
    const { found, unreadable } = references(path)
    refuse(rel, unreadable)
    for (const { spec, names, kind, typeOnly } of found) {
      const target = targetOf(path, spec)
      if (!target || !within(target, hermes)) continue
      for (const name of names) {
        const entry = allowed.find((item) => item.file === rel && item.name === name)
        // Marked used even when the kind is wrong: the entry is not stale.
        if (entry) used.add(entry)
        if (!entry)
          errors.push(`${rel} imports ${name} from ${spec}: runtimes/ must not use hermes/.`)
        else if (!typeOnly || kind === 'export')
          errors.push(`${rel} takes ${name} from ${spec}: only a type-only import is allowed.`)
      }
    }
  }

  // A re-export outside hermes/ would let any file take hermes/ code without naming it.
  for (const path of sources(src)) {
    if (within(path, hermes)) continue
    for (const { spec, kind } of references(path).found) {
      const target = targetOf(path, spec)
      if (kind === 'export' && target && within(target, hermes))
        errors.push(
          `${posix(relative(root, path))} re-exports from ${spec}: nothing outside hermes/ may.`,
        )
    }
  }

  const queue = sources(neutral).map((path) => ({ path, from: posix(relative(root, path)) }))
  const seen = new Set(queue.map((item) => item.path))
  for (const { path, from } of queue) {
    const rel = posix(relative(root, path))
    const { found, unreadable } = references(path)
    refuse(rel, unreadable)
    for (const { spec, kind } of found) {
      const target = targetOf(path, spec)
      if (!target) continue
      if (within(target, hermes))
        errors.push(`${from} reaches ${posix(relative(root, target))}: domain/engine/ is neutral.`)
      else if (kind === 'prefix') continue
      else if (!existsSync(target) || !statSync(target).isFile())
        errors.push(`${rel} imports ${spec}, which is not a file: the walk cannot follow it.`)
      else if (!seen.has(target)) {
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
  return [...new Set(errors)]
}
