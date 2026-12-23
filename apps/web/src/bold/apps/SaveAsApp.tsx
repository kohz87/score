import {
  AppCheckSchema,
  AppDetailSchema,
  AppVersionSavedSchema,
  APP_NAME_MAX,
  type AppCheck,
  type AppCheckRequest,
  type AppSummary,
} from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Link } from 'react-router'
import { apiFetch } from '../../data/api.ts'
import { focusBack, MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { useIdempotencyKeys } from '../repeating/idempotency-keys.ts'
import { appsLink } from './app-links.ts'
import { appPath, isAnswer, LOST, refusalOf, sameJson, useApps } from './apps-queries.ts'
import { appFileOf, ChatOfFile, sourceOf, type OpenFile } from './save-source.ts'

/** The apps, once they are known: until then the button would say the wrong thing. Nothing is read outside a chat. */
function Offer({
  file,
  children,
}: {
  file: OpenFile
  children: (roomId: string, apps: ReturnType<typeof useApps>, list: AppSummary[]) => ReactNode
}) {
  const roomId = useContext(ChatOfFile)?.roomId
  return roomId && appFileOf(file) ? (
    <Known>{(...known) => children(roomId, ...known)}</Known>
  ) : null
}
function Known({
  children,
}: {
  children: (apps: ReturnType<typeof useApps>, list: AppSummary[]) => ReactNode
}) {
  const apps = useApps()
  return apps.data && children(apps, apps.data)
}

/** Under a page that runs: what an app has and a preview hasn't. */
export function PreviewWords({ file }: { file: OpenFile }) {
  return (
    <Offer file={file}>
      {() => <span>Preview. Saved as an app, it can keep what you do in it.</span>}
    </Offer>
  )
}

/** "Save as app" in the bar of a page (RT.U3-7); once there is an app of it, "Save as new version". */
export function SaveAsApp({
  file,
  etag,
}: {
  file: OpenFile
  /** Of a file in a folder, as it is shown. */
  etag: string | null
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <Offer file={file}>
      {(roomId, apps, list) => {
        const mine = list.find((app) => sameJson(app.from?.file ?? null, appFileOf(file)))
        return (
          <>
            <button type="button" id={id} className="btn sm" onClick={() => setOpen(true)}>
              {mine ? 'Save as new version' : 'Save as app'}
            </button>
            {open && (
              <SaveDialog
                {...{ file, roomId, etag }}
                app={mine}
                read={async () => (await apps.refetch()).data ?? []}
                onClose={() => {
                  setOpen(false)
                  focusBack(id)
                }}
              />
            )}
          </>
        )
      }}
    </Offer>
  )
}

const post = (path: string, body: object, key?: string) =>
  apiFetch(path, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(key && { headers: { 'Idempotency-Key': key } }),
  })

function SaveDialog({
  file,
  roomId,
  etag,
  app: now,
  read,
  onClose,
}: {
  file: OpenFile
  roomId: string
  etag: string | null
  app: AppSummary | undefined
  read: () => Promise<AppSummary[]>
  onClose: () => void
}) {
  const id = useId()
  const client = useQueryClient()
  const keys = useIdempotencyKeys()
  // What the dialog was opened for stays, also when the list has the new app a moment later.
  const [app] = useState(now)
  const asked = useRef({ file, roomId, etag })
  const [source, setSource] = useState<AppCheckRequest | null>(null)
  const [check, setCheck] = useState<AppCheck | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ id: string; words: string } | null>(null)

  useEffect(() => {
    let over = false
    const { file, roomId, etag } = asked.current
    async function look() {
      const from = await sourceOf(roomId, file, etag)
      if (!from) return void (over || setProblem('Score can’t find the message this page is from.'))
      const answer = AppCheckSchema.parse(await post('apps/check', from))
      if (over) return
      setSource(from)
      setCheck(answer)
      setName(answer.name)
    }
    look().catch((failure: unknown) => {
      if (!over) setProblem(refusalOf(failure) ?? 'Score couldn’t check this page. Try again.')
    })
    return () => {
      over = true
    }
  }, [])

  function done(appId: string, words: string) {
    setSaved({ id: appId, words })
    void client.invalidateQueries({ queryKey: ['apps'] })
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!source || busy) return
    const called = name.trim()
    if (!app && called === '') return setProblem('Give the app a name.')
    setBusy(true)
    setProblem(null)
    const path = app ? appPath(app.id, '/versions') : 'apps'
    const body = app ? source : { ...source, name: called }
    try {
      const answer = await post(path, body, keys.take(path, body))
      keys.done(path)
      if (!app) {
        const made = AppDetailSchema.parse(answer)
        return done(made.id, `“${made.name}” is saved as an app.`)
      }
      const { app: kept, changed } = AppVersionSavedSchema.parse(answer)
      done(
        kept.id,
        changed
          ? `Version ${kept.version} of “${kept.name}” is saved, and runs now.`
          : `Nothing to save: this is version ${kept.version} of “${kept.name}” already.`,
      )
    } catch (failure) {
      if (isAnswer(failure)) keys.done(path)
      const refused = refusalOf(failure)
      // The answer was lost, perhaps not the app: a second one of the same page is not what anybody wants.
      const made =
        refused === null && !app
          ? (await read().catch(() => [])).find((one) => sameJson(one.from?.file, source.file))
          : undefined
      if (made) return done(made.id, `“${made.name}” is saved as an app.`)
      setProblem(refused ?? LOST)
    } finally {
      setBusy(false)
    }
  }
  const title = app ? `Save as a new version of “${app.name}”` : 'Save as app'
  if (saved)
    return (
      <MoveFrame
        title={title}
        onClose={onClose}
        foot={
          <>
            <button type="button" className="btn ghost" onClick={onClose}>
              Close
            </button>
            <Link className="btn primary" to={appsLink(saved.id)}>
              Open the app
            </Link>
          </>
        }
      >
        <p role="status">{saved.words}</p>
      </MoveFrame>
    )
  return (
    <form onSubmit={(event) => void save(event)}>
      <MoveFrame
        title={title}
        onClose={busy ? undefined : onClose}
        foot={
          <>
            <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={busy || !check}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </>
        }
      >
        {!check && !problem && <p role="status">Looking at the page…</p>}
        {check && !app && (
          <label htmlFor={id}>
            <span className="lab">Name</span>
            <input
              id={id}
              className="field"
              autoFocus
              autoComplete="off"
              maxLength={APP_NAME_MAX}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        {check &&
          (check.problems.length > 0 ? (
            <section aria-labelledby={`${id}-wont`}>
              <h3 id={`${id}-wont`}>What won’t work</h3>
              <ul>
                {check.problems.map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>
            </section>
          ) : (
            <p>Score found nothing in this page that won’t work.</p>
          ))}
        {check && (
          <p>
            {app
              ? `It runs at once. Version ${app.version} stays, and you can go back to it.`
              : 'It is kept in Apps as it is now. It can’t reach the network, and asks no model until you allow it.'}
          </p>
        )}
        {problem && <p role="alert">{problem}</p>}
      </MoveFrame>
    </form>
  )
}
