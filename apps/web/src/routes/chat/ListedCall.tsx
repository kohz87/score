import type { ApprovalList, CallArgument, ListedCall, NamedThing } from '@score/contract'
import { shortDay } from './approval-list-model.ts'

// One call on the card of a connector's tool (RT.R3-31). Its subject, sender and date are words of others: each has a place of
// its own in the page, so that no subject can be worded like the sender that would stand beside it.

export const STATE: Record<ListedCall['state'], string> = {
  ...{ waiting: 'Waits', running: 'Being done', done: 'Done', refused: 'Refused' },
  ...{ failed: 'Not done', unknown: 'Unknown', left_out: 'Left out' },
}

function Thing({ what, who, when }: NamedThing) {
  const day = when === null ? null : shortDay(when)
  return (
    <span className="score-list-thing">
      <span className="score-list-what" data-protected="block" dir="auto">
        {what}
      </span>
      {who !== null && (
        <span className="score-list-who" data-protected="block" dir="auto">
          {who}
        </span>
      )}
      {when !== null && (
        <time
          className="score-list-when"
          data-protected="block"
          data-short={day !== null}
          title={when}
        >
          {day ?? when}
        </time>
      )}
    </span>
  )
}

function Arguments({ args }: { args: readonly CallArgument[] }) {
  return args.map(({ name, value }) => (
    <span key={name} className="score-list-argument" data-protected="block">
      <b dir="ltr">{name}</b> <code dir="ltr">{value}</code>
    </span>
  ))
}

/** What a person recognises the call by, and all that those names don't say. */
export function CallWords({ call: { names, args } }: { call: Pick<ListedCall, 'names' | 'args'> }) {
  return (
    <span className="score-list-words" data-protected="flex">
      {names.map((thing, at) => (
        <Thing key={at} {...thing} />
      ))}
      <Arguments args={args} />
      {names.length + args.length === 0 && <span>Nothing goes with it.</span>}
    </span>
  )
}

/** The same where the whole call stands beside it: that says the arguments already. */
export const NameWords = ({ call }: { call: Pick<ListedCall, 'names' | 'args'> }) =>
  call.names.length === 0 && call.args.length > 0 ? null : (
    <CallWords call={{ ...call, args: [] }} />
  )

export function Call({
  call,
  server,
  alone,
  tick,
}: {
  call: ListedCall
  server: string
  /** It is the only one, so the whole of it stands open. */
  alone: boolean
  /** Null: there is nothing to choose. */
  tick: { on: boolean; set: (on: boolean) => void; disabled: boolean } | null
}) {
  const over = !tick && call.state !== 'waiting'
  return (
    <li data-state={over ? call.state : undefined}>
      {tick ? (
        <label className="score-list-tick">
          <input
            type="checkbox"
            data-protected="any"
            checked={tick.on}
            disabled={tick.disabled}
            onChange={(event) => tick.set(event.target.checked)}
          />
          <CallWords call={call} />
        </label>
      ) : alone ? (
        <NameWords call={call} />
      ) : (
        <CallWords call={call} />
      )}
      {over && (
        <span className="score-list-state">
          {STATE[call.state]}
          {call.note && (
            <>
              {': '}
              {call.state === 'refused' ? `${server} says “${call.note}”` : call.note}
            </>
          )}
        </span>
      )}
      {call.said !== null && (
        <span className="score-list-said" data-protected="block">
          <b>{server} asks:</b> <q dir="auto">{call.said}</q>
        </span>
      )}
      {alone ? (
        <code className="score-list-call" data-protected="block" dir="ltr">
          {call.shown}
        </code>
      ) : (
        <details className="score-list-whole">
          <summary>Show the call</summary>
          <code className="score-list-call" dir="ltr">
            {call.shown}
          </code>
        </details>
      )}
    </li>
  )
}

/** The calls, each with what a person recognises it by. */
export function ListedCalls({
  list,
  ticked,
  onTick,
  disabled,
}: {
  list: ApprovalList
  /** Null: the card asks nothing any more, or has only one. */
  ticked: ReadonlySet<number> | null
  onTick: (n: number, on: boolean) => void
  disabled: boolean
}) {
  return (
    <>
      <ul
        className="score-approval-list"
        data-protected="block"
        aria-label={`The calls of ${list.tool}`}
      >
        {list.calls.map((call) => (
          <Call
            key={call.n}
            call={call}
            server={list.server}
            alone={list.calls.length === 1}
            tick={
              ticked && call.state === 'waiting'
                ? { on: ticked.has(call.n), disabled, set: (on) => onTick(call.n, on) }
                : null
            }
          />
        ))}
      </ul>
    </>
  )
}
