// RT.R3-13 and RT.R3-14, invariant R3-13e: each vendor's web search, how it is asked and answered, is known in one file. It reads every source file, comments left out.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

const PROVIDERS = 'apps/server/src/runtimes/score/providers'
const SERVICES = 'apps/server/src/runtimes/score/search-services'
/** Words of a vendor, and the one file that may have them. */
const SHAPES = {
  web_search_20250305: `${PROVIDERS}/search-anthropic.ts`,
  web_search_tool_result: `${PROVIDERS}/search-anthropic.ts`,
  web_search_requests: `${PROVIDERS}/search-anthropic.ts`,
  pause_turn: `${PROVIDERS}/search-anthropic.ts`,
  max_uses: `${PROVIDERS}/search-anthropic.ts`,
  web_search_call: `${PROVIDERS}/search-openai.ts`,
  url_citation: `${PROVIDERS}/search-openai.ts`,
  max_tool_calls: `${PROVIDERS}/search-openai.ts`,
  'api.tavily.com': `${SERVICES}/tavily.ts`,
  // How Codex is started to search the web (RT.R3-30).
  'web_search="live"': 'apps/server/src/runtimes/coding/search/launch.ts',
  search_depth: `${SERVICES}/tavily.ts`,
  published_date: `${SERVICES}/tavily.ts`,
  include_usage: `${SERVICES}/tavily.ts`,
  publishedDate: `${SERVICES}/searxng.ts`,
}
const files = ['apps/server/src', 'apps/web/src', 'packages/contract/src'].flatMap((root) =>
  readdirSync(root, { recursive: true })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
    .map((name) => join(root, name).split(sep).join('/')),
)

/** Every name and text of a file; a comment is neither. */
function wordsOf(path) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest)
  const words = []
  const visit = (node) => {
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
      words.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return words
}

test('the shapes of each vendor stand in their own files only', () => {
  expect(files.length).toBeGreaterThan(500)
  const seen = Object.fromEntries(Object.keys(SHAPES).map((shape) => [shape, new Set()]))
  for (const file of files)
    for (const word of wordsOf(file))
      for (const shape of Object.keys(SHAPES)) if (word.includes(shape)) seen[shape].add(file)
  for (const [shape, file] of Object.entries(SHAPES))
    expect([shape, ...seen[shape]]).toEqual([shape, file])
})

test('what a provider sends sealed is named nowhere, so nobody can show or store it', () => {
  for (const file of files)
    expect(wordsOf(file).join('\n'), file).not.toMatch(/encrypted_(?:content|index)/)
})
