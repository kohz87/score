import type { CheckedCall, Place } from '../tools/types.ts'
import { deedsOfAddress } from './addresses.ts'
import { hasAmount, kindsOfArguments } from './arguments.ts'
import { kindsOfClick } from './buttons.ts'
import { kindsOfCommand } from './commands.ts'
import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// Which kinds of action a call is (RT.U5-1, step B). Of several the strictest rule counts. An empty list: no rule is about it.

const own = (kinds: readonly Kind[], names: string): [string, readonly Kind[]][] =>
  names.split(/\s+/).map((name) => [name, kinds])

/** Every one of Score's own tools; one that is missing is `unknown`, and a test finds it. */
const OWN: ReadonlyMap<string, readonly Kind[]> = new Map([
  // Its own turn: what it says, asks, remembers of itself or has its helpers do. A helper's calls are judged like its own.
  ...own(
    [],
    'ask_person delegate load_skill recall tasks.finish tasks.block tasks.answer tasks.ask_start',
  ),
  ...own([], 'score_approve score_send_back score_reply score_extend score_stop_exchange'),
  ...own([], 'orch.note orch.finish orch.receipt orch.check orch.vote orch.requestApproval'),
  ...own([], 'orch.ask orch.cancel'),
  // To nobody but the person, who asked for it.
  ...own([], 'person.tell'),
  ...own(['read'], 'rooms.list tasks.list knowledge.search knowledge.read'),
  ...own(['read'], 'boards.list boards.read apps.list apps.read'),
  ...own(['draft'], 'remember forget knowledge.write knowledge.tag tasks.comment'),
  ...own(['draft'], 'boards.change apps.set_data apps.new_version'),
  ...own(['send'], 'rooms.post'),
  ...own(['give'], 'tasks.give tasks.create score_handoff score_ask score_review'),
  ...own(['give'], 'orch.plan orch.assign'),
])

/** These wait for the person's Start by themselves when the rule is to ask, so no card asks for them as well. */
export const HOLDS_ITSELF: readonly string[] = ['tasks.give', 'tasks.create']

const deletes = (args: Record<string, unknown>): boolean =>
  JSON.stringify(args).includes('"type":"delete"')

/** Opening an address reads, unless the address says a deed. A page that sells something isn't bought by looking at it. */
function kindsOfOpening(address: string): readonly Kind[] {
  const { kinds, asks } = deedsOfAddress(address)
  if (!asks || kinds.length === 0) return ['read']
  return [...new Set(kinds.map((kind) => (kind === 'buy' || kind === 'money' ? 'unknown' : kind)))]
}

function kindsOfBrowser(call: Extract<CheckedCall, { tool: 'browser' }>): readonly Kind[] {
  const { action } = call
  switch (action.do) {
    case 'open':
      return kindsOfOpening(action.url)
    case 'read':
    case 'look':
    case 'back':
    case 'scroll':
      return ['read']
    case 'close':
      return []
    case 'key':
      return ['unknown']
    case 'type':
      return ['unknown']
    case 'click':
      return ['unknown', ...kindsOfClick(action.target)]
  }
}

export interface Sorted {
  kinds: readonly Kind[]
  /** For `code`: which programs of the project, for a yes that covers them. */
  code: readonly string[]
}

function sortCommand(command: string, place: Place, outside: boolean): Sorted {
  if (place.sandbox !== 'docker') {
    const { kinds } = kindsOfCommand(command)
    return { kinds: [...new Set(kinds.map((kind) => (kind === 'code' ? 'unknown' : kind)))], code: [] } // prettier-ignore
  }
  const { kinds, code, fetches } = kindsOfCommand(command, place)
  const sorted = new Set<Kind>(kinds)
  // The work of a project reads and changes its folder and nothing else, until someone else's words may be what it runs and it reaches out.
  if (sorted.has('code')) sorted.add('read').add('draft')
  if (!(place.network && (outside || fetches))) sorted.delete('code')
  // A sandbox without a network reaches nothing but the files of its folder.
  if (!place.network && sorted.delete('unknown')) sorted.add('read').add('draft')
  return { kinds: [...sorted], code: sorted.has('code') ? code : [] }
}

/** Whether a command brings words of others into the chat. */
export const bringsWords = (command: string, place: Place): boolean =>
  !(place.sandbox === 'docker' && !place.network) && kindsOfCommand(command).fetches

/**
 * `saysReadOnly`: what the server of a connector's tool says about it. It can only make the answer stricter. `outside`: words from
 * outside are in the chat.
 */
export function sortCall(
  call: CheckedCall,
  place: Place,
  { saysReadOnly = null, outside }: { saysReadOnly?: boolean | null; outside: boolean },
): Sorted {
  if (call.tool === 'shell') return sortCommand(call.command, place, outside)
  return { kinds: kindsOfTool(call, saysReadOnly), code: [] }
}

const DESKTOP_READS: ReadonlySet<string> = new Set(['look', 'windows', 'close'])

function kindsOfTool(
  call: Exclude<CheckedCall, { tool: 'shell' }>,
  saysReadOnly: boolean | null,
): readonly Kind[] {
  switch (call.tool) {
    case 'web_fetch':
      return kindsOfOpening(call.url)
    case 'read_file':
    case 'search_files':
    case 'web_search':
      return ['read']
    case 'write_file':
    case 'edit_file':
      return ['draft']
    case 'browser':
      return kindsOfBrowser(call)
    // Nothing there reaches further than its box: no network, no sign-in and none of the agent's files.
    case 'desktop':
      return DESKTOP_READS.has(call.action.do) ? ['read'] : ['read', 'draft']
    case 'own': {
      const kinds = OWN.get(call.name) ?? ['unknown']
      return call.name === 'boards.change' && deletes(call.args) ? [...kinds, 'delete'] : kinds
    }
    case 'mcp': {
      const words = wordsOf(call.name)
      const named = kindsOfWords(words, wordsOf(call.serverId))
      const reads = named.includes('read')
      const kinds = new Set<Kind>([...named, ...kindsOfArguments(call.args, { words, reads })])
      if (named.length === 0 || (saysReadOnly === false && reads)) kinds.add('unknown')
      if (kinds.has('send') && hasAmount(call.args)) kinds.add('money')
      return [...kinds]
    }
  }
}
