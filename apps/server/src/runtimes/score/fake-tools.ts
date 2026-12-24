import { modelName } from './tools/names.ts'
import type { ModelRequest, ToolCall } from './types.ts'

// What the made-up model of fake mode does with tools: `[fake:tool]` runs a command, `[fake:dangerous]` one that the person
// is asked about, `[fake:lead]` leads two steps to their end (`[fake:lead-asks]`: the first of them has to ask the person),
// `[fake:handoff] a b` hands the work from one of the two to the other, for ever, `[fake:handoff 3] a b` three times. `[fake:ask a b c]` asks
// them all in one turn, and each takes a while. `[fake:remember …]` keeps a note and
// `[fake:recall]` says its notes, `[fake:skill name]` loads a skill, `[fake:delegate 3]` has three helpers run a command
// (`[fake:delegate-asks 3]`: the first of them has to ask the person; `[fake:delegate-save 3]`: each saves a page).
// `[fake:save coffee.html]` saves made-up files with a command, `[fake:write notes.md page.md]` reads, writes and then edits
// each with the file tools (`[fake:write-key …]`: writes something shaped like a key). Like a real model it knows only what is in the request.
// `[fake:search words]` searches the web for them (`nothing` finds nothing, `busy` fails).

const WORDS = [
  ...(['tool', 'save', 'write', 'write-key'] as const),
  ...(['search'] as const),
  ...(['dangerous', 'lead', 'lead-asks', 'handoff', 'ask'] as const),
  ...(['remember', 'recall', 'skill', 'delegate', 'delegate-asks', 'delegate-save'] as const),
] as const
export type FakeToolWord = (typeof WORDS)[number]

/** The last `[fake:…]` word counts, whichever kind it is; for a lead its own, since its input quotes the steps too. */
export function toolWord(input: string, { tools }: ModelRequest): FakeToolWord | null {
  const words = [...input.matchAll(/\[fake:([a-z-]+)(?: [^\]]*)?\]/g)].map((match) => match[1])
  const leads = tools.some((tool) => tool.name === modelName('orch.assign'))
  const word = leads ? words.find((each) => each?.startsWith('lead')) : words.at(-1)
  return WORDS.find((each) => each === word) ?? null
}
export type FakeToolReply = { say: string } | { call: Omit<ToolCall, 'callId'>[] }

const COMMAND = { tool: 'ls', dangerous: 'rm -rf build' } as const
const SHOWN = 300
/** The end of a talk that was given a number. */
export const LAST_HANDOFF = 'That was the last of it.'

/** The results that came after the person's message, oldest first. */
export function resultsOf({ messages }: ModelRequest): { ok: boolean; text: string }[] {
  const asked = messages.findLastIndex(
    // A picture of a tool comes as a message of the user, too.
    ({ role, parts }) => role === 'user' && parts.some((part) => part.kind === 'text'),
  )
  return messages
    .slice(asked + 1)
    .flatMap((message) => message.parts.filter((part) => part.kind === 'tool_result'))
}

export function toolReply(word: FakeToolWord, input: string, request: ModelRequest): FakeToolReply {
  const offered = (name: string) => request.tools.some((tool) => tool.name === modelName(name))
  if (word === 'lead' || word === 'lead-asks')
    return leadReply(
      ...([input, resultsOf(request), offered] as const),
      `Draft the work.${word === 'lead-asks' ? ' [fake:dangerous]' : ''}`,
    )
  if (word === 'handoff') return handOffReply(input, resultsOf(request), offered)
  if (word === 'ask') return askReply(input, resultsOf(request), offered('score_ask'))
  const last = resultsOf(request).at(-1)
  if (word === 'write' || word === 'write-key')
    return writeReply(input, resultsOf(request).length, word === 'write-key', offered)
  if (word === 'save') return saveReply(input, last, offered('shell'))
  if (word !== 'tool' && word !== 'dangerous') return ownReply(word, input, request, last, offered)
  if (last)
    return { say: `The command ${last.ok ? 'ran' : 'did not run'}: ${last.text.slice(0, SHOWN)}` }
  if (!offered('shell')) return { say: 'I have no tool for commands here.' }
  return { call: [{ name: modelName('shell'), args: { command: COMMAND[word] } }] }
}

/** Says where the file is, as models do: by the folder's name in the sandbox. */
function saveReply(
  input: string,
  last: { ok: boolean } | undefined,
  offered: boolean,
): FakeToolReply {
  const names = [...input.matchAll(/\[fake:save ([^\]]*)\]/g)].at(-1)?.[1] ?? 'page.html'
  if (last)
    return {
      say: last.ok
        ? `I saved the page as \`/workspace/${names.split(' ')[0]!}\`. There is no \`not-there.html\`.`
        : 'I could not save it.',
    }
  if (!offered) return { say: 'I have no tool for commands here.' }
  return { call: [{ name: modelName('shell'), args: { command: `save ${names}` } }] }
}

/** Shaped like a key and made up. */
const MADE_UP_KEY = `ghp_${'x7Q'.repeat(12)}`

/** Three rounds, as a real model does it: it reads the files, writes each whole, and then changes a line of each. */
function writeReply(
  input: string,
  done: number,
  hasKey: boolean,
  offered: (name: string) => boolean,
): FakeToolReply {
  const paths =
    [...input.matchAll(/\[fake:write(?:-key)? ([^\]]*)\]/g)].at(-1)?.[1]?.split(' ') ?? []
  if (paths.length === 0 || !offered('write_file')) return { say: 'I can write no file here.' }
  const text = `# Draft\n\n${hasKey ? `token: ${MADE_UP_KEY}` : 'Written by an agent.'}\n`
  const rounds = [
    paths.map((path) => ({ name: modelName('read_file'), args: { path } })),
    paths.map((path) => ({ name: modelName('write_file'), args: { path, text } })),
    paths.map((path) => ({
      name: modelName('edit_file'),
      args: { path, old: '# Draft', new: '# Final' },
    })),
  ]
  const call = rounds[done / paths.length]
  return call ? { call } : { say: `I wrote ${paths.join(' and ')}.` }
}

type OwnWord =
  'search' | 'remember' | 'recall' | 'skill' | 'delegate' | 'delegate-asks' | 'delegate-save'

/** What it does with its notes, its skills and its helpers. */
function ownReply(
  word: OwnWord,
  input: string,
  { system }: ModelRequest,
  last: { ok: boolean; text: string } | undefined,
  offered: (name: string) => boolean,
): FakeToolReply {
  if (word === 'recall')
    return { say: /\n# Memory\n\n([^]*?)(?=\n# |$)/.exec(system)?.[1] ?? 'I have no notes.' }
  if (last) return { say: `${last.ok ? 'Done' : 'That did not work'}: ${last.text}` }
  const given = [...input.matchAll(/\[fake:[a-z-]+ ([^\]]*)\]/g)].at(-1)?.[1] ?? ''
  const tasks = Array.from({ length: Number(given) || 1 }, (_, i) => ({
    goal: `Part ${i + 1} [fake:${word === 'delegate-save' ? `save part-${i + 1}.html` : word === 'delegate-asks' && i === 0 ? 'dangerous' : 'tool'}]`,
  }))
  const calls = {
    search: { name: 'web_search', args: { query: given, need: 'What it is and since when' } },
    remember: { name: 'remember', args: { text: given, about: 'work' } },
    skill: { name: 'load_skill', args: { name: given } },
    delegate: { name: 'delegate', args: { tasks } },
  }
  const call = calls[word === 'delegate-asks' || word === 'delegate-save' ? 'delegate' : word]
  if (!offered(call.name)) return { say: `I have no tool ${call.name} here.` }
  return { call: [{ ...call, name: modelName(call.name) }] }
}

function handOffReply(
  input: string,
  results: { ok: boolean }[],
  offered: (name: string) => boolean,
): FakeToolReply {
  if (results.length > 0)
    return { say: results.at(-1)!.ok ? 'Your turn again.' : 'I could not hand it over.' }
  const me = /^\[Score\] You are (\S+), working on/m.exec(input)?.[1]
  const [, times, one, two] =
    [...input.matchAll(/\[fake:handoff(?: (\d+))?\] (\S+) (\S+)/g)].at(-1) ?? []
  if (times === '0') return { say: LAST_HANDOFF }
  const words = `[fake:handoff${times ? ` ${Number(times) - 1}` : ''}] ${one} ${two}`
  const to = me === one ? two : one
  if (!to || !offered('score_handoff')) return { say: 'I can hand nothing over here.' }
  return { call: [{ name: modelName('score_handoff'), args: { to, note: `Go on. ${words}` } }] }
}

/** Asks everybody named at once. */
function askReply(input: string, results: { ok: boolean }[], offered: boolean): FakeToolReply {
  if (results.length > 0)
    return { say: results.every((one) => one.ok) ? 'I asked them all.' : 'I could not ask.' }
  const names = [...input.matchAll(/\[fake:ask ([^\]]*)\]/g)].at(-1)?.[1]?.split(' ') ?? []
  if (!names.length || !offered) return { say: 'I can ask nobody here.' }
  const question = 'What do you find? [fake:slow]'
  return { call: names.map((to) => ({ name: modelName('score_ask'), args: { to, question } })) }
}

const STEP_LINE = /^- (s\d+) \[([a-z_]+)/gm
const OPEN = ['pending_gate', 'queued', 'admitted', 'unknown']
const NOT_DONE = ['failed', 'blocked', 'rejected', 'cancelled', 'not_started']

/** One turn of a lead: hands out two steps when there are none, and ends the job when every step has ended. */
export function leadReply(
  input: string,
  results: { ok: boolean; text: string }[],
  offered: (name: string) => boolean,
  draft: string,
): FakeToolReply {
  const call = (name: string, args: object) => ({ name: modelName(name), args })
  if (!offered('orch.assign')) return { say: 'I am not leading a job in this turn.' }
  if (results.some((result) => !result.ok)) return { say: 'One of my calls was refused.' }
  const steps = [...input.matchAll(STEP_LINE)].map((line) => line[2]!)
  if (steps.length === 0) {
    const [first, second = first] = /^Allowed agents: (.*)\.$/m.exec(input)?.[1]?.split(', ') ?? []
    if (!first) return { say: 'No agent to hand work to.' }
    if (results.length === 0)
      return {
        call: [
          call('orch.plan', { entries: ['Draft the work', 'Review it'] }),
          call('orch.assign', { agent: first, instruction: draft }),
        ],
      }
    if (results.length === 2) {
      const after = /"stepId":\s*"([^"]+)"/.exec(results[1]!.text)?.[1]
      const review = { agent: second, instruction: 'Review the draft and list problems.' }
      return { call: [call('orch.assign', { ...review, ...(after ? { after: [after] } : {}) })] }
    }
    return { say: 'I planned two steps and handed them out.' }
  }
  if (steps.some((status) => OPEN.includes(status)))
    return { say: 'Waiting for the steps in progress.' }
  const bad = steps.filter((status) => NOT_DONE.includes(status)).length
  const end = bad ? `Finished with ${bad} step(s) not done.` : 'All steps are done.'
  if (results.length > 0) return { say: end }
  return { call: [call('orch.finish', { outcome: bad ? 'partial' : 'success', summary: end })] }
}
