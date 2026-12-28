import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const HOOK = fileURLToPath(new URL('./slots-hook.mjs', import.meta.url))
/** Commands of one turn that may run in the background at once, those of its own sub-agents too. */
export const MOST_AT_ONCE = 3

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`
/** For the settings of the program: a script of Score that runs before these tools. One that fails refuses the call. */
export const hookBefore = (matcher: string, script: string, ...args: string[]): object => ({
  matcher,
  hooks: [
    {
      ...{ type: 'command', command: [process.execPath, script, ...args].map(quoted).join(' ') },
      ...{ timeout: 20, onFailure: 'block' },
    },
  ],
})

const Started = z.object({
  ...{ type: z.literal('system'), subtype: z.literal('task_started') },
  ...{ task_id: z.string(), tool_use_id: z.string(), is_backgrounded: z.literal(true) },
})
const Ended = z.object({
  ...{ type: z.literal('system'), subtype: z.literal('task_notification') },
  tool_use_id: z.string(),
})
const Open = z.object({
  ...{ type: z.literal('system'), subtype: z.literal('background_tasks_changed') },
  tasks: z.array(z.object({ task_id: z.string() })),
})
const Answered = z.object({
  type: z.literal('user'),
  tool_use_result: z.unknown().optional(),
  message: z.object({
    content: z.array(
      z.object({
        ...{ type: z.literal('tool_result'), tool_use_id: z.string() },
        is_error: z.boolean().optional(),
      }),
    ),
  }),
})
const InBackground = z.object({ backgroundTaskId: z.string() })

/** The places for commands in the background: the hook takes one, and this gives it back once the command is over. */
export class BackgroundPlaces {
  /** The call each open task came from. */
  private readonly calls = new Map<string, string>()
  /** Over, but their places couldn't be given back yet. Meanwhile those count as taken, so rather one too few runs. */
  private readonly owed = new Set<string>()

  constructor(
    private readonly dir: string,
    /** None: the person switched commands in the background off. */
    private readonly most = MOST_AT_ONCE,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }

  hook(): object {
    return hookBefore('Bash', HOOK, this.dir, String(this.most))
  }

  record(value: unknown): void {
    const started = Started.safeParse(value).data
    if (started) this.calls.set(started.task_id, started.tool_use_id)
    const ended = Ended.safeParse(value).data
    if (ended) this.free(ended.tool_use_id)
    const open = Open.safeParse(value).data
    if (open)
      for (const [task, call] of this.calls)
        if (!open.tasks.some((one) => one.task_id === task)) {
          this.calls.delete(task)
          this.free(call)
        }
    const answered = Answered.safeParse(value).data
    // Refused, or it never went into the background. Of a call of its own agents the result isn't told, only the refusal.
    const told = answered?.tool_use_result
    const front = told !== undefined && !InBackground.safeParse(told).success
    for (const { tool_use_id: call, is_error: refused } of answered?.message.content ?? [])
      if (front || refused === true) this.free(call)
  }

  private free(call: string): void {
    this.owed.add(call)
    try {
      for (const name of readdirSync(this.dir)) {
        const path = join(this.dir, name)
        if (this.owed.has(readFileSync(path, 'utf8'))) rmSync(path, { force: true })
      }
      this.owed.clear()
    } catch {
      // The folder is gone or can't be read. Then the hook fails too, and refuses.
    }
  }

  close(): void {
    try {
      chmodSync(this.dir, 0o700)
      rmSync(this.dir, { recursive: true, force: true })
    } catch {
      // Gone already, or it goes with the folder of its agent.
    }
  }
}
