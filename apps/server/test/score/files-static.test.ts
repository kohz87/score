import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect, test } from 'vitest'

// The static half of RT-runtime.md 13 #14: Score's own runtime opens no files, so no tool can open one of a workspace. It
// sees imports, not a file opened by a function of another folder; of `workspace/` the tools may use the path rules only.

const SCORE = fileURLToPath(new URL('../../src/runtimes/score/', import.meta.url))
/** Files that may import the file system, each with its reason. */
const ALLOWED: Record<string, string> = {
  'sandbox/fake-sandbox.ts':
    'the made-up commands of fake mode, which save files in a folder for temporary files only',
  'sandbox/docker-probe.ts':
    'a file in Score’s home that the test container must not see, and a folder of its own',
  'sandbox/disk-guard.ts': 'free space, and the names and sizes in a work folder; reads no file',
  'sandbox/start-process.ts': 'finds docker, and makes the empty folder the docker client gets',
  'sandbox/workspace-hooks.ts': 'asks whether .git/hooks is a real folder, and opens nothing',
}

function opens(rel: string, text: string): string[] {
  const found: string[] = []
  const judge = (spec: string) => {
    if (/^(?:node:)?fs(?:\/promises)?$/.test(spec)) found.push(spec)
    if (rel.startsWith('tools/') && /(?:^|\/)workspace\/(?!policy\.ts$)/.test(spec))
      found.push(spec)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
        judge(node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments
      if (arg && ts.isStringLiteralLike(arg)) judge(arg.text)
      else found.push('a computed import')
    } else if (
      ts.isIdentifier(node) &&
      ['require', 'createRequire', 'getBuiltinModule'].includes(node.text)
    )
      found.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(rel, text, ts.ScriptTarget.ESNext, true))
  return found
}

test("nothing of Score's own runtime opens files, but for the files listed", () => {
  const files = readdirSync(SCORE, { recursive: true, encoding: 'utf8' }).filter((path) =>
    /\.[cm]?[jt]sx?$/.test(path),
  )
  expect(files).toContain('tools/file-tools.ts')
  const wrong = files
    .filter((path) => opens(path, readFileSync(join(SCORE, path), 'utf8')).length > 0)
    .filter((path) => !Object.hasOwn(ALLOWED, path))
  expect(wrong).toEqual([])
})

test.each([
  "import fs from 'node:fs/promises'",
  "import { openSync } from 'fs'",
  "export * from 'node:fs'",
  "const fs = await import('node:fs')",
  'const fs = await import(name)',
  "const fs = process.getBuiltinModule('node:fs')",
  "import { readText } from '../../../workspace/workspace-reader.ts'",
])('seen: %s', (text) => {
  expect(opens('tools/example.ts', text)).not.toEqual([])
})

test('the program is one constant, without a place for anything to go into (R3-5b)', () => {
  const text = readFileSync(join(SCORE, 'tools/file-script.ts'), 'utf8')
  const file = ts.createSourceFile('file-script.ts', text, ts.ScriptTarget.ESNext, true)
  const script = file.statements
    .filter(ts.isVariableStatement)
    .filter((statement) => (statement.declarationList.flags & ts.NodeFlags.Const) !== 0)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => declaration.name.getText(file) === 'FILE_SCRIPT')
  const value = script?.initializer
  if (!value || !ts.isTaggedTemplateExpression(value)) throw new Error('The program is gone')
  expect(value.tag.getText(file)).toBe('String.raw')
  expect(ts.isNoSubstitutionTemplateLiteral(value.template)).toBe(true)
})
