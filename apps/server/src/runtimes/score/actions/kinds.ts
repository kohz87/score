import type { CheckedCall, Place } from '../tools/types.ts'
import { kindsOfArguments } from './arguments.ts'
import { kindsOfCommand } from './commands.ts'
import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// Which kinds of action a call is (RT.U5-1, step B). Of several the strictest rule counts. An empty list: no rule is about it.

const own = (kinds: readonly Kind[], names: string): [string, readonly Kind[]][] =>
  names.split(/\s+/).map((name) => [name, kinds])

/** Every one of Score's own tools; one that is missing is `unknown`, and a test finds it. */
const OWN: ReadonlyMap<string, readonly Kind[]> = new Map([
  // Its own turn: what it says, asks, remembers of itself or has its helpers do. A helper's calls are judged like its own.
  ...own([], 'ask_person delegate load_skill recall tasks.finish tasks.block'),
  ...own([], 'score_approve score_send_back score_reply score_extend score_stop_exchange'),
  ...own([], 'orch.note orch.finish orch.receipt orch.check orch.vote orch.requestApproval'),
  ...own([], 'orch.ask orch.cancel'),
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

function kindsOfBrowser(call: Extract<CheckedCall, { tool: 'browser' }>): readonly Kind[] {
  const { action } = call
  switch (action.do) {
    case 'open':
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
    case 'click': {
      // The page's own word for it. A button says it in a few words; a longer text is something to read.
      const words = wordsOf(/“(.*)”/s.exec(action.target)?.[1] ?? '')
      const said = action.do === 'click' && words.length <= 5 ? kindsOfWords(words) : []
      return ['unknown', ...said.filter((kind) => kind !== 'read' && kind !== 'draft')]
    }
  }
}

/** `saysReadOnly`: what the server of a connector's tool says about it. It can only make the answer stricter. */
export function kindsOf(
  call: CheckedCall,
  place: Place,
  saysReadOnly: boolean | null = null,
): readonly Kind[] {
  switch (call.tool) {
    case 'read_file':
    case 'search_files':
    case 'web_fetch':
    case 'web_search':
      return ['read']
    case 'write_file':
    case 'edit_file':
      return ['draft']
    case 'browser':
      return kindsOfBrowser(call)
    case 'own': {
      const kinds = OWN.get(call.name) ?? ['unknown']
      return call.name === 'boards.change' && deletes(call.args) ? [...kinds, 'delete'] : kinds
    }
    case 'shell': {
      const kinds = kindsOfCommand(call.command)
      // A sandbox without a network reaches nothing but the files of its folder.
      return place.sandbox === 'docker' && !place.network && kinds.includes('unknown')
        ? [...new Set([...kinds.filter((kind) => kind !== 'unknown'), 'read', 'draft'] as const)]
        : kinds
    }
    case 'mcp': {
      const named = kindsOfWords(wordsOf(call.name))
      const kinds = new Set<Kind>([...named, ...kindsOfArguments(call.args)])
      if (named.length === 0 || (saysReadOnly === false && named.includes('read')))
        kinds.add('unknown')
      return [...kinds]
    }
  }
}
