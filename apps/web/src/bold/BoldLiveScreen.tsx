import type { RefObject } from 'react'
import { botScreenFrameUrl } from '../routes/watch/watch-queries.ts'
import { liveView, type LiveScreen } from './screens/use-live-screen.ts'
import { ControlBar } from './take-over/ControlBar.tsx'
import { ScreenInput } from './take-over/ScreenInput.tsx'
import type { ScreenKind } from './screens/screen-state.ts'
import { takeOverWords, TakeOverConfirm } from './take-over/TakeOverConfirm.tsx'
import './take-over/bold-take-over.css'

// The live desktop's three places on the opened screen (prototype `V.screens`): the chip and the button in the head, the
// picture on the stage, and the card beside it. All read one `LiveScreen`. Watching is read-only; Take over hands this
// page the keyboard and pointer (3.17.0).

const hhmm = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function LiveChip({ live }: { live: LiveScreen | undefined }) {
  if (liveView(live) === 'control')
    return (
      <span className="bold-to-pill" data-protected="inline-flex">
        You have control
      </span>
    )
  return <span className="bold-screen-readonly">Watching · read-only</span>
}

/** Take over, or give it back. Neither is drawn while there is no desktop to take. */
export function LiveButton({
  live,
  onAsk,
  onGiveBack,
}: {
  live: LiveScreen
  onAsk: () => void
  onGiveBack: () => void
}) {
  const view = liveView(live)
  if (view === 'control')
    return (
      <button
        type="button"
        className="bold-to-handback"
        data-protected="inline-flex"
        onClick={onGiveBack}
      >
        Give back control
      </button>
    )
  if (view !== 'picture' || live.confirming) return null
  return (
    <button type="button" className="btn ghost bold-to-open" onClick={onAsk}>
      Take over
    </button>
  )
}

/** The picture itself, or that a person is at it. Only while `liveView` says one of these three. */
export function LivePicture({
  live,
  agentId,
  agentName,
  kind = 'desktop',
  own = false,
  boxRef,
  releaseRef,
}: {
  live: LiveScreen
  agentId: string
  agentName: string
  kind?: ScreenKind
  /** A screen of Score's own: a person at it came through Score, not through Hermes. */
  own?: boolean
  boxRef: RefObject<HTMLDivElement | null>
  releaseRef: RefObject<(() => void) | null>
}) {
  const { status } = live
  const view = liveView(live)
  if (view === 'person')
    return (
      <div className="bold-screen-human" data-protected="block">
        <h3>{own ? 'Another browser has control' : 'Someone else took over in the Hermes app'}</h3>
        <p>
          Score hides the screen while they work: they may be typing a password. It shows again when
          they hand back.
        </p>
      </div>
    )
  const width = status?.width ?? 1280
  const height = status?.height ?? 800
  const src = botScreenFrameUrl(agentId, status?.frameSeq)
  if (view === 'control')
    return (
      <ScreenInput
        boxRef={boxRef}
        src={src}
        alt={`${agentName}’s screen, live`}
        label={`${agentName}’s ${kind}: you have control`}
        width={width}
        height={height}
        push={live.session.push}
        releaseRef={releaseRef}
      />
    )
  return (
    <img
      className="bold-live-screen-img"
      src={src}
      alt={`${agentName}’s screen, live`}
      width={status?.width}
      height={status?.height}
      style={{ aspectRatio: `${width} / ${height}` }}
      draggable={false}
    />
  )
}

/** Beside the picture: the question before taking over, the keys while in control, and how control ended. */
export function LiveSide({
  live,
  agentId,
  agentName,
  kind = 'desktop',
  own = false,
  screenName,
  boxRef,
}: {
  live: LiveScreen
  agentId: string
  agentName: string
  kind?: ScreenKind
  /** A screen of Score's own, whose agent has no terminal on it. */
  own?: boolean
  /** Where typed text goes, when it isn't one agent's own desktop but every agent's. */
  screenName?: string | undefined
  boxRef: RefObject<HTMLDivElement | null>
}) {
  const { ended } = live
  if (liveView(live) === 'control')
    return (
      <ControlBar
        agentName={agentName}
        screenName={screenName}
        kind={kind}
        boxRef={boxRef}
        lastInputAt={live.session.lastInputAt}
        push={live.session.push}
      />
    )
  if (live.confirming)
    return (
      <TakeOverConfirm
        agentId={agentId}
        agentName={agentName}
        words={takeOverWords(agentName, kind, own)}
        onCancel={() => live.ask(false)}
        onTaken={live.taken}
      />
    )
  if (ended)
    return (
      <p
        className="bold-to-status"
        role="status"
        data-protected="block"
        data-tone={ended.how === 'lost' ? 'warn' : undefined}
      >
        {ended.how === 'lost'
          ? `Control went back to ${screenName ? 'the agents' : agentName} at ${hhmm(ended.at)}.`
          : `You handed control back at ${hhmm(ended.at)}. ${screenName ? 'Agents can use it again.' : `${agentName} carries on.`}`}
      </p>
    )
  return null
}
