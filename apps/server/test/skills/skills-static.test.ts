import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect, test } from 'vitest'

// R4-6c and R4-6d: there is no file system on the way of a skill, so no path in it can be opened, and nothing that could run a
// text of it. It is a check of the syntax tree: every import of these files is listed, and what is listed was looked at. The
// one function that takes a skill's text and may do more than store it is `parseNote` of the vault, whose YAML reader refuses
// scripts; of its file nothing else is taken.

const SRC = fileURLToPath(new URL('../../src/', import.meta.url))
const IMPORTS: Record<string, string[]> = {
  'domain/skills/parse.ts': [
    ...['../../knowledge/note.ts', '../../redact-keys.ts', '../../visible-text.ts'],
    ...['@score/contract', 'node:crypto'],
  ],
  'domain/skills/store.ts': [
    ...['../../errors.ts', '../../redact-keys.ts', '../../visible-text.ts'],
    ...['../score-agents/store.ts', './parse.ts', '@score/contract', 'node:sqlite', 'zod'],
  ],
  'runtimes/score/tools/load-skill.ts': [
    ...['../../../db/index.ts', '../../../domain/skills/parse.ts', '../../../redact-keys.ts'],
    ...['../../../domain/skills/store.ts', '../tool-specs.ts', './allowed.ts', './ask-person.ts'],
    ...[
      './checked-arguments.ts',
      './gate-rules.ts',
      './limits.ts',
      './types.ts',
      'node:sqlite',
      'zod',
    ],
  ],
  'http/skills.ts': [
    ...['../auth/human.ts', '../db/index.ts', '../domain/agents.ts'],
    ...['../domain/model-provider-ref.ts', '../domain/score-agents/detail.ts'],
    ...['../domain/skills/parse.ts', '../domain/skills/store.ts', '../errors.ts'],
    ...['../hub/ingest.ts', './idempotency.ts', '@score/contract', 'fastify', 'zod'],
  ],
}
const RUNS = ['require', 'createRequire', 'getBuiltinModule', 'process', 'eval', 'Function']

function reads(name: string, text: string) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true)
  const imports: string[] = []
  const wrong: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) imports.push((node.moduleSpecifier as ts.StringLiteral).text)
      if (
        /\/note\.ts'/.test(node.getText()) &&
        !/^import \{ parseNote \} from/.test(node.getText())
      )
        wrong.push('more of the vault')
    } else if (node.kind === ts.SyntaxKind.ImportKeyword && ts.isCallExpression(node.parent))
      wrong.push('import()')
    else if (ts.isIdentifier(node) && RUNS.includes(node.text)) wrong.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { imports: imports.sort(), wrong }
}

test('a skill never meets the file system or anything that runs a text (R4-6c, R4-6d)', () => {
  const inFolder = readdirSync(`${SRC}domain/skills`).map((name) => `domain/skills/${name}`)
  expect(Object.keys(IMPORTS)).toEqual(expect.arrayContaining(inFolder))
  for (const [name, imports] of Object.entries(IMPORTS))
    expect(reads(name, readFileSync(SRC + name, 'utf8')), name).toEqual({
      imports: imports.sort(),
      wrong: [],
    })
})

test('only the store has SQL on the three tables', () => {
  const naming = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts'))
    .filter((path) => /\bscore_skill(?:s|_files|_agents)\b/.test(readFileSync(SRC + path, 'utf8')))
  expect(naming).toEqual(['domain/skills/store.ts'])
})

test.each([
  "const fs = await import('node:fs')",
  'const run = new Function(text)',
  "import { parseNote, serialiseNote } from '../../knowledge/note.ts'",
  "process.getBuiltinModule('node:fs')",
])('seen: %s', (text) => {
  expect(reads('example.ts', text).wrong).not.toEqual([])
})
