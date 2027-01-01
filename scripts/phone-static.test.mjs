// Decision 232, invariant A0-1: who can reach the door for the app, what the door can reach, and which files
// of it speak to a network. It reads every import and text of the server, comments left out.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'
import { PHONE_COMMANDS } from '../apps/server/src/phone/api/commands.ts'

const ROOT = 'apps/server/src'
const HOME = `${ROOT}/phone/`
const files = readdirSync(ROOT, { recursive: true })
  .filter((name) => /\.ts$/.test(name))
  .map((name) => join(ROOT, name).split(sep).join('/'))

/** What a line takes of a module, types left out; `*`: all of it. */
const namesOf = (clause) => [
  ...(clause?.name ? ['default'] : []),
  ...(clause?.namedBindings === undefined
    ? []
    : ts.isNamespaceImport(clause.namedBindings)
      ? ['*']
      : clause.namedBindings.elements.filter((one) => !one.isTypeOnly).map((one) => (one.propertyName ?? one.name).text)), // prettier-ignore
]
function textsOf(path) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const imports = []
  const texts = []
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const { parent } = node
      const from = ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)
      const types = ts.isImportDeclaration(parent) && parent.importClause?.isTypeOnly
      const names = ts.isImportDeclaration(parent)
        ? namesOf(parent.importClause)
        : (parent.exportClause?.elements?.map((one) => (one.propertyName ?? one.name).text) ?? [
            '*',
          ])
      if (from)
        imports.push({ types, names, name: node.text.startsWith('.') ? join(path, '..', node.text).split(sep).join('/') : node.text }) // prettier-ignore
      else texts.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { imports, texts }
}
const read = new Map(files.map((path) => [path, textsOf(path)]))
const naming = (isIt) => files.filter((path) => isIt(read.get(path))).sort()
const inside = files.filter((path) => path.startsWith(HOME)).sort()
const outside = (path) => !path.startsWith(HOME)

test('only Settings › Devices and the app that joins them reach the door', () => {
  expect(inside.length).toBeGreaterThan(20)
  const reach = naming(({ imports }) => imports.some(({ name }) => name.startsWith(HOME)))
  expect(reach.filter(outside)).toEqual([
    // The type of what the app carries.
    `${ROOT}/app-options.ts`,
    // Which commands the app may approve (decision 274): it takes the look at letters, and nothing of the door.
    `${ROOT}/app-phone-commands.ts`,
    `${ROOT}/app-phone-files.ts`,
    `${ROOT}/app-phone.ts`,
    `${ROOT}/http/devices.ts`,
  ])
  const rule = read.get(`${ROOT}/app-phone-commands.ts`).imports.map(({ name }) => name)
  expect(rule.filter((name) => name.startsWith(HOME))).toEqual([`${HOME}api/alike.ts`])
  const joined = naming(({ imports }) =>
    imports.some(({ name }) => [`${ROOT}/app-phone.ts`, `${ROOT}/http/devices.ts`].includes(name)),
  )
  expect(joined).toEqual([`${ROOT}/app-phone.ts`, `${ROOT}/app.ts`])
})

test('its tables are named in its own folder only', () => {
  const tables =
    /\b(?:phone_(?:door|sends|files|acts)\b|(?:FROM|INTO|UPDATE|JOIN|DELETE FROM) phones\b)/
  const named = naming(({ texts }) => texts.some((text) => tables.test(text)))
  expect(named.filter(outside)).toEqual([])
  expect(named).toContain(`${HOME}store.ts`)
})

test('one file opens the door, and no file of it calls anybody', () => {
  const speaks = (path) =>
    read
      .get(path)
      .imports.filter(
        ({ types, name }) =>
          !types && /^node:(?:net|tls|dgram|dns|http|https|http2|child_process|fs)/.test(name),
      ) // prettier-ignore
      .map(({ name }) => name)
  const found = inside.flatMap((path) => speaks(path).map((name) => `${path.slice(HOME.length)} ${name}`)) // prettier-ignore
  expect(found).toEqual([
    'api/app.ts node:http',
    'linking.ts node:http',
    'listener.ts node:net',
    'listener.ts node:tls',
    // The mark outside the home: one small file, and no path that anybody sends.
    'mark.ts node:fs',
  ])
  for (const path of inside)
    expect(readFileSync(path, 'utf8'), path).not.toMatch(
      /\bfetch\(|\brequest\(\s*['"`{]|\bconnect\(/,
    )
})

/** What the app may do is what these files do. A new one is a new right: write it here and into docs/threats/app-door.md. */
test('of Score’s own routes and domain, the app API reaches only what is written here', () => {
  const reached = new Set(
    inside
      .flatMap((path) => read.get(path).imports.filter(({ types }) => !types))
      .map(({ name }) => name)
      .filter((name) => name.startsWith(ROOT) && !name.startsWith(HOME))
      .map((name) => name.slice(ROOT.length + 1)),
  )
  expect([...reached].sort()).toEqual([
    // Reports and pausing agents (decision 235). Of these only what the test after the next names.
    'domain/agent-lifecycle.ts',
    'domain/agents.ts',
    'domain/approval-store.ts',
    // Marks what a person passed on from another app.
    'domain/connector-sign-in/strangers.ts',
    // Takes a block that is only for Score out of an agent's reply: one text into another.
    'domain/exchanges/plain-reply.ts',
    // When a goal ended, and which rooms are only its agents' (decision 241). Named in the test on agents below.
    'domain/goals/store.ts',
    // The answer on the end card of a goal, for the chat it was given in (decision 256). The file only reads.
    'domain/goals/work/answer.ts',
    'domain/looking/failures.ts',
    'domain/main-agent/main.ts',
    'domain/needs-elsewhere.ts',
    'domain/ownership.ts',
    'domain/plain-names.ts',
    'domain/questions.ts',
    // The parts of a reply that goes on below a message (decision 277), as one text. Of both files only what the test on them below names.
    'domain/reply-parts.ts',
    'domain/reports-time.ts',
    'domain/rooms.ts',
    'domain/run-spend.ts',
    'domain/run-tokens.ts',
    'domain/said-reply.ts',
    'domain/score-agents/store.ts',
    // Of these only what the next test names.
    'domain/score-tasks/belongs.ts',
    'domain/score-tasks/check-default.ts',
    'domain/score-tasks/read-first.ts',
    'domain/score-tasks/rows.ts',
    // Which rooms stand in a list of chats, for the phone as for Home (decision 260).
    'domain/shown-chats.ts',
    'domain/tasks.ts',
    'domain/team-pause.ts',
    // The agents' screens (decision 237): whether one is in use, and whose work is on it. Both files only read.
    'domain/watch-read.ts',
    'domain/what-waits.ts',
    'domain/work-of-run.ts',
    // Takes the steps that an agent wrote into its answer out of a line of it (decision 260): it reads whether one list was taken, no more.
    'domain/work-status/answer-text.ts',
    // Whether something failed that nobody saw, and that a chat was opened (decision 260).
    'domain/work-status/failures.ts',
    'domain/work-status/lists.ts',
    'domain/work/direct-chat.ts',
    'engines/engine-of.ts',
    'engines/labels.ts',
    'errors.ts',
    'hub/fanout.ts',
    'hub/snapshot.ts',
    'hub/sse.ts',
    // Knowledge (decision 238). Of these only what the last test but one names: they read, or turn one text into another.
    'knowledge/memory/lines.ts',
    'knowledge/memory/places.ts',
    'knowledge/memory/versions.ts',
    'knowledge/note-images.ts',
    'knowledge/note.ts',
    'knowledge/rights.ts',
    'net/address.ts',
    'redact.ts',
    // Refuses a request whose address is no path (decision 280). It gives the app nothing.
    'request-target.ts',
  ])
})

/** The board is written through `context.ts` alone. Its modules hold writers too (`project` in `rows.ts`), so what is taken goes by name. */
test('of the board the app API takes only what reads, by its name', () => {
  const taken = inside.flatMap((path) =>
    read
      .get(path)
      .imports.filter(({ types, name }) => !types && name.startsWith(`${ROOT}/domain/score-tasks/`))
      .flatMap(({ name, names }) => names.map((one) => `${name.split('/').at(-1)} ${one}`)),
  )
  expect([...new Set(taken)].sort()).toEqual([
    'belongs.ts TURNS_OF',
    'check-default.ts checksByDefault',
    'read-first.ts readFirst',
    'rows.ts readTaskRow',
  ])
})

/** Work is stopped through `context.ts` alone; the pictures come from there too. */
test('of the screens the app API takes only what reads, and these files write nothing', () => {
  const homes = ['watch-read.ts', 'work-of-run.ts'].map((name) => `${ROOT}/domain/${name}`)
  const taken = inside.flatMap((path) =>
    read
      .get(path)
      .imports.filter(({ types, name }) => !types && homes.includes(name))
      .flatMap(({ names }) => names),
  )
  expect([...new Set(taken)].sort()).toEqual([
    'isActiveRun',
    'isLive',
    'nextAfter',
    'runOnTop',
    'stopOfRun',
    'workOfRun',
  ])
  for (const path of homes)
    expect(readFileSync(path, 'utf8'), path).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/)
})

/** Agents are paused, resumed and given a model through `context.ts` alone; here is only how they are, and what they cost. */
test('of the agents and their figures the app API takes only what reads, by its name', () => {
  const homes = ['agent-lifecycle.ts', 'agents.ts', 'team-pause.ts', 'score-agents/store.ts', 'run-spend.ts', 'run-tokens.ts', 'reports-time.ts', 'looking/failures.ts', 'goals/store.ts', 'goals/work/answer.ts', 'shown-chats.ts'].map((name) => `${ROOT}/domain/${name}`) // prettier-ignore
  const taken = inside.flatMap(
    (path) =>
    read
      .get(path)
      .imports.filter(({ types, name }) => !types && homes.includes(name))
      .flatMap(({ name, names }) => names.map((one) => `${name.slice(`${ROOT}/domain/`.length)} ${one}`)), // prettier-ignore
  )
  expect([...new Set(taken)].sort()).toEqual([
    'agent-lifecycle.ts agentPausedAt',
    'agents.ts readAgent',
    'goals/store.ts findGoal',
    'goals/work/answer.ts answerOf',
    'looking/failures.ts failures',
    'reports-time.ts startOfDay',
    'reports-time.ts todayKey',
    'run-spend.ts runSpendInWindow',
    'run-tokens.ts runTokensInWindow',
    'score-agents/store.ts getScoreAgent',
    'shown-chats.ts isChatShown',
    'team-pause.ts teamPausedAt',
  ])
})

/** One of the two files also holds how a cut is taken back when a message is hidden: that is no way of the app. */
test('of the parts of a reply the app API takes only what puts them together, by its name', () => {
  const homes = ['reply-parts.ts', 'said-reply.ts'].map((name) => `${ROOT}/domain/${name}`)
  const taken = inside.flatMap((path) =>
    read
      .get(path)
      .imports.filter(({ types, name }) => !types && homes.includes(name))
      .flatMap(({ names }) => names),
  )
  expect([...new Set(taken)].sort()).toEqual(['saidReply', 'wholeReply'])
})

/** Notes are written through `context.ts` alone, whose `NotesForPhones` names each way. Who may read a note is only read. */
test('of Knowledge the app API takes only what reads, by its name, and no way to a right or a folder', () => {
  const home = `${ROOT}/knowledge/`
  const taken = inside.flatMap((path) =>
    read
      .get(path)
      .imports.filter(({ types, name }) => !types && name.startsWith(home))
      .flatMap(({ name, names }) => names.map((one) => `${name.slice(home.length)} ${one}`)),
  )
  expect([...new Set(taken)].sort()).toEqual([
    'memory/lines.ts factOf',
    'memory/lines.ts factsOf',
    'memory/lines.ts hashOfFact',
    'memory/lines.ts withFact',
    'memory/places.ts ABOUT',
    'memory/places.ts MEMORY',
    'memory/places.ts SUMMARIES',
    'memory/places.ts foldPath',
    'memory/places.ts folderOfAgent',
    'memory/places.ts isMemory',
    'memory/places.ts isUnderMemory',
    'memory/places.ts memoryFolders',
    'memory/places.ts readerOf',
    'memory/versions.ts originsOf',
    'note-images.ts allNoteImages',
    'note-images.ts imageBytes',
    'note-images.ts writtenImage',
    'note.ts dateOf',
    'note.ts noteTitle',
    'note.ts parseNote',
    'note.ts parseNotePath',
    'rights.ts readAgentAccess',
    'rights.ts readRights',
  ])
  const seam = readFileSync(`${HOME}api/context.ts`, 'utf8')
  const ways = /type NotesForPhones = Pick<([^>]+)>/.exec(seam)[1]
  expect([...ways.matchAll(/'(\w+)'/g)].map(([, name]) => name).sort()).toEqual(
    ['bringBack', 'deleteNote', 'deletedNotes', 'forgetFact', 'history', 'linkedFrom', 'memoryInGit', 'memoryOf', 'moveNote', 'noteFile', 'readNote', 'restoreNote', 'searchNotes', 'tagNote', 'tree', 'version', 'wasBroughtBack', 'wasMoved', 'wasWritten', 'writeNote'], // prettier-ignore
  )
})

/** Whatever Score's pages offer behind a slash has a line in the hand-written list for phones, also when only a page knows it. */
test('every command of a chat box has its line in the list for phones', () => {
  const pages = readdirSync('apps/web/src', { recursive: true })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => join('apps/web/src', name))
  const all = [...pages, `${ROOT}/domain/parse.ts`].flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(/\busage: ['"`]\/([a-z-]+)/g)].map(([, name]) => name),
  )
  expect(new Set(all).size).toBeGreaterThan(15)
  const missing = all.filter((name) => !Object.hasOwn(PHONE_COMMANDS, name))
  expect(missing).toEqual([])
})
