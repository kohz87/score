import { useContext } from 'react'
import { CodexSize } from '../../bold/context/CodexSize.tsx'
import { StreamContext } from '../../data/query-client.ts'
import { Polled, Streamed } from './ContextMeterSource.tsx'
import type { MeterProps } from './context-meter-types.ts'

export { ringLevel } from './ContextMeterRing.tsx'

/**
 * A ring per agent in the composer footer (PLAN 5.36): how full the agent's context window is, with a popover that says
 * what uses it (the engine's own accounting when it can answer) and a Compact button. Inside the app the reading
 * follows the stream (`session.compacted`); without a stream connection (unit tests) it is a plain query.
 */
export function ContextMeter(props: MeterProps) {
  const Source = useContext(StreamContext) ? Streamed : Polled
  if (props.program?.runtime === 'codex') return <CodexSize name={props.name} />
  // What is typed and answered there belongs to one chat of one agent.
  return <Source key={props.program && `${props.agentId}:${props.sessionId}`} {...props} />
}
