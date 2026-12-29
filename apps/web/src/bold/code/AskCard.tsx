import { CODE_OWN_PROGRAMS, type CodeAsk } from '@score/contract'
import { useEffect, useRef, type ReactNode } from 'react'
import { allowLabel, closedWords, fileCount, KIND_NAME, REFUSE, commitCount } from './ask-model.ts'
import { requestPlace } from '../room/press-guard.ts'
import { useAnswer } from './asks-queries.ts'
import { exactly, unseen } from './code-words.ts'
import './ask-card.css'

/**
 * A push, a pull or a risky command that waits for the person (RT.U4-8): the same card in the dialog of Code and in Needs
 * you. It shows all that its digest covers. What agents wrote stands in blocks of its own, with what can't be seen written
 * out. "Refuse" comes first and has the focus; no single key says yes.
 */
export function AskCard({
  ask,
  folderName,
  focus = false,
  onAnswered,
}: {
  ask: CodeAsk
  /** Undefined while it isn't known: then the folder's ref stands there. */
  folderName: string | undefined
  /** In a dialog of its own. */
  focus?: boolean
  onAnswered?: (choice: 'allow' | 'refuse') => void
}) {
  const { busy, problem, late, answer } = useAnswer(ask, onAnswered)
  const refuse = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focus) refuse.current?.focus()
  }, [focus])
  const closed = closedWords(ask)
  const press = (choice: 'allow' | 'refuse') => () => void answer(choice)
  return (
    <section
      // The dialog can come over anything a person is doing: a press or an Enter still on its way was meant for that.
      ref={requestPlace(`${focus ? 'code-ask-dialog' : 'code-ask'}:${ask.id}`, focus)}
      className="code-ask"
      data-protected="flex"
      data-state={ask.state}
      aria-label={`${KIND_NAME[ask.kind]} that needs your answer`}
      // A key that is held down since before this card was there answers nothing.
      onKeyDownCapture={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
      }}
    >
      <div className="code-ask-body">
        {closed !== null && (
          <p className="code-ask-state" role="status">
            {late && 'This was answered in another place first. '}
            {closed}
          </p>
        )}
        {ask.result && ask.result.text !== '' && (
          <Part label="In full">
            <Words text={unseen(ask.result.text)} />
          </Part>
        )}
        {ask.kind === 'command' ? <CommandParts ask={ask} /> : <RemoteParts ask={ask} />}
        <Part label="Folder">
          <Words text={exactly(folderName ?? ask.folder)} />
        </Part>
      </div>
      {problem !== null && closed === null && (
        <p className="code-ask-problem" role="alert">
          {problem}
        </p>
      )}
      {closed === null && (
        <div className="code-ask-answers" data-protected="flex">
          <button
            ref={refuse}
            type="button"
            className="btn ghost"
            aria-disabled={busy !== null || undefined}
            onClick={press('refuse')}
          >
            {busy === 'refuse' ? 'Refusing…' : REFUSE}
          </button>
          <button
            type="button"
            className="btn"
            aria-disabled={busy !== null || undefined}
            onClick={press('allow')}
          >
            {busy === 'allow' ? 'Sending your yes…' : allowLabel(ask)}
          </button>
        </div>
      )}
    </section>
  )
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="code-ask-part">
      <h4>{label}</h4>
      {children}
    </div>
  )
}
/** Words that an agent may have written, whole and by themselves. */
const Words = ({ text }: { text: string }) => <code className="code-ask-words">{text}</code>

function CommandParts({ ask }: { ask: Extract<CodeAsk, { kind: 'command' }> }) {
  const { command, reasons } = ask.card
  return (
    <>
      {/* The server has written out what can't be seen; doing it again would change the text. */}
      <Words text={unseen(command)} />
      <ul>
        {reasons.map((reason, at) => (
          <li key={at}>{unseen(reason)}</li>
        ))}
      </ul>
      <p>It runs in the box, without network.</p>
    </>
  )
}

function RemoteParts({ ask }: { ask: Extract<CodeAsk, { kind: 'push' | 'pull' }> }) {
  const { address, addressIsNew, branch } = ask.card
  const push = ask.kind === 'push' ? ask.card : null
  return (
    <>
      {push && push.keys.length > 0 && (
        <div className="code-ask-risk">
          <p>
            <b>These commits may hold a key.</b> Whoever can read the remote could then read it.
          </p>
          <ul>
            {push.keys.map(({ path, line }, at) => (
              <li key={at}>
                <Words text={exactly(path)} />
                <span>{line === null ? 'the file itself' : `line ${line}`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Part label={push ? 'Goes to' : 'Comes from'}>
        <Words text={exactly(address)} />
        <p data-new={addressIsNew || undefined}>
          {push
            ? addressIsNew
              ? 'A push to this address is new for this folder.'
              : 'You said yes to a push to this address before.'
            : addressIsNew
              ? 'This address is new for this folder.'
              : 'You said yes to this address for this folder before.'}
        </p>
      </Part>
      <Part label="Branch">
        <Words text={exactly(branch)} />
      </Part>
      {push ? (
        <>
          {push.keys.length === 0 && push.searchedAll && (
            <p>
              Score searched these commits for keys and found none. It can miss one of an unusual
              kind.
            </p>
          )}
          {!push.searchedAll && (
            <p data-new>There was too much to search all of it for keys. Look yourself.</p>
          )}
          {push.largeFiles && (
            <p data-new>
              Large files (LFS) don’t go with it. Push them from your own terminal.
              {push.ownPrograms && ` ${CODE_OWN_PROGRAMS}`}
            </p>
          )}
          {push.unseen && (
            <p>
              Score hasn’t seen this address, so commits it already has are listed too.
              {push.pullFirst && ' Press Pull first to see only the new ones.'}
            </p>
          )}
          <Part label={`${commitCount(push.commits.length)}, ${fileCount(push.files)} changed`}>
            <ol className="code-ask-commits" tabIndex={0} aria-label="Commits, the newest first">
              {push.commits.map(({ id, subject }) => (
                <li key={id}>
                  <span className="code-ask-subject">{exactly(subject)}</span>
                  <code>{id}</code>
                </li>
              ))}
            </ol>
          </Part>
        </>
      ) : (
        <p>If changes of yours are in the way, nothing here is moved.</p>
      )}
    </>
  )
}
