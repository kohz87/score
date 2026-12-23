import type { FakeToolReply } from './fake-tools.ts'
import { resultsOf } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// What the made-up model of fake mode does with a browser: `[fake:browser open https://form.example/; read; type Message=Hello;
// click Send]`, one call after the other until one fails. Also `shared <address>`, `look`, `key Enter`, `scroll 300`, `back`
// and `close`. Like a real model it knows an element only by the number the last reading gave it.

const WORD = /\[fake:([a-z-]+)(?: ([^\]]*))?\]/g
const SHOWN = 400

type Call = { name: string; args: object }

/** The number of the element with this name in the newest reading that has one. */
function refOf({ messages }: ModelRequest, name: string): string {
  const texts = messages
    .flatMap(({ parts }) => parts.filter((part) => part.kind === 'tool_result'))
    .map(({ text }) => text)
  for (const text of texts.reverse())
    for (const line of text.split('\n'))
      if (line.includes(`“${name}”`)) {
        const ref = /^(e\d+) /.exec(line)?.[1]
        if (ref) return ref
      }
  return 'e0'
}

function callOf(step: string, request: ModelRequest): Call {
  const [, verb = '', rest = ''] = /^(\S+)\s*(.*)$/.exec(step) ?? []
  const act = (args: object): Call => ({ name: 'browser_act', args: { do: verb, ...args } })
  switch (verb) {
    case 'open':
      return { name: 'browser_open', args: { url: rest } }
    case 'shared':
      return { name: 'browser_open', args: { url: rest, shared: true } }
    case 'click':
      return act({ ref: refOf(request, rest) })
    case 'type': {
      const [field = '', text = ''] = rest.split('=')
      return act({ ref: refOf(request, field), text })
    }
    case 'key':
      return act({ key: rest })
    case 'scroll':
      return act({ by: Number(rest) })
    case 'back':
      return act({})
    default:
      return { name: `browser_${verb}`, args: {} }
  }
}

/** Null: the last word of the input isn't this one. */
export function browserReply(input: string, request: ModelRequest): FakeToolReply | null {
  const last = [...input.matchAll(WORD)].at(-1)
  if (last?.[1] !== 'browser') return null
  const steps = (last[2] ?? '').split(';').map((step) => step.trim())
  const results = resultsOf(request)
  const before = results.at(-1)
  if (before && !before.ok) return { say: `That did not work: ${before.text.slice(0, SHOWN)}` }
  const step = steps[results.length]
  if (step === undefined) return { say: `Done: ${before?.text.slice(0, SHOWN) ?? 'nothing'}` }
  const call = callOf(step, request)
  if (!request.tools.some((tool) => tool.name === modelName(call.name)))
    return { say: `I have no tool ${call.name} here.` }
  return { call: [{ ...call, name: modelName(call.name) }] }
}
