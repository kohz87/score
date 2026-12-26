import { callTools, finish, say, type FakeStep } from '../runtimes/score/fake-provider.ts'
import { resultsOf } from '../runtimes/score/fake-tools.ts'
import { modelName } from '../runtimes/score/tools/names.ts'
import type { ModelRequest, ToolCall } from '../runtimes/score/types.ts'
import { BLOCK, FINISH } from '../domain/score-tasks/opening.ts'

// The live story of fake mode (RT.R7-8): three tasks that the team works on while a person looks. `story.ts` makes them; here
// is what the made-up model does in each. A task is known by its title and its first words, so nothing of a script shows.

type Call = Omit<ToolCall, 'callId'>
interface Scene {
  title: string
  body: string
  agentId: string
  /** Waits for the one before it. */
  follows?: true
  /** One round of tools after another, each after a wait. */
  rounds: readonly (readonly Call[])[]
  end: string
}

const shell = (command: string): Call => ({ name: modelName('shell'), args: { command } })
const file = (path: string, text: string): Call => ({
  name: modelName('write_file'),
  args: { path, text },
})

export const SCENES: readonly Scene[] = [
  {
    title: 'Add pagination to the activity feed',
    body: 'Keep the newest activity visible.',
    agentId: 'builder',
    rounds: [
      [shell('git status')],
      [{ name: modelName('read_file'), args: { path: 'src/index.ts' } }],
      [file('src/pagination.ts', 'export const pageSize = 25\n')],
      [shell('pnpm test')],
      [
        {
          name: modelName(FINISH),
          args: { outcome: 'done', result: 'Twenty-five events a page, tests pass.' },
        },
      ],
    ],
    end: 'The feed has pages now, and the newest activity stays on top.',
  },
  {
    title: 'Review the pagination',
    body: 'Look at the order across pages.',
    agentId: 'reviewer',
    follows: true,
    rounds: [
      [shell('pnpm test')],
      [
        {
          name: modelName(FINISH),
          args: { outcome: 'done', result: 'The order holds across pages.' },
        },
      ],
    ],
    end: 'Looks right to me.',
  },
  {
    title: 'Publish the pagination notes',
    body: 'One paragraph for the people who use it.',
    agentId: 'designer',
    rounds: [
      [
        {
          name: modelName(BLOCK),
          args: {
            reason: 'The notes are written.',
            question: 'Which channel should the notes go to?',
          },
        },
      ],
    ],
    end: 'The notes are written. I need to know where they go.',
  },
]

const ROUND_MS = 12_000

/** Null: this turn is no part of the story. */
export function storyReply(input: string, request: ModelRequest): FakeStep[] | null {
  const scene = SCENES.find(({ title, body }) => input.includes(`${title}\n\n${body}\n\n`))
  if (!scene || !input.includes('This is task ')) return null
  // One tool each round, so the results count the rounds.
  const calls = scene.rounds[resultsOf(request).length]
  return calls ? [{ wait: ROUND_MS }, callTools(request, calls)] : [say(scene.end), finish()]
}
