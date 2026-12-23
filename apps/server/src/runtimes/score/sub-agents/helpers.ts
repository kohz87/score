import { runTurn } from '../loop.ts'
import type { EngineTools } from '../turn-tools.ts'
import type { RunTurn, TurnTools } from '../types.ts'
import { childGates, type MakeGate } from './child-gate.ts'
import type { ChildStoreDeps } from './child-store.ts'
import { createDelegate, DELEGATE, DELEGATE_SPEC, type ParentTurn } from './delegate.ts'
import type { Ingest } from '../../../hub/ingest.ts'
import { helperJob, helperLimits } from './limits.ts'

// What the engine gets so that its turns can have helpers: a turn that is known while it runs, and the tools with `delegate`.

export interface Helpers {
  /** In place of the loop's own. */
  runTurn: RunTurn
  /** `makeGate` makes the gate of `parts` once more. The right to `delegate` is `delegateRight`, in `ownRight` of both. */
  join(parts: EngineTools, makeGate: MakeGate): EngineTools
}

export function createHelpers(
  deps: Omit<ChildStoreDeps, 'ingest'> & { ingest: Pick<Ingest, 'submit' | 'onCommitted'> },
): Helpers {
  const turns = new Map<string, ParentTurn>()

  /** Keeps what tells the loop that its time stands still: a tool isn't given it. */
  const heard = (tools: TurnTools, turn: ParentTurn): TurnTools => ({
    offer(model) {
      const offered = tools.offer(model)
      return {
        ...offered,
        run(step) {
          turn.waiting = step.waiting
          return offered.run(step)
        },
      }
    },
  })

  return {
    async runTurn(spec, turnDeps) {
      const { tools, provider, place = null } = turnDeps
      if (!tools) return runTurn(spec, turnDeps)
      const turn: ParentTurn = { spec, provider, place, waiting: () => undefined, busy: false }
      turns.set(spec.runId, turn)
      try {
        return await runTurn(spec, { ...turnDeps, tools: heard(tools, turn) })
      } finally {
        turns.delete(spec.runId)
      }
    },
    join(parts, makeGate) {
      const gates = childGates(makeGate, deps)
      return {
        ...parts,
        gate: gates.joined(parts.gate),
        ownRunners: new Map([
          ...(parts.ownRunners ?? []),
          [DELEGATE, createDelegate({ ...deps, turns, parts, gates })],
        ]),
        facts(run) {
          const facts = parts.facts(run)
          // Asked before each model call: without it in the list, the gate doesn't know the name either.
          const { sqlite } = deps.db
          const { agentId, turnId } = run
          const { enabled } = helperLimits(sqlite, { agentId, jobId: helperJob(sqlite, turnId) })
          return enabled ? { ...facts, own: [...facts.own, DELEGATE_SPEC] } : facts
        },
      }
    },
  }
}
