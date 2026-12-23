import { APP_NAME_MAX, AppNameSchema, type AppDetail } from '@score/contract'
import { useId, useState } from 'react'
import { useAppChange } from './apps-queries.ts'

/** Another name for an app. The text of a job that renews it follows (`Renewal.renamed`). */
export function NameCard({ app }: { app: AppDetail }) {
  const id = useId()
  const { busy, problem, save } = useAppChange(app.id)
  /** Null: as it is saved, also when another window saved it. */
  const [typed, setTyped] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const name = AppNameSchema.safeParse(typed ?? app.name).data
  const changes = name !== undefined && name !== app.name

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Name</h2>
      <form
        className="app-name"
        onSubmit={(event) => {
          event.preventDefault()
          if (!changes) return
          void save({ name }).then((kept) => {
            setSaved(kept)
            if (kept) setTyped(null)
          })
        }}
      >
        <input
          className="field"
          aria-labelledby={`${id}-title`}
          dir="auto"
          maxLength={APP_NAME_MAX}
          value={typed ?? app.name}
          onChange={(event) => {
            setTyped(event.target.value)
            setSaved(false)
          }}
        />
        <button type="submit" className="btn" disabled={busy || !changes}>
          Rename
        </button>
      </form>
      {problem && <p role="alert">{problem}</p>}
      {saved && !busy && <p role="status">Saved.</p>}
    </section>
  )
}
