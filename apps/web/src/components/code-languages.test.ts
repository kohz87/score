import { ensureSyntaxTree, language } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { highlightTree } from '@lezer/highlight'
import { expect, test } from 'vitest'
import { scoreHighlight } from './code-editor-theme.ts'
import { LANGUAGES, languageOf } from './code-languages.ts'

/** Of each language something short, with a word in it that must have a colour. */
const SAMPLES: Record<string, [text: string, word: string]> = {
  Markdown: ['# Title\n', 'Title'],
  JavaScript: ['const a = 1\n', 'const'],
  TypeScript: ['type A = string\n', 'type'],
  JSON: ['{ "a": true }\n', 'true'],
  CSS: ['a { color: red }\n', 'color'],
  HTML: ['<p>a</p>\n', 'p'],
  Python: ['def a():\n  return 1\n', 'def'],
  YAML: ['a: 1\n', 'a'],
  SQL: ['SELECT a FROM b\n', 'SELECT'],
  Shell: ['if true; then echo a; fi\n', 'if'],
  TOML: ['a = "b"\n', '"b"'],
  INI: ['; words\n[a]\nb = c\n', '; words'],
  Dockerfile: ['FROM node\n', 'FROM'],
  Go: ['func a() {}\n', 'func'],
  Rust: ['fn a() {}\n', 'fn'],
  Java: ['class A {}\n', 'class'],
  C: ['int a = 1;\n', 'int'],
  'C++': ['class A {};\n', 'class'],
  'C#': ['class A {}\n', 'class'],
  Kotlin: ['fun a() {}\n', 'fun'],
  PHP: ['<p>\n<?php function a() { return $b; } ?>\n', 'function'],
  Ruby: ['def a\nend\n', 'def'],
  Swift: ['func a() {}\n', 'func'],
  Diff: ['+a\n-b\n', '+a'],
  XML: ['<a b="c"/>\n', '"c"'],
}

test('every language is loaded and colours its own words', async () => {
  for (const one of LANGUAGES) {
    const [text, word] = SAMPLES[one.name]!
    const state = EditorState.create({ doc: text, extensions: await one.load() })
    expect(state.facet(language), one.name).not.toBeNull()
    const coloured: string[] = []
    highlightTree(ensureSyntaxTree(state, text.length, 5_000)!, scoreHighlight, (from, to) => {
      coloured.push(text.slice(from, to).trim())
    })
    expect(coloured, one.name).toContain(word)
  }
}, 30_000)

test('the name of a file says its language', () => {
  const of = (path: string) => languageOf(path)?.name ?? null
  expect(of('a/b.PY')).toBe('Python')
  expect(of('Dockerfile')).toBe('Dockerfile')
  expect(of('ops/Dockerfile.dev')).toBe('Dockerfile')
  expect(of('Cargo.lock')).toBe('TOML')
  expect(of('icon.svg')).toBe('XML')
  for (const none of ['LICENSE', 'a.txt', 'a/py', 'constructor']) expect(of(none)).toBeNull()
})
