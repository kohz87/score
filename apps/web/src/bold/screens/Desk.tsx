import type { WatchFrame } from '@score/contract'
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { hostOf, parseDiff, surfaceLabels, type Surface } from '../../routes/watch/watch-model.ts'
import { lastLines, type DeskStep } from './desk-lines.ts'
import { noteTall } from './picture-shape.ts'
import './desk.css'

type Terminal = NonNullable<WatchFrame['terminal']>
type Editor = NonNullable<WatchFrame['editor']>
type Browser = NonNullable<WatchFrame['browser']>

const CARD_LINES = 9

/** The desktop itself (prototype `.desk`): its ground, and a live picture's own shape when there is one. */
export function Desk({
  small = false,
  size,
  children,
}: {
  small?: boolean
  size?: { width: number; height: number } | null
  children: ReactNode
}) {
  // A card is one link, so what it holds are spans; the large desktop holds blocks.
  const Box = small ? 'span' : 'div'
  return (
    <Box
      className={`bold-desk${small ? ' small' : ''}${size ? ' sized' : ''}`}
      style={size ? ({ '--desk-ratio': size.width / size.height } as CSSProperties) : undefined}
    >
      {children}
    </Box>
  )
}

/** A line in the middle of the desktop when there is no window to draw. */
export function DeskLine({ children }: { children: ReactNode }) {
  return <span className="bold-desk-line">{children}</span>
}

function Window({
  title,
  light = false,
  children,
}: {
  title: string
  light?: boolean
  children: ReactNode
}) {
  return (
    <span className={`bold-desk-win${light ? ' light' : ''}`}>
      <span className="bold-desk-bar">
        <span aria-hidden="true">● ● ●</span>
        <span className="bold-desk-title">{title}</span>
      </span>
      {children}
    </span>
  )
}

const statusText = { error: 'failed', paused: 'paused: waiting for approval' } as const

function TerminalWindow({ terminal, history }: { terminal: Terminal; history: Terminal[] }) {
  const body = useRef<HTMLDivElement>(null)
  // The tail of a long output is what matters, so keep the newest lines in view.
  useLayoutEffect(() => {
    const element = body.current
    if (element) element.scrollTop = element.scrollHeight
  })
  const { status } = terminal
  return (
    <Window title={`terminal${terminal.cwd ? ` · ${terminal.cwd}` : ''}`}>
      <div ref={body} className="bold-desk-text">
        {[...history, terminal].map((entry, index) => (
          <div key={index}>
            <div>
              <span className="bold-desk-dim">$</span> <span>{entry.command}</span>
            </div>
            {entry.output && <div>{entry.output}</div>}
          </div>
        ))}
        {status === 'ok' ? (
          <div aria-hidden="true">$ </div>
        ) : status === 'running' ? (
          <div>
            <span className="bold-desk-caret" aria-hidden="true" />
            <span className="sr-only">running</span>
          </div>
        ) : (
          <div className={`bold-desk-${status}`}>{statusText[status]}</div>
        )}
      </div>
    </Window>
  )
}

function EditorWindow({ editor }: { editor: Editor }) {
  return (
    <Window title={`editor · ${editor.path}`}>
      <pre className="bold-desk-text bold-desk-diff" aria-label={`Changes to ${editor.path}`}>
        {parseDiff(editor.diff).map((line, index) =>
          line.kind === 'hunk' ? (
            index > 0 && (
              <span key={index} className="bold-desk-dim">
                …
              </span>
            )
          ) : (
            <span key={index} className={`bold-desk-row ${line.kind}`}>
              <span className="bold-desk-number">{line.number ?? ''}</span>
              <span>
                {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                {line.text}
              </span>
            </span>
          ),
        )}
      </pre>
    </Window>
  )
}

const DESKTOP = 'Linux desktop'
/** What stands in the front window. A step on a Linux desktop is recorded as one of a browser without a page (decision 263). */
export const windowName = (frame: Pick<WatchFrame, 'surface' | 'browser'>): string =>
  frame.browser?.desktop ? DESKTOP : surfaceLabels[frame.surface]

function BrowserWindow({ browser, caption }: { browser: Browser; caption: string }) {
  const { desktop } = browser
  return (
    <Window light title={desktop ? DESKTOP : browser.url || 'about:blank'}>
      {browser.imageUrl ? (
        <img
          className="bold-desk-shot"
          src={browser.imageUrl}
          alt={
            desktop ? `The desktop: ${caption}` : `Screenshot of ${browser.title ?? browser.url}`
          }
          onLoad={noteTall}
        />
      ) : (
        <div className="bold-desk-page">
          <b>{desktop ? caption : browser.title || hostOf(browser.url)}</b>
          <span>
            {desktop
              ? 'Score has no picture of this step.'
              : 'Score has no picture of this page, only its title and address.'}
          </span>
        </div>
      )}
    </Window>
  )
}

/** Where a window behind the front one is: a folder, a file or a site. */
function whereOf(frame: WatchFrame): string {
  if (frame.terminal) return frame.terminal.cwd
  if (frame.editor) return frame.editor.path
  if (frame.browser?.desktop) return frame.caption
  return frame.browser?.url ? hostOf(frame.browser.url) : (frame.browser?.title ?? '')
}

/** What a window behind shows: the start of its own text. */
function Glimpse({ frame }: { frame: WatchFrame }) {
  const text = frame.terminal
    ? lastLines([], frame.terminal, CARD_LINES).join('\n')
    : frame.editor
      ? frame.editor.diff.split('\n').slice(0, CARD_LINES).join('\n')
      : frame.browser?.desktop
        ? frame.caption
        : `${frame.browser?.title ?? ''}\n${frame.browser?.url ?? ''}`
  return <span className="bold-desk-glimpse">{text}</span>
}

/** The recorded desktop, large: the front window whole, the others small behind it and one press from the front. */
export function RecordedDesk({
  step,
  onShow,
}: {
  step: DeskStep
  onShow?: (surface: Surface) => void
}) {
  const { front, behind, history } = step
  return (
    <>
      <div role="group" aria-label={windowName(front)} className="bold-desk-front">
        {front.terminal && <TerminalWindow terminal={front.terminal} history={history} />}
        {front.editor && <EditorWindow editor={front.editor} />}
        {front.browser && <BrowserWindow browser={front.browser} caption={front.caption} />}
      </div>
      {onShow && behind.length > 0 && (
        <div role="group" aria-label="Other windows" className="bold-desk-behind">
          {/* Keyed by place, not surface: the pressed button stays (with its focus) and shows the window that was in front. */}
          {behind.map((frame, place) => (
            <button
              key={place}
              type="button"
              className="bold-desk-paper"
              aria-label={`${windowName(frame)}, ${whereOf(frame)}. Show large`}
              onClick={() => onShow(frame.surface)}
            >
              <Glimpse frame={frame} />
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/** The same desktop on a card: the last lines of the front window and nothing to press. */
export function SmallDesk({ step }: { step: DeskStep }) {
  const { front, behind, history } = step
  const paper = behind.at(-1)
  return (
    <>
      {front.terminal && (
        <Window title="terminal">
          <span className="bold-desk-text">
            {lastLines(history, front.terminal, CARD_LINES).join('\n')}
          </span>
        </Window>
      )}
      {front.editor && (
        <Window title={`editor · ${front.editor.path}`}>
          <span className="bold-desk-text">
            {parseDiff(front.editor.diff)
              .filter((line) => line.kind !== 'hunk')
              .slice(0, CARD_LINES)
              .map((line, index) => (
                <span key={index} className={`bold-desk-row ${line.kind}`}>
                  {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                  {line.text}
                </span>
              ))}
          </span>
        </Window>
      )}
      {front.browser && (
        <Window light title={front.browser.desktop ? DESKTOP : hostOf(front.browser.url)}>
          {front.browser.imageUrl ? (
            <img
              className="bold-desk-shot"
              src={front.browser.imageUrl}
              alt=""
              draggable={false}
              onLoad={noteTall}
            />
          ) : (
            <span className="bold-desk-page">
              <b>
                {front.browser.desktop
                  ? front.caption
                  : front.browser.title || hostOf(front.browser.url)}
              </b>
            </span>
          )}
        </Window>
      )}
      {paper && (
        <span className="bold-desk-paper">
          <Glimpse frame={paper} />
        </span>
      )}
    </>
  )
}
