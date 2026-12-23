import type { CodeCommand, CodeFolder } from '@score/contract'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { endOf, linesGiven, recalled, type Recall } from './terminal-model.ts'
import { useTerminal } from './use-terminal.ts'
import { NO_KEYS, written } from './code-words.ts'

/** Near enough to the end that new output is followed. */
const AT_END = 24

/** Commands in the agents' sandbox. What is typed goes there as it is; the output is plain text. */
export function CodeTerminal({
  folder,
  branch,
  askCard,
  onAsked,
}: {
  folder: CodeFolder
  branch: string | null
  /** The ask of a command, once it was read. Without one a sentence says that it waits. */
  askCard?: ((askId: string) => ReactNode) | undefined
  /** A command given here asks first. */
  onAsked?: (askId: string) => void
}) {
  const on = folder.root !== null && folder.box.state === 'ready'
  const hint = useId()
  const terminal = useTerminal(folder.ref, on)
  const { commands, shown, underWay, sending } = terminal
  const [field, setField] = useState('')
  const [recall, setRecall] = useState<Recall>({ back: 0, own: '' })
  /** The command another line has to wait for. */
  const [waitsFor, setWaitsFor] = useState<string | null>(null)
  const output = useRef<HTMLPreElement>(null)
  const follows = useRef(true)
  const given = linesGiven(commands)
  const waits = waitsFor !== null && waitsFor === underWay?.id
  const lost = terminal.list.isError && !terminal.list.data
  useLayoutEffect(() => {
    if (output.current && follows.current) output.current.scrollTop = output.current.scrollHeight
  })

  async function give() {
    const line = field
    if (line.trim() === '') return
    // The line stays: it can go once the other one is over.
    if (underWay && line.trim() !== 'clear') return setWaitsFor(underWay.id)
    follows.current = true
    if (!(await terminal.run(line, onAsked))) return
    setField((now) => (now === line ? '' : now))
    setRecall({ back: 0, own: '' })
  }
  return (
    <section className="code-term" aria-label="Terminal">
      <div className="code-term-head">
        <h2>Terminal</h2>
        <span className="code-quiet">Commands run in the agent sandbox; risky ones ask first</span>
        {underWay?.state === 'running' && (
          <button
            type="button"
            className="code-pill"
            onClick={() => void terminal.stop(underWay.id)}
          >
            Stop
          </button>
        )}
      </div>
      {!on ? (
        <p className="code-note">
          {folder.root === null
            ? 'The folder can’t be opened, so no command runs in it.'
            : `${folder.box.reason ?? 'The sandbox isn’t ready.'} Commands run only there, so the terminal is off.`}
        </p>
      ) : (
        <>
          <pre
            ref={output}
            className="code-term-out"
            tabIndex={0}
            role="log"
            aria-label="Output"
            onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
              follows.current = scrollHeight - scrollTop - clientHeight < AT_END
            }}
          >
            <span className="code-quiet">
              {written(folder.name)}
              {branch !== null && ` on ${written(branch)}`}
              {'\n'}
            </span>
            {shown.map((command) => (
              <Command key={command.id} command={command} />
            ))}
          </pre>
          {lost && (
            <LoadProblem
              className="code-warn"
              error={terminal.list.error}
              what="the commands of this folder"
              onRetry={() => void terminal.list.refetch()}
            />
          )}
          {underWay?.state === 'asking' &&
            ((underWay.askId !== null && askCard?.(underWay.askId)) || (
              <p className="code-warn" role="status">
                “{written(underWay.command)}” asks first, and waits for your answer.
              </p>
            ))}
          {(terminal.problem !== null || waits) && (
            <p className="code-warn" role="alert">
              {terminal.problem ??
                (underWay?.state === 'asking'
                  ? 'One command at a time. The last one waits for your answer.'
                  : 'One command at a time. Wait for the last one, or stop it.')}
            </p>
          )}
          <form
            className="code-term-field"
            onSubmit={(event) => {
              event.preventDefault()
              void give()
            }}
          >
            <span aria-hidden="true">$</span>
            <input
              aria-label="Command"
              aria-describedby={hint}
              placeholder="git status, pnpm test, ls, clear"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="send"
              readOnly={sending}
              value={field}
              onChange={(event) => {
                setField(event.target.value)
                setRecall({ back: 0, own: '' })
              }}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                event.preventDefault()
                const way = event.key === 'ArrowUp' ? 'older' : 'newer'
                const next = recalled(given, recall, field, way)
                setRecall(next.recall)
                setField(next.field)
              }}
            />
            <span id={hint} className="code-quiet">
              {NO_KEYS}
            </span>
          </form>
        </>
      )}
    </section>
  )
}

function Command({ command }: { command: CodeCommand }) {
  const { output } = command
  return (
    <div data-state={command.state}>
      <span className="code-term-line">$ {written(command.command)}</span>
      {'\n'}
      {output}
      {output !== '' && !output.endsWith('\n') && '\n'}
      {endOf(command).map((words) => (
        <span key={words} className="code-term-end">
          {words}
          {'\n'}
        </span>
      ))}
    </div>
  )
}
