import { take } from './allowed.ts'
import type { Sandbox } from './sandbox.ts'
import { toolText } from './tool-text.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// `shell`: one command in one new sandbox, Docker or this computer. What it printed comes back without keys and cut.

export const NO_SANDBOX = "The sandbox isn't available, so nothing ran."

export function createShellTool({
  sandbox,
  redactKeys,
}: {
  sandbox: Sandbox
  redactKeys(this: void, text: string): string
}): ToolRunner {
  /** Each stream loses its own torn end: both may have been cut, and half a key has no shape. */
  const printed = (out: Buffer, err: Buffer, cut: boolean): string => {
    const parts = [out, err]
      .filter((bytes) => bytes.length > 0)
      .map((bytes) => toolText(bytes, redactKeys, { cut }))
    return parts.length > 0 ? parts.join('\n') : '(no output)'
  }
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'shell') throw new Error('This runner is for shell only')
      const { requestId, runId, agentId, place } = allowed
      const { command, timeoutMs } = call
      const program = { kind: 'shell' as const, command }
      const end = await sandbox.run({
        ...{ requestId, for: { runId, agentId }, place, program, timeoutMs, signal },
      })
      if (end.kind === 'unavailable') return { state: 'error', text: NO_SANDBOX }
      const text = printed(end.out, end.err, end.cut)
      const said = (state: ToolResult['state'], first: string): ToolResult => ({
        state,
        // Again as one text: two long streams would be twice what a model may get.
        text: toolText(Buffer.from(`${first}${text}`), redactKeys),
      })
      if (end.kind === 'exited')
        return end.code === 0 ? said('ok', '') : said('error', `Exit code ${end.code}.\n`)
      if (end.kind === 'timeout')
        return said('error', `Stopped after ${Math.round(timeoutMs / 1000)} s.\n`)
      if (end.why !== undefined) return said('error', `${end.why}\n`)
      return signal.aborted
        ? said('error', 'Stopped.\n')
        : said('unknown', 'The sandbox ended early; whether the command finished is unknown.\n')
    },
  }
}
