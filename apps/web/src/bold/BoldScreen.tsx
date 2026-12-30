import type {
  AgentSummary,
  Approval,
  Job,
  Message,
  WatchFrame,
  WatchMarker,
  WatchOverviewItem,
} from '@score/contract'
import { useEffect, useMemo, useRef, useState } from 'react'
import { copyText } from '../data/clipboard.ts'
import {
  activityItems,
  backFrom,
  resumeCommand,
  stageAt,
  surfaceLabels,
  type ActivityItem,
  type Surface,
} from '../routes/watch/watch-model.ts'
import { LiveButton, LiveChip, LivePicture, LiveSide } from './BoldLiveScreen.tsx'
import { BoldScreenAsk } from './BoldScreenApproval.tsx'
import { BoldScreenHeader, type ScreenAction } from './BoldScreenHeader.tsx'
import { BoldScreenReplay } from './BoldScreenReplay.tsx'
import { BoldScreenSteps } from './BoldScreenSteps.tsx'
import { isCodingProgram } from './agent-page/engine-sections.ts'
import { agentDisplayName } from './bold-agents.ts'
import { Desk, DeskLine, RecordedDesk, windowName } from './screens/Desk.tsx'
import { deskAt } from './screens/desk-lines.ts'
import { ScreenAddress } from './screens/ScreenAddress.tsx'
import { ScreenNote } from './screens/ScreenNote.tsx'
import {
  isOwnScreen,
  offWord,
  pictureNote,
  screenKind,
  screenWords,
} from './screens/screen-state.ts'
import { useTryAgain } from './screens/use-try-again.ts'
import { liveNote, liveView, type LiveScreen } from './screens/use-live-screen.ts'
import './bold-screen.css'

const PLAY_MS = 1000

/** The step's place among the slider's moments; -1 when Score kept none for it. */
const indexOfItem = (markers: WatchMarker[], item: ActivityItem) =>
  markers.findIndex((candidate) =>
    item.kind === 'asked'
      ? candidate.kind === 'asked' && candidate.at === item.at
      : candidate.seq === item.seq && candidate.kind !== 'asked',
  )

/**
 * The steps, newest first, in the slider's own order. Two steps of one millisecond, or a clock set back, order the two
 * lists apart by time, and the numbers would jump. A step without a moment stands after the last one before its time.
 */
export function bySlider(markers: WatchMarker[], items: ActivityItem[]): ActivityItem[] {
  const placed = items.map((item) => {
    const index = indexOfItem(markers, item)
    if (index >= 0) return { item, place: index }
    return { item, place: markers.findLastIndex((marker) => marker.at <= item.at) + 0.5 }
  })
  return placed.sort((a, b) => b.place - a.place).map(({ item }) => item)
}

export function BoldScreenView({
  agent,
  working = false,
  frames,
  markers,
  approvals,
  jobs = [],
  messages = [],
  gaps = 0,
  from = null,
  onMoment,
  onLive,
  pause,
  resumeSession,
  others = [],
  desktop,
}: {
  /** The agent's live desktop (the page supplies it); without one the page shows recorded steps only. */
  desktop?: LiveScreen
  agent: AgentSummary
  /** It has a run under way, so new steps arrive. */
  working?: boolean
  frames: WatchFrame[]
  markers: WatchMarker[]
  approvals: Approval[]
  /** The team room's jobs and loaded messages: an approval's card names its job there. */
  jobs?: Job[]
  messages?: Message[]
  /** Stretches of events Score missed, so the replay may have holes. */
  gaps?: number
  /** History's "Replay" link: open the replay at the first moment at or after this event. */
  from?: number | null
  /** The replay moved to this event, so the page can load the frames around it. */
  onMoment?: (seq: number) => void
  /** The replay went back to live. */
  onLive?: () => void
  pause?: { pending: boolean; failed: boolean; onToggle: () => void }
  /** Reads the agent's current session for the resume command (run events do not carry it). */
  resumeSession?: () => Promise<string | null>
  /** The other agents' screens, for the ⋯ menu. */
  others?: WatchOverviewItem[]
}) {
  const name = agentDisplayName(agent)
  const again = useTryAgain(agent.id)
  const [selected, setSelected] = useState<WatchMarker | null>(null)
  const [playing, setPlaying] = useState(false)
  const [pinned, setPinned] = useState<{ from: Surface | null; surface: Surface } | null>(null)
  const [swapped, setSwapped] = useState('')
  const [fromApplied, setFromApplied] = useState(from === null)
  const [allSteps, setAllSteps] = useState(false)
  const [said, setSaid] = useState<{ text: string; command?: string } | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const releaseRef = useRef<(() => void) | null>(null)
  const found = selected
    ? markers.findIndex(
        (marker) =>
          marker.seq === selected.seq && marker.at === selected.at && marker.kind === selected.kind,
      )
    : -1
  const view = liveView(desktop)
  const inControl = view === 'control'
  // In control the page is live: a recorded step never stands where the person's keys go.
  const cursor =
    selected === null || inControl || markers.length === 0 ? null : found >= 0 ? found : 0
  const marker = cursor === null ? null : (markers[cursor] ?? null)
  const seq = marker?.seq ?? null
  const live = cursor === null
  if (!fromApplied && from !== null && markers.length > 0) {
    setFromApplied(true)
    const index = markers.findIndex((candidate) => candidate.seq >= from)
    setSelected(markers[index >= 0 ? index : markers.length - 1] ?? null)
  }
  const stage = useMemo(() => stageAt(frames, seq), [frames, seq])
  const items = useMemo(
    () => bySlider(markers, activityItems(frames, approvals)),
    [markers, frames, approvals],
  )
  // The large slot follows the newest frame's surface (as the classic stage did); a click holds the person's choice
  // until the agent moves to another surface (more frames on the same one keep it).
  const front = stage.front
  const pin = pinned && pinned.from === (front?.surface ?? null) ? pinned.surface : null
  const step = useMemo(() => deskAt(frames, seq, pin), [frames, seq, pin])
  const currentKey = live
    ? (items[0]?.key ?? null)
    : marker?.kind === 'asked'
      ? (items.find((item) => item.kind === 'asked' && item.at === marker.at)?.key ?? null)
      : stage.front
        ? `frame-${stage.front.seq}`
        : null
  const paused = agent.status === 'paused'

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      if (cursor === null) {
        setPlaying(false)
        return
      }
      if (cursor >= markers.length - 1) {
        setSelected(null)
        setPlaying(false)
        onLive?.()
      } else {
        const next = markers[cursor + 1] ?? null
        setSelected(next)
        if (next) onMoment?.(next.seq)
      }
    }, PLAY_MS)
    return () => clearInterval(timer)
  }, [cursor, markers, playing, onLive, onMoment])

  const select = (index: number) => {
    setPlaying(false)
    const next = markers[index] ?? null
    setSelected(next)
    if (next) onMoment?.(next.seq)
  }
  const goLive = () => {
    setPlaying(false)
    setSelected(null)
    onLive?.()
  }
  const selectItem = (item: ActivityItem) => {
    const exact = indexOfItem(markers, item)
    if (exact >= 0) return select(exact)
    // Approvals can predate the first marker Score kept. Pick the closest moment so the plain-step row still takes
    // the replay to the nearest thing that happened, rather than leaving a step that looks clickable but does nothing.
    if (markers.length === 0) return
    const at = Date.parse(item.at)
    let nearest = 0
    for (let index = 1; index < markers.length; index += 1) {
      if (
        Math.abs(Date.parse(markers[index]!.at) - at) <
        Math.abs(Date.parse(markers[nearest]!.at) - at)
      )
        nearest = index
    }
    select(nearest)
  }
  const back = () => {
    const target = backFrom(markers, cursor)
    if (target !== null) select(target)
  }
  const togglePlay = () => {
    if (cursor !== null) setPlaying(!playing)
    else if (markers.length > 0) {
      select(0)
      setPlaying(true)
    }
  }
  const copyResume = async () => {
    const session = await (resumeSession?.() ?? Promise.resolve(null)).catch(() => null)
    const command = resumeCommand(agent.id, session)
    setSaid({
      text: (await copyText(command))
        ? 'Copied. Paste this in a terminal:'
        : 'Select the command and press Ctrl+C, then run it in a terminal:',
      command,
    })
  }
  const fullScreen = () => {
    const box = inControl ? boxRef.current : stageRef.current
    const refused = () => setSaid({ text: 'Your browser doesn’t allow full screen here.' })
    if (box?.requestFullscreen) box.requestFullscreen().catch(refused)
    else refused()
  }
  const nothingRecorded = markers.length === 0 || inControl
  const actions: ScreenAction[] = [
    ...(pause
      ? [
          {
            label: `${paused ? 'Resume' : 'Pause'} ${name}`,
            run: pause.onToggle,
            disabled: pause.pending,
          },
        ]
      : []),
    {
      label: playing ? 'Stop playing' : 'Play the steps',
      run: togglePlay,
      disabled: nothingRecorded,
    },
    { label: 'Back 30 seconds', run: back, disabled: nothingRecorded },
    { label: allSteps ? 'Newest steps only' : 'Full history', run: () => setAllSteps(!allSteps) },
    ...(desktop
      ? [
          {
            label: desktop.hidden ? 'Show the live picture' : 'Hide the live picture',
            run: desktop.toggleHidden,
            disabled: inControl,
          },
        ]
      : []),
    { label: 'Copy the command to continue in a terminal', run: () => void copyResume() },
  ]
  const picture = live && desktop && view !== 'recorded' && view !== 'checking' ? desktop : null
  // The recorded steps of a running desktop stand in its picture's box, so nothing jumps under the slider.
  const { width, height } = (!desktop?.hidden && desktop?.status) || {}
  const size =
    (view === 'control' || view === 'picture') && width && height ? { width, height } : null
  // Its models are Score's own, and so is its screen: Score knows the page on it, and what to do when it is off.
  const own = isOwnScreen(agent, desktop?.status)
  // A coding agent sees only the app of the work it is on.
  const works = own && isCodingProgram(agent)
  const kind = screenKind(agent, desktop?.status)
  const words =
    own && live && desktop ? screenWords(desktop, { id: agent.id, name, works, working }) : null
  const about = own && !words ? pictureNote(kind, works) : null
  const note = !own && live && desktop ? liveNote(desktop) : null
  const gone = offWord(desktop, own)
  // Its steps come in live while it works, also without a screen: in a terminal, say (DT-31).
  const isLast = !working && (gone === 'off' || gone === 'starting')
  const last = step ? ` This is its ${working ? 'newest' : 'last'} recorded step.` : ''

  return (
    <section className="page bold-screen" aria-labelledby="bold-screen-title">
      <BoldScreenHeader
        agent={agent}
        kind={kind}
        chip={
          live && gone ? (
            <span className="bold-sc-chip bold-sc-chip--off">{gone}</span>
          ) : (
            <LiveChip live={desktop} />
          )
        }
        control={
          desktop && (
            <LiveButton
              live={desktop}
              onAsk={() => {
                goLive()
                desktop.ask(true)
              }}
              onGiveBack={() => void desktop.handBack(releaseRef.current)}
            />
          )
        }
        onFullScreen={fullScreen}
        actions={actions}
        others={others.filter((item) => item.agent.id !== agent.id)}
      />
      {pause?.failed && (
        <p className="bold-screen-state" role="alert">
          Couldn’t {paused ? 'resume' : 'pause'} {name}. Try again.
        </p>
      )}
      {from !== null && markers.length > 0 && from < markers[0]!.seq && (
        <p className="bold-screen-state" role="status">
          That moment is older than the history Score keeps, so the replay starts at the earliest
          one available.
        </p>
      )}
      {gaps > 0 && (
        <p className="bold-screen-state" role="status">
          Score missed some events ({gaps} gap{gaps === 1 ? '' : 's'}), so this replay may have
          holes.
        </p>
      )}

      <div className="bold-screen-layout">
        <BoldScreenAsk
          live={live}
          approvals={approvals}
          agent={agent}
          jobs={jobs}
          messages={messages}
          onGoLive={goLive}
        />
        <div ref={stageRef} className="bold-screen-stage">
          {own && picture && kind !== 'desktop' && <ScreenAddress live={picture} />}
          <Desk size={size}>
            {picture ? (
              <LivePicture
                own={own}
                live={picture}
                agentId={agent.id}
                agentName={name}
                kind={kind}
                boxRef={boxRef}
                releaseRef={releaseRef}
              />
            ) : live && view === 'checking' ? (
              <DeskLine>Checking the screen…</DeskLine>
            ) : step ? (
              <RecordedDesk
                step={step}
                onShow={(surface) => {
                  setPinned({ from: front?.surface ?? null, surface })
                  const shown = step.behind.find((frame) => frame.surface === surface)
                  setSwapped(
                    `${shown ? windowName(shown) : surfaceLabels[surface]} is now the large screen.`,
                  )
                }}
              />
            ) : (
              <DeskLine>
                {live
                  ? `${name} hasn’t opened anything yet.`
                  : 'Nothing was on screen at that moment.'}
              </DeskLine>
            )}
          </Desk>
          {/* Said once when replay starts or ends, not on every step of the slider. */}
          <span className="sr-only" role="status">
            {!live ? 'Replaying' : isLast ? 'Last step' : 'Live'}
          </span>
          <span className="sr-only" role="status">
            {swapped}
          </span>
          <BoldScreenReplay
            markers={markers}
            cursor={cursor}
            locked={inControl}
            ended={isLast}
            desktop={step?.front.browser?.desktop}
            onSelect={select}
            onLive={goLive}
          />
          {about && <p className="bold-screen-quiet">{about}</p>}
          {note && (
            <p className="bold-screen-quiet" role="status">
              {note}
              {last}
            </p>
          )}
          {words && (
            <ScreenNote
              words={words}
              after={last}
              problem={again.problem}
              onShow={() => desktop?.toggleHidden()}
              onAgain={() => void again.tryAgain()}
            />
          )}
          {said && (
            <p className="bold-screen-quiet" role="status">
              {said.text} {said.command && <code>{said.command}</code>}
            </p>
          )}
        </div>
        <div className="bold-screen-control">
          {desktop && (
            <LiveSide
              live={desktop}
              agentId={agent.id}
              agentName={name}
              kind={kind}
              own={own}
              boxRef={boxRef}
            />
          )}
        </div>
        <BoldScreenSteps
          agentName={name}
          items={items}
          currentKey={currentKey}
          live={live}
          locked={nothingRecorded}
          all={allSteps}
          numberOf={(item) => {
            const index = indexOfItem(markers, item)
            return index < 0 ? null : index + 1
          }}
          onSelect={selectItem}
        />
      </div>
    </section>
  )
}
