import type { SharedBrowserSettings } from '@score/contract'
import { useMemo, useRef, useState } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import { useApprovals } from '../../routes/chat/approval-answers.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { SHARED_BROWSER } from '../../routes/watch/watch-queries.ts'
import { LiveChip, LivePicture, LiveSide } from '../BoldLiveScreen.tsx'
import { BoldScreenAsk } from '../BoldScreenApproval.tsx'
import { Desk, DeskLine } from '../screens/Desk.tsx'
import { ScreenAddress } from '../screens/ScreenAddress.tsx'
import { ScreenNote } from '../screens/ScreenNote.tsx'
import { screenWords } from '../screens/screen-state.ts'
import { liveView, useLiveScreen } from '../screens/use-live-screen.ts'
import { SharedHead } from './BoldSharedBrowserPage.tsx'
import { DriverSwitch } from './DriverSwitch.tsx'
import { asksForShared, readersSentence } from './shared-browser-model.ts'
import { SharedBrowserDialog, type SharedAct } from './SharedBrowserDialog.tsx'
import { SharedSteps } from './SharedSteps.tsx'

/** While it is turned on: the picture and who drives, what waits for an answer, the steps, and the way out. */
export function SharedBrowserOn({ settings }: { settings: SharedBrowserSettings }) {
  const live = useLiveScreen(SHARED_BROWSER)
  const agents = useStreamQuery(agentsQuery).data ?? []
  const approvals = useApprovals().data
  const asks = useMemo(() => asksForShared(approvals ?? []), [approvals])
  const [act, setAct] = useState<SharedAct | null>(null)
  const [refused, setRefused] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const release = useRef<(() => void) | null>(null)
  const view = liveView(live)
  const drawn = view === 'control' || view === 'picture'
  const { width, height, agent } = live.status ?? {}
  const words = screenWords(live, null)
  const idle = live.status?.state === 'off' && !live.status.starting && !live.hidden
  const user = agent?.name ?? 'The next agent'
  const giveBack = () => void live.handBack(release.current)
  const fullScreen = () => {
    const element = view === 'control' ? box.current : stage.current
    if (element?.requestFullscreen) element.requestFullscreen().catch(() => setRefused(true))
    else setRefused(true)
  }
  return (
    <section className="page bold-screen" aria-labelledby="bold-screen-title">
      <SharedHead chip={drawn && <LiveChip live={live} />}>
        <DriverSwitch live={live} onDrive={() => setAct('drive')} onGiveBack={giveBack} />
        <button
          type="button"
          className="btn ghost"
          aria-label="Full screen"
          title="Full screen"
          disabled={!drawn}
          onClick={fullScreen}
        >
          ⤢ <span className="bold-screen-words">Full screen</span>
        </button>
      </SharedHead>
      <div className="bold-screen-layout bold-sb-layout">
        <div className="bold-screen-ask">
          {agents.map(
            (one) =>
              asks.has(one.id) && (
                <BoldScreenAsk
                  key={one.id}
                  live
                  approvals={asks.get(one.id)!}
                  agent={one}
                  jobs={[]}
                  messages={[]}
                  onGoLive={() => undefined}
                />
              ),
          )}
        </div>
        <div ref={stage} className="bold-screen-stage">
          <ScreenAddress live={live} />
          <Desk size={drawn && width && height ? { width, height } : null}>
            {drawn || view === 'person' ? (
              <LivePicture
                live={live}
                agentId={SHARED_BROWSER}
                agentName="Shared browser"
                own
                boxRef={box}
                releaseRef={release}
              />
            ) : (
              <DeskLine>
                {view === 'checking'
                  ? 'Checking the screen…'
                  : idle
                    ? 'Nothing is open.'
                    : 'No picture.'}
              </DeskLine>
            )}
          </Desk>
          {words && (
            <ScreenNote words={words} onShow={live.toggleHidden} onAgain={() => setAct('drive')} />
          )}
          {idle && (
            <button
              type="button"
              className="btn primary bold-sb-open"
              onClick={() => setAct('drive')}
            >
              Open
            </button>
          )}
          {refused && (
            <p className="bold-screen-quiet" role="status">
              Your browser doesn’t allow full screen here.
            </p>
          )}
        </div>
        <div className="bold-screen-control">
          <LiveSide
            live={live}
            agentId={SHARED_BROWSER}
            agentName={user}
            screenName="the shared browser"
            boxRef={box}
          />
        </div>
        <div className="bold-sb-side">
          <SharedSteps agents={agents} />
          <section className="bold-screen-card bold-sb-about" aria-labelledby="bold-sb-about">
            <h2 id="bold-sb-about">About this browser</h2>
            <p>
              Agents use it one at a time, and ask you before they open each site. They never type
              your passwords.
            </p>
            <p>Sign in only to accounts your agents need.</p>
            {settings.readers.length > 0 && <p>{readersSentence(settings.readers)}</p>}
            <div className="bold-sb-acts">
              <button type="button" className="btn sm" onClick={() => setAct('off')}>
                Turn off…
              </button>
              <button type="button" className="btn sm" onClick={() => setAct('forget')}>
                Forget this browser…
              </button>
            </div>
          </section>
        </div>
      </div>
      {act && (
        <SharedBrowserDialog
          act={act}
          settings={settings}
          onClose={() => setAct(null)}
          onDriving={live.taken}
        />
      )}
    </section>
  )
}
