import type { ProgramKeeper, ProgramNow } from '../connector-programs/keeper-types.ts'
import type { ProgramMaker } from '../connector-programs/maker.ts'
import { NOTHING_SAID } from '../connector-programs/said.ts'
import type { Code } from '../connector-programs/types.ts'

// Connectors that are programs, in fake mode (RT.R3-11): nothing is copied, fetched or started, and every program has the same
// two tools. What a person sees, says yes to and is asked again is the real thing.

const TOOLS = [
  {
    name: 'list_notes',
    description: 'Lists the notes in the folder.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'write_note',
    description: 'Writes a note.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    annotations: { readOnlyHint: false },
  },
]
const madeUp = (from: string, file: string | null): Code => ({
  folder: `code-${Buffer.from(from).toString('hex').slice(0, 16).padEnd(16, '0')}`,
  hash: Buffer.from(from).toString('hex').slice(0, 64).padEnd(64, '0'),
  files: 42,
  bytes: 1_300_000,
  start: { with: 'node', file },
  runtime: null,
})

export const fakeProgramMaker: ProgramMaker = {
  code(_, meaning, source) {
    if (meaning.kind === 'package') return Promise.resolve(null)
    const file = meaning.kind === 'runtime' ? null : meaning.path
    if (source !== null) return Promise.resolve(madeUp(source, file))
    return Promise.resolve({ ...madeUp(file ?? 'runtime', file), folder: null })
  },
  fetch: (_, { name, version }) => Promise.resolve(madeUp(`${name}@${version}`, 'index.js')),
  other: () => Promise.resolve(null),
  tidy: () => Promise.resolve(),
  emptyOwn: () => Promise.resolve(),
  forget: () => Promise.resolve(),
}

/** `list` stores the tools, as the real one does, and answers why it can't be. */
export function createFakeProgramKeeper(list: (id: string) => void): ProgramKeeper {
  const running = new Set<string>()
  const off: ProgramNow = { running: false, problem: null, said: NOTHING_SAID }
  return {
    call: () =>
      Promise.resolve({
        kind: 'result',
        result: { content: [{ type: 'text', text: 'A made-up answer.' }] },
        hidden: [],
      }),
    list(id) {
      return Promise.resolve().then(() => {
        list(id)
        running.add(id)
      })
    },
    state: (id) =>
      running.has(id)
        ? {
            running: true,
            problem: null,
            said: { text: 'Notes server 2.1.0 is ready.\n', values: [] },
          }
        : off,
    tryAgain: () => undefined,
    forgetSaid: () => undefined,
    stop: (id) => Promise.resolve(running.delete(id) || true),
    alone: () => Promise.resolve({ code: 0, said: '' }),
    cleanUp: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}
export const FAKE_PROGRAM_TOOLS: readonly unknown[] = TOOLS
