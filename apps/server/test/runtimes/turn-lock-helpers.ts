import { buildChildEnv } from '../../src/runtimes/coding/env.ts'
import type { lockTurn } from '../../src/runtimes/coding/turn-lock.ts'

/**
 * For tests about a turn and not about its lock: the made-up program must read the variables that steer it and write its
 * log. What the real lock does with the same turns is in turn-lock*.test.ts.
 */
export const withoutLock: typeof lockTurn = ({ program, workspace }) =>
  Promise.resolve({
    ok: true,
    wrap: (args) => ({
      ok: true,
      command: {
        file: program.file,
        args: [...program.args, ...args],
        env: buildChildEnv(process.env, { fake: true }),
        cwd: workspace,
        open: [],
      },
    }),
  })
