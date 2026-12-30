// RT.R3-15, invariant R3-15a: every way to a tool goes through the gate. `tool-gate-static.test.mjs` proves that a runner
// needs the gate's permission; this proves who can make a runner, a sandbox or a connection of a tool at all. It reads
// names in the syntax tree. Not seen: a function that is handed on under another name by one of the files listed.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

const ROOT = 'apps/server/src'
const JOIN = 'start-server-score-tools.ts'
const SANDBOXES = 'start-server-score-sandboxes.ts'

const PROGRAMS = 'start-server-connector-programs.ts'

/** Each maker: where it is defined, and every other file that may name it, with the reason. */
const MAKERS = {
  createGate: ['runtimes/score/gate.ts', { [JOIN]: 'makes the one gate' }],
  createShellTool: ['runtimes/score/tools/shell-tool.ts', { [JOIN]: 'makes the runner' }],
  createFileTools: ['runtimes/score/tools/file-tools.ts', { [JOIN]: 'makes the runner' }],
  createWebFetch: ['runtimes/score/tools/web-fetch.ts', { [JOIN]: 'makes the runner' }],
  createSearchService: [
    'runtimes/score/search-services/create.ts',
    { 'start-server-score.ts': 'for the runner of web_search and the button Test' },
  ],
  createWebSearch: ['runtimes/score/tools/web-search.ts', { [JOIN]: 'makes the runner' }],
  createBrowserTool: ['runtimes/score/tools/browser.ts', { [JOIN]: 'makes the runner' }],
  createBrowserDesks: [
    'runtimes/score/browser-desks.ts',
    { [JOIN]: 'for the gate and the runner' },
  ],
  createMcpTool: ['runtimes/score/tools/mcp-tool.ts', { [JOIN]: 'makes the runner' }],
  createOwnTools: ['runtimes/score/tools/own-tools.ts', { [JOIN]: 'makes the runner' }],
  createAskPerson: [
    'runtimes/score/tools/ask-person.ts',
    { [JOIN]: 'for the runner of own tools' },
  ],
  readWorkspaceRules: [
    'runtimes/score/tools/workspace-rules.ts',
    { [JOIN]: 'with the gate’s permission for that one file' },
  ],
  createTurnTools: ['domain/mcp-servers/listing.ts', { [JOIN]: 'lists servers before a turn' }],
  createKeeper: ['connector-programs/keeper.ts', { [PROGRAMS]: 'live mode' }],
  createProgramMaker: ['connector-programs/maker.ts', { [PROGRAMS]: 'live mode' }],
  startProgram: [
    'connector-programs/box-start.ts',
    {
      'connector-programs/keeper.ts': 'after a person’s yes',
      'work-apps/keeper.ts': 'the app of a goal, by a command that a person set with the password',
    },
  ],
  createDockerSandbox: ['runtimes/score/sandbox/docker-run.ts', { [SANDBOXES]: 'live mode' }],
  createLocalSandbox: ['runtimes/score/sandbox/local-run.ts', { [SANDBOXES]: 'live mode' }],
  createFakeSandbox: ['runtimes/score/sandbox/fake-sandbox.ts', { [SANDBOXES]: 'fake mode' }],
  liveSandboxes: [SANDBOXES, { [JOIN]: 'hands them to the runners' }],
  fakeSandboxes: [SANDBOXES, { [JOIN]: 'hands them to the runners' }],
  personBox: [JOIN, {}],
  buildScoreTools: [JOIN, { 'start-server-score.ts': 'hands the tools to the engine' }],
  engineTools: [JOIN, { 'start-server-score.ts': 'hands the tools to the engine' }],
  pinnedRequest: [
    'net/pinned-client.ts',
    {
      'desks/desktop/driver/keeper.ts':
        'one known file from GitHub, after a person’s press (decision 264)',
      'net/mcp-conversation.ts': 'talks to MCP servers, for net/mcp-client.ts',
      'net/oauth-fetch.ts': 'services that sign a person in to a connector',
      'net/pinned-fetch.ts': 'model servers a person marked as local, and search services',
      'runtimes/score/tools/web-fetch.ts': 'the runner of web_fetch',
    },
  ],
  pinnedFetch: [
    'net/pinned-fetch.ts',
    {
      'runtimes/score/providers/create.ts': 'model servers a person marked as local',
      'runtimes/score/search-services/create.ts': 'the search service a person chose',
      'telegram/api.ts': 'the person’s own Telegram bot (RT.U5-2)',
    },
  ],
  callMcpTool: [
    'net/mcp-client.ts',
    { 'runtimes/score/tools/mcp-tool.ts': 'the runner of MCP tools' },
  ],
  oauthFetch: [
    'net/oauth-fetch.ts',
    { 'net/oauth-client.ts': 'finds a service, trades codes and renews tokens' },
  ],
  createSignIns: ['domain/connector-sign-in/sign-ins.ts', { [JOIN]: 'the one keeper of sign-ins' }],
  MadeUpServices: ['fake/connector-services.ts', { [JOIN]: 'fake mode’s whole network' }],
  listMcpTools: [
    'net/mcp-client.ts',
    { 'domain/mcp-servers/listing.ts': 'asks which tools there are, and runs none' },
  ],
}
/** Files under `runtimes/score/` that may reach the computer or the network by themselves. */
const REACHES = {
  'runtimes/score/sandbox/start-process.ts': 'starts docker, and the helper that starts bwrap',
}
const REACHING =
  /^(?:node:)?(?:child_process|cluster|worker_threads|net|tls|dgram|http|https|http2|dns|dns\/promises)$/

/** What is wrong with one file; `rel` is its path under apps/server/src. */
export function faults(rel, text) {
  const found = new Set()
  const module = (spec) => {
    if (rel.startsWith('runtimes/score/') && REACHING.test(spec) && !Object.hasOwn(REACHES, rel))
      found.add(`imports ${spec}`)
  }
  const visit = (node) => {
    if (ts.isIdentifier(node) && Object.hasOwn(MAKERS, node.text)) {
      const [home, callers] = MAKERS[node.text]
      if (rel !== home && !Object.hasOwn(callers, rel)) found.add(`names ${node.text}`)
    }
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text
      module(spec)
      const bindings = ts.isImportDeclaration(node)
        ? node.importClause?.namedBindings
        : node.exportClause
      // `import * as x` and `export *` name nothing, so what they hand on couldn't be seen.
      const whole = bindings ? !bindings.elements : ts.isExportDeclaration(node)
      const homes = Object.values(MAKERS).map(([home]) => home.split('/').at(-1))
      if (whole && homes.includes(spec.split('/').at(-1))) found.add(`takes all of ${spec}`)
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments
      if (arg && ts.isStringLiteralLike(arg)) module(arg.text)
      else if (rel.startsWith('runtimes/score/')) found.add('imports a computed module')
    }
    if (
      rel.startsWith('runtimes/score/') &&
      ts.isIdentifier(node) &&
      ['require', 'createRequire', 'getBuiltinModule'].includes(node.text)
    )
      found.add(`names ${node.text}`)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(rel, text, ts.ScriptTarget.ESNext, true))
  return [...found]
}

const sources = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
  .map((path) => [path.split(sep).join('/'), readFileSync(join(ROOT, path), 'utf8')])

test('only the join makes gates, sandboxes, runners and connections, and only one file starts a process (R3-15a)', () => {
  expect(sources.flatMap(([rel, text]) => faults(rel, text).map((one) => `${rel} ${one}`))).toEqual(
    [],
  )
})

test('only Code gets the box in which a person’s commands run (RT.U4-9)', () => {
  const taking = sources.filter(([, text]) => /\btools\s*\.\s*person\b/.test(text))
  expect(taking.map(([rel]) => rel)).toEqual(['start-server-code.ts'])
})

test('every file of the lists still has its reason: it names what it is listed for', () => {
  const textOf = Object.fromEntries(sources)
  for (const [maker, [home, callers]] of Object.entries(MAKERS))
    for (const rel of [home, ...Object.keys(callers)])
      expect([maker, rel, textOf[rel]?.includes(maker)]).toEqual([maker, rel, true])
  for (const rel of Object.keys(REACHES)) expect(textOf[rel]).toMatch(/node:child_process/)
})

test.each([
  ...Object.keys(MAKERS).map((maker) => [
    `a route that names ${maker}`,
    'http/example.ts',
    `import { ${maker} } from './x.ts'\n${maker}({})`,
  ]),
  ['another name', 'http/example.ts', "import { createGate as make } from '../x.ts'"],
  ['a second-hand export', 'http/example.ts', "export { createFileTools } from '../x.ts'"],
  ['the whole module', 'http/example.ts', "import * as all from '../net/mcp-client.ts'"],
  ['an export of all', 'http/example.ts', "export * from '../net/pinned-client.ts'"],
  ...['child_process', 'net', 'http', 'https', 'dns', 'dns/promises', 'tls'].map((name) => [
    `a tool that takes ${name}`,
    'runtimes/score/tools/example.ts',
    `import * as x from 'node:${name}'`,
  ]),
  ['a late import', 'runtimes/score/tools/example.ts', "await import('node:net')"],
  ['a computed one', 'runtimes/score/tools/example.ts', 'await import(name)'],
  ['the back door', 'runtimes/score/tools/example.ts', "process.getBuiltinModule('net')"],
])('refused: %s', (_, rel, text) => {
  expect(faults(rel, text)).not.toEqual([])
})

test.each([
  ['the join', JOIN, "import { createGate } from './runtimes/score/gate.ts'\ncreateGate({})"],
  ['a type', 'http/example.ts', "import type { Gate } from '../runtimes/score/gate.ts'"],
  ['a route with sockets', 'http/example.ts', "import net from 'node:net'"],
])('accepted: %s', (_, rel, text) => {
  expect(faults(rel, text)).toEqual([])
})
