// RT.R5-6: new tasks and repeating jobs are Score's. Nobody calls Hermes' `createTask`, `createRoutine` or `moveRoutine`: the
// places that make one hold the composite port, whose members of these names are Score's (engines/own-work.ts). It is a check
// of the syntax tree. Not seen: a member picked by a computed name, or a port handed on under another type.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

const ROOT = 'apps/server/src'
const MAKES = new Set(['createTask', 'createRoutine', 'moveRoutine'])
/** The only places that make one, and what they call. */
const MAKERS = {
  // The live story of fake mode gives its tasks as a person would.
  'fake/story.ts': ['port.createTask'],
  'http/plan-start.ts': ['port.createTask'],
  // The `/assign` of a message that named somebody outside the room: its task is made once they are added (decision 233).
  'http/rooms/add-mentioned.ts': ['port.createTask'],
  'http/rooms/post-message.ts': ['port.createRoutine', 'port.createTask'],
  'http/routines.ts': ['port.createRoutine', 'port.moveRoutine'],
  'http/tasks.ts': ['port.createTask'],
}

/** Where the type of `port` is said, when it isn't in the file itself. */
const TYPED_IN = {
  'http/rooms/add-mentioned.ts': 'http/rooms/context.ts',
  'http/rooms/post-message.ts': 'http/rooms/context.ts',
}

const sources = readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
  .map((entry) => join(entry.parentPath, entry.name))
  .map((path) => ({
    rel: relative(ROOT, path).split(sep).join('/'),
    text: readFileSync(path, 'utf8'),
  }))
  .filter(({ rel }) => !rel.startsWith('hermes/'))

/** Every use of such a member of something: called, handed on, taken out by destructuring or by a fixed name. */
export function uses(rel, text) {
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.ESNext, true)
  const found = []
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && MAKES.has(node.name.text))
      found.push(node.getText(file).replace(/\s+/g, ''))
    if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      MAKES.has(node.argumentExpression.text)
    )
      found.push(node.getText(file))
    if (
      ts.isBindingElement(node) &&
      ts.isObjectBindingPattern(node.parent) &&
      MAKES.has((node.propertyName ?? node.name).getText(file))
    )
      found.push(`{ ${node.getText(file)} }`)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

test('only the routes that make tasks and repeating jobs call these members, on the port they were given', () => {
  const found = Object.fromEntries(
    sources
      .map(({ rel, text }) => [rel, [...new Set(uses(rel, text))].sort()])
      .filter(([, list]) => list.length > 0)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  )
  expect(found).toEqual(MAKERS)
})

test('those routes hold the composite port, and nobody outside engines/ and hermes/ builds or unwraps one', () => {
  const textOf = (rel) => sources.find((source) => source.rel === rel).text
  for (const rel of Object.keys(MAKERS)) {
    const typed = TYPED_IN[rel] ?? rel
    expect(/\bport: (?:EnginePort\b|Pick<\s*EnginePort\b)/.test(textOf(typed)), typed).toBe(true)
    expect(/\bHermesPort\b/.test(textOf(rel) + textOf(typed)), rel).toBe(false)
  }
  const guards = sources.filter(({ text }) => /\bguardHermes\b/.test(text)).map(({ rel }) => rel)
  expect(guards.sort()).toEqual(['engines/guard.ts', 'engines/registry.ts'])
})

test('the way in has no such member of Hermes to call', () => {
  const { text } = sources.find(({ rel }) => rel === 'engines/own-work.ts')
  expect(text).toMatch(
    /guarded: Omit<HermesPort, 'createTask' \| 'createRoutine' \| 'moveRoutine'>/,
  )
})

test('the check sees each way to reach one', () => {
  expect(uses('x.ts', 'hermes.createTask(a)')).toHaveLength(1)
  expect(uses('x.ts', "port['createRoutine'](a)")).toHaveLength(1)
  expect(uses('x.ts', 'const { moveRoutine: m } = port')).toHaveLength(1)
  expect(uses('x.ts', 'const f = deps.port.createTask')).toEqual(['deps.port.createTask'])
  expect(uses('x.ts', 'createTask(sqlite, req, now)')).toEqual([])
})
