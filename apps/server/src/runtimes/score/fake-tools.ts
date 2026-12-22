import { modelName } from './tools/names.ts'
import type { ModelRequest, ToolCall } from './types.ts'

// What the made-up model of fake mode does with tools: `[fake:tool]` runs a command, `[fake:dangerous]` one that the person
// is asked about, `[fake:lead]` leads two steps to their end (`[fake:lead-asks]`: the first of them has to ask the person),
// `[fake:handoff] a b` hands the work from one of the two to the other, for ever. Like a real model it knows only what is
// in the request.

const WORDS = ['tool', 'dangerous', 'lead', 'lead-asks', 'handoff'] as const
export type FakeToolWord = (typeof WORDS)[number]

/** The last `[fake:…]` word counts, whichever kind it is; for a lead its own, since its input quotes the steps too. */
export function toolWord(input: string, { tools }: ModelRequest): FakeToolWord | null {
  const words = [...input.matchAll(/\[fake:([a-z-]+)\]/g)].map((match) => match[1])
  const leads = tools.some((tool) => tool.name === modelName('orch.assign'))
  const word = leads ? words.find((each) => each?.startsWith('lead')) : words.at(-1)
  return WORDS.find((each) => each === word) ?? null
}
export type FakeToolReply = { say: string } | { call: Omit<ToolCall, 'callId'>[] }

const COMMAND = { tool: 'ls', dangerous: 'rm -rf build' } as const
const SHOWN = 300

/** The results that came after the person's message, oldest first. */
export function resultsOf({ messages }: ModelRequest): { ok: boolean; text: string }[] {
  const asked = messages.findLastIndex((message) => message.role === 'user')
  return messages
    .slice(asked + 1)
    .flatMap((message) => message.parts.filter((part) => part.kind === 'tool_result'))
}

export function toolReply(word: FakeToolWord, input: string, request: ModelRequest): FakeToolReply {
  const offered = (name: string) => request.tools.some((tool) => tool.name === modelName(name))
  if (word === 'lead' || word === 'lead-asks')
    return leadReply(input, resultsOf(request), offered, word === 'lead-asks')
  if (word === 'handoff') return handOffReply(input, resultsOf(request), offered)
  const last = resultsOf(request).at(-1)
  if (last)
    return { say: `The command ${last.ok ? 'ran' : 'did not run'}: ${last.text.slice(0, SHOWN)}` }
  if (!offered('shell')) return { say: 'I have no tool for commands here.' }
  return { call: [{ name: modelName('shell'), args: { command: COMMAND[word] } }] }
}

function handOffReply(
  input: string,
  results: { ok: boolean }[],
  offered: (name: string) => boolean,
): FakeToolReply {
  if (results.length > 0)
    return { say: results.at(-1)!.ok ? 'Your turn again.' : 'I could not hand it over.' }
  const me = /^\[Score\] You are (\S+), working on/m.exec(input)?.[1]
  const [words, one, two] = [...input.matchAll(/\[fake:handoff\] (\S+) (\S+)/g)].at(-1) ?? []
  const to = me === one ? two : one
  if (!to || !offered('score_handoff')) return { say: 'I can hand nothing over here.' }
  return { call: [{ name: modelName('score_handoff'), args: { to, note: `Go on. ${words}` } }] }
}

const STEP_LINE = /^- (s\d+) \[([a-z_]+)/gm
const OPEN = ['pending_gate', 'queued', 'admitted', 'unknown']
const NOT_DONE = ['failed', 'blocked', 'rejected', 'cancelled', 'not_started']

/** One turn of a lead: hands out two steps when there are none, and ends the job when every step has ended. */
function leadReply(
  input: string,
  results: { ok: boolean; text: string }[],
  offered: (name: string) => boolean,
  asks: boolean,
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
          call('orch.assign', {
            agent: first,
            instruction: `Draft the work.${asks ? ' [fake:dangerous]' : ''}`,
          }),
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
