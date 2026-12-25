import { NOBODY_HERE } from '../domain/looking/prompt.ts'
import { TOLD_HEAD } from '../domain/main-agent/tell.ts'
import type { FakeStep } from '../runtimes/score/fake-provider.ts'
import { callTools, finish, say } from '../runtimes/score/fake-provider.ts'
import { leadReply, resultsOf, type FakeToolReply } from '../runtimes/score/fake-tools.ts'
import { modelName } from '../runtimes/score/tools/names.ts'
import type { ModelRequest } from '../runtimes/score/types.ts'
import { storyReply } from './story-replies.ts'

// What the example team says (RT.R7-8). Its turns go through the real engine; this is only the model. A few phrases in a
// message show a state of a chat: "markdown demo", "long reply", "go quiet", "ask me", "ask me to pick" and "ask for
// approval". Every `[fake:…]` word of `runtimes/score/` works too, and what is asked otherwise gets some work and an answer.

/** An answer of the samples, asked before the rest. Null: it isn't theirs. */
export type Rule = (input: string, request: ModelRequest) => readonly FakeStep[] | null

const PIECE_MS = 150
/** In pieces, so that a person sees it being written, and can press Stop. */
export const write = (text: string): FakeStep[] => [
  ...(text.match(/.{1,24}/gs) ?? []).flatMap((piece) => [say(piece), { wait: PIECE_MS }]),
  finish(),
]

const think = (text: string): FakeStep => ({ event: { kind: 'thinking', text } })
const THOUGHT = 'Check the tests first, then edit the feed.'

type Offered = (name: string) => boolean

const after = (text: string, end: string) => text.slice(text.indexOf(end) + end.length)
/** What the person wrote, without the words of Score around it: what was asked earlier isn't asked again. */
export function messageIn(input: string): string {
  let text = input.startsWith('[Score]') ? after(input, '\n\n') : input
  if (text.startsWith('In this job since your last turn:\n')) text = after(text, '\n\n')
  return text.split('\n\nRoom context:')[0]!
}

const DONE = 'I have reviewed the room context. The work is ready for the next step.'
const FILES = ['src/activity-feed.ts', 'src/feed-card.css'] as const
const COMMANDS = ['pnpm test', 'pnpm lint', 'git status'] as const

/** A look at the project, a change of two files, and the answer. */
function work(request: ModelRequest, offered: Offered, answer: string): FakeStep[] {
  const done = resultsOf(request).length
  const reads = FILES.map((path) => ({ name: modelName('read_file'), args: { path } }))
  const commands = COMMANDS.map((command) => ({ name: modelName('shell'), args: { command } }))
  if (!offered('shell') || !offered('write_file')) return write(answer)
  if (done === 0) return [think(THOUGHT), callTools(request, [...commands, ...reads])]
  if (done > commands.length + reads.length) return write(answer)
  const lines = ['const demo = true', `const edited = ${request.messages.length}`]
  return [
    callTools(
      request,
      FILES.map((path) => ({
        name: modelName('write_file'),
        args: {
          path,
          text: path.endsWith('.css')
            ? `.feed-card {\n  order: ${request.messages.length};\n}\n`
            : `${lines.join('\n')}\n`,
        },
      })),
    ),
  ]
}

/** Asks the person, and says what came back. */
function question(message: string, request: ModelRequest): FakeStep[] {
  const last = resultsOf(request).at(-1)
  if (last) return write(last.ok ? `Thanks, going with ${answerOf(last.text)}.` : last.text)
  const args = /ask me to pick/i.test(message)
    ? { question: 'Which branch should I use?', options: ['main', 'develop'] }
    : { question: 'What should the release be called?' }
  return [callTools(request, [{ name: modelName('ask_person'), args }])]
}
/** The tool gives the answer as data, with its author. */
function answerOf(text: string): string {
  try {
    return String((JSON.parse(text) as { content?: unknown }).content ?? text)
  } catch {
    return text
  }
}

function lead(input: string, request: ModelRequest, offered: Offered): FakeToolReply {
  const goal = /<<<GOAL\n([\s\S]*?)\nGOAL>>>/.exec(input)?.[1] ?? ''
  const results = resultsOf(request)
  if (/\[fake:ask\]/.test(goal) && !/ANSWER q1/.test(input))
    return results.length > 0
      ? { say: 'I asked a question and will continue when it is answered.' }
      : {
          call: [
            { name: modelName('orch.ask'), args: { question: 'Which audience is this for?' } },
          ],
        }
  return leadReply(input, results, offered, `Draft: ${goal.split('\n')[0]!}`)
}

/** How a step of a job or of a workflow ends, by a word in its text. */
function step(input: string): FakeStep[] | null {
  if (/\[fake:hold\]/.test(input)) return [{ hang: true }]
  if (/\[fake:fail\]/.test(input)) return [{ fail: 'bad_request' }]
  const verdict = /\[fake:verdict:(passed|changes_requested)\]/.exec(input)?.[1]
  return verdict === undefined
    ? null
    : write(
        `Reviewed.\n\`\`\`score-verdict\n${JSON.stringify({ verdict, reason: 'scripted' })}\n\`\`\``,
      )
}

const toSteps = (reply: FakeToolReply, request: ModelRequest): FakeStep[] =>
  'say' in reply ? write(reply.say) : [callTools(request, reply.call)]

/** Null: it is for the `[fake:…]` words of the made-up provider. */
export function teamReply(
  request: ModelRequest,
  input: string,
  rules: readonly Rule[],
): readonly FakeStep[] | null {
  const offered: Offered = (name) => request.tools.some((tool) => tool.name === modelName(name))
  // What came of work the main agent gave out, and its turns that nobody watches (RT.U5-1).
  if (input.includes(TOLD_HEAD) || request.system.includes(NOBODY_HERE)) return null
  for (const rule of rules) {
    const reply = rule(input, request)
    if (reply) return reply
  }
  if (input.startsWith('Summarise the earlier messages of this room')) {
    const earlier = input.split('\n').filter((row) => /^(you|[a-z][\w-]*): /.test(row)).length
    return write(
      `Summary of ${earlier} earlier messages: the team agreed on the plan, split the work and left the release date open.`,
    )
  }
  if (offered('orch.assign') && !/\[fake:lead/.test(input))
    return toSteps(lead(input, request, offered), request)
  const known = step(input) ?? storyReply(input, request)
  if (known) return known
  // A summary for the agent itself has no tools, and quotes what was said.
  const message = messageIn(input)
  if (/\[fake:/.test(message) || request.tools.length === 0) return null
  if (/go quiet/i.test(message)) return [{ hang: true }]
  if (/markdown demo/i.test(message)) {
    if (offered('shell') && resultsOf(request).length === 0)
      return [
        think(THOUGHT),
        callTools(request, [{ name: modelName('shell'), args: { command: COMMANDS[0] } }]),
      ]
    return write(
      '## Plan\n\nHere is **the change**:\n\n```ts\nconst pageSize = 25\n```\n\n- first\n- second\n',
    )
  }
  if (/long reply/i.test(message)) return write('Working through the details. '.repeat(40))
  if (/ask me/i.test(message) && offered('ask_person')) return question(message, request)
  if (/ask for approval/i.test(message) && offered('shell')) {
    if (resultsOf(request).length === 0)
      return [callTools(request, [{ name: modelName('shell'), args: { command: 'rm -rf build' } }])]
    return write(DONE)
  }
  return work(request, offered, `${DONE}${received(input)}`)
}

/** Which files came with the message, so that a person sees that the agent got them. */
function received(input: string): string {
  const names = [...input.matchAll(/^(?:Attached|Workspace file[^:\n]*|Attached file): (.+)$/gm)]
    .map((match) => match[1]!.split(' (')[0]!)
    .join(', ')
  return names ? ` I received: ${names}.` : ''
}
