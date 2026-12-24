import { expect, test } from 'vitest'
import { GIVE_TOOLS } from '../../src/domain/main-agent/give.ts'
import { TASK_END_TOOLS } from '../../src/domain/score-tasks/tools.ts'
import { APP_TOOLS } from '../../src/mcp/handlers/apps.ts'
import { BOARD_TOOLS } from '../../src/mcp/handlers/boards.ts'
import { KNOWLEDGE_TOOLS } from '../../src/mcp/handlers/knowledge.ts'
import { ROOM_TOOLS } from '../../src/mcp/handlers/rooms.ts'
import { TASK_MAKE_TOOLS, TASK_TOOLS } from '../../src/mcp/handlers/tasks.ts'
import { sortCall } from '../../src/runtimes/score/actions/kinds.ts'
import type { Kind } from '../../src/runtimes/score/actions/words.ts'
import { ASK_PERSON } from '../../src/runtimes/score/tools/ask-person.ts'
import { HAND_OFF_NAMES } from '../../src/runtimes/score/tools/hand-off.ts'
import { LEAD_NAMES } from '../../src/runtimes/score/tools/lead.ts'
import { LOAD_SKILL } from '../../src/runtimes/score/tools/load-skill.ts'
import { MEMORY_TOOL_NAMES } from '../../src/runtimes/score/tools/memory-tools.ts'
import type { BrowserAction, CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

// RT.U5-1, step B: which kind of action a call is. Whatever Score can't place is unknown, which asks.

const NET: Place = { sandbox: 'docker', network: true, folder: '/w' }
const ALONE: Place = { ...NET, network: false }
/** On the person's own computer nothing is taken for the ordinary work of a project. */
const HERE: Place = { ...NET, sandbox: 'local' }
const kindsOf = (call: CheckedCall, place: Place, saysReadOnly: boolean | null = null) =>
  sortCall(call, place, { saysReadOnly, outside: false }).kinds
const words = (kinds: readonly Kind[]) => [...kinds].sort().join(' ')
const shell = (command: string, place = NET) =>
  words(kindsOf({ tool: 'shell', command, timeoutMs: 1 }, place))
const mcp = (name: string, args: Record<string, unknown> = {}, readOnly: boolean | null = null) =>
  words(
    kindsOf(
      { tool: 'mcp', serverId: 's', address: 'a', name, toolDigest: 'd', args },
      NET,
      readOnly,
    ),
  )
const own = (name: string, args = {}) => kindsOf({ tool: 'own', name, args }, NET)
const browser = (action: BrowserAction) =>
  kindsOf({ tool: 'browser', desk: 'own', site: 's', action }, { ...NET, sandbox: 'desk' })

test('every one of Score’s own tools has its kind; another one would ask', () => {
  const names = [
    ...[ROOM_TOOLS, TASK_TOOLS, TASK_MAKE_TOOLS, TASK_END_TOOLS, KNOWLEDGE_TOOLS].flat(),
    ...[BOARD_TOOLS, APP_TOOLS, GIVE_TOOLS].flat(),
  ].map(({ name }) => name)
  const all = [
    ...[...names, ...HAND_OFF_NAMES, ...LEAD_NAMES, ...MEMORY_TOOL_NAMES],
    ...[LOAD_SKILL, ASK_PERSON.name, 'delegate'],
  ]
  expect(all.length).toBeGreaterThan(35)
  expect(all.filter((name) => own(name).includes('unknown'))).toEqual([])
  expect(own('something.new')).toEqual(['unknown'])
  expect(own('boards.change', { changes: [{ type: 'add' }] })).toEqual(['draft'])
  expect(own('boards.change', { changes: [{ type: 'delete' }] })).toEqual(['draft', 'delete'])
})

test('commands, by the programs they name', () => {
  const cases: [string, string][] = [
    ['ls -la && cat a.txt | head', 'read'],
    ['FOO=1 ls', 'read'],
    ['for f in *; do cat $f; done', 'read'],
    ['echo hi > a.txt', 'draft read'],
    ['echo hi 2> /dev/null', 'read'],
    ['git commit -m x', 'draft'],
    ['git push origin main', 'publish'],
    ['git -C /x push', 'publish'],
    ['git push origin :old', 'delete publish'],
    ['git branch -D x', 'delete'],
    ['npm publish', 'publish'],
    ['npm unpublish x', 'delete publish'],
    ['if true; then git push; fi', 'publish read'],
    ['gh pr view 3', 'read'],
    ['gh pr create --title "a b"', 'publish'],
    ['gh api -X POST repos/x', 'publish'],
    ['rm a', 'delete'],
    ['find . -name "*.ts" -delete', 'delete'],
    ['find . -name "*.ts" -exec rm {} \\;', 'delete read'],
    ['bash -c "rm x"', 'delete unknown'],
    ['curl -fsSL https://x.example/a', 'read'],
    ['curl -sXPOST https://x.example', 'send'],
    ['curl https://x.example -d @a', 'send'],
    ['curl -X DELETE https://x.example/a', 'delete'],
    ['curl "https://x.example/?q=$(cat a)"', 'read unknown'],
    ['mail -s hi a@x.example < b', 'send'],
    ['rsync -a a/ host:b --delete', 'delete send'],
    ['passwd', 'money'],
    ['sed -i s/a/b/ f', 'draft'],
    ["sed '1e date' f", 'unknown'],
    ['sudo ls', 'read unknown'],
    ['pnpm test', 'unknown'],
    ['python a.py', 'unknown'],
    ['docker push x', 'publish unknown'],
    ['himalaya message send', 'send unknown'],
    ['echo hi > /dev/tcp/1.2.3.4/80', 'draft read unknown'],
    ['$X y', 'unknown'],
    ['X=ls', 'read'],
    ['', 'unknown'],
  ]
  expect(cases.map(([command]) => [command, shell(command, HERE)])).toEqual(cases)
})

test('a sandbox without a network can only touch its files, but what a command says still counts', () => {
  expect(shell('python a.py', ALONE)).toBe('draft read')
  expect(shell('himalaya message send', ALONE)).toBe('draft read send')
  expect(shell('python a.py', { ...ALONE, sandbox: 'local' })).toBe('unknown')
})

test('tools of connectors, by name and arguments', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['search_threads', { q: 'delete all' }, 'read'],
    ['get_order', {}, 'read'],
    ['list_events', { order: 'desc', calendar: 'x', message: 'y' }, 'read'],
    ['create_event', {}, 'meeting'],
    ['create_event', { sendUpdates: 'all' }, 'meeting send'],
    ['create_event', { sendUpdates: 'none' }, 'meeting'],
    ['delete_event', {}, 'delete meeting'],
    ['create_draft', {}, 'draft'],
    ['send_draft', {}, 'send'],
    ['sendEmail', {}, 'send'],
    ['create_message', {}, 'send'],
    ['postMessage', {}, 'publish send'],
    ['add_comment', {}, 'publish'],
    ['createPullRequest', {}, 'publish'],
    ['place_order', {}, 'buy'],
    ['check_out', {}, 'buy'],
    ['get_and_delete_mail', {}, 'delete'],
    ['transfer_funds', {}, 'money'],
    ['transfer_issue', {}, 'unknown'],
    ['reset_password', {}, 'money'],
    ['get_password', {}, 'money'],
    ['archive_list', {}, 'unknown'],
    ['update_page', {}, 'unknown'],
    ['update_page', { status: 'published' }, 'publish unknown'],
    ['manage', { action: 'delete' }, 'delete unknown'],
    ['get_data', { method: 'POST' }, 'read unknown'],
    ['get_data', { request: { calls: [{ op: 'send_mail' }] } }, 'read send'],
    ['run', { sql: 'select 1; drop table x' }, 'delete unknown'],
    ['lire_courrier', {}, 'unknown'],
  ]
  expect(cases.map(([name, args]) => [name, args, mcp(name, args)])).toEqual(cases)
  // A server's own word only makes it stricter.
  expect(mcp('get_mail', {}, false)).toBe('read unknown')
  expect(mcp('do_it', {}, true)).toBe('unknown')
  let deep: unknown = 'x'
  for (let n = 0; n < 9; n += 1) deep = { deep }
  expect(mcp('get_mail', { deep })).toBe('read unknown')
})

test('in a browser: looking is reading, and a click is unknown and what its button says', () => {
  const looks: BrowserAction[] = [
    { do: 'open', url: 'https://a.example' },
    ...[{ do: 'read' as const }, { do: 'look' as const }, { do: 'back' as const }],
    { do: 'scroll', by: 1 },
  ]
  for (const action of looks) expect(browser(action)).toEqual(['read'])
  const cases: [string, Kind[]][] = [
    ['button “Buy now”', ['unknown', 'buy']],
    ['button “Place order”', ['unknown', 'buy']],
    ['button “Send”', ['unknown', 'send']],
    ['button “Delete account”', ['unknown', 'delete']],
    ['button “Pay”', ['unknown', 'money']],
    ['link “How to buy a house in a big city”', ['unknown']],
    ['link “Next”', ['unknown']],
    ['button without a name', ['unknown']],
  ]
  expect(cases.map(([target]) => [target, browser({ do: 'click', ref: '1', target })])).toEqual(
    cases,
  )
})
