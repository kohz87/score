import type { HermesCopyPreview, ModelChoice } from '@score/contract'
import { Link } from 'react-router'
import { ENGINE_NAME, FIELD_TEXT } from '../agent-page/engine-change-model.ts'
import { PasswordField } from '../PasswordField.tsx'
import type { useSecretForm } from '../use-secret-form.ts'
import { HermesCommands } from './HermesCommands.tsx'
import {
  comesAlong,
  picksModel,
  RESET_WORDS,
  SCREEN_OFF_WORDS,
  STRICT_START,
  TARGET_NAME,
  type Choices,
} from './move-model.ts'
import type { Moved } from './move-queries.ts'

/** Step 4: the result in one sentence, what goes back to its strict start, and the password if the server wants it. */
export function MoveLast({
  name,
  preview,
  choices,
  model,
  form,
}: {
  name: string
  preview: HermesCopyPreview
  choices: Choices
  model: ModelChoice
  form: ReturnType<typeof useSecretForm>
}) {
  const { to } = preview
  const along = comesAlong(preview, choices)
  return (
    <>
      <p>
        {name} will run on {TARGET_NAME[to]}
        {picksModel(to) ? ` with ${model.model.trim()}` : ''}.{' '}
        {along ? `Along come ${along}.` : 'Nothing of Hermes comes along.'} Its chats stay as they
        are.
      </p>
      <div className="bold-move-reset" data-protected="block">
        <h4>It starts strict</h4>
        <ul>
          {STRICT_START[to].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <p className="muted">Nothing in Hermes is changed or deleted. You can go back later.</p>
      {(!picksModel(to) || form.problem?.password) && (
        <>
          {!picksModel(to) && (
            <p role="note">
              Codex runs commands as your own account on this computer, so this needs your password.
            </p>
          )}
          <PasswordField {...form.field} />
        </>
      )}
    </>
  )
}

/** After it: what the server did, and what is left to do. */
export function MoveDone({ name, moved }: { name: string; moved: Moved }) {
  const { changed, jobs, after } = moved
  return (
    <>
      <div className="bold-move-reset" data-protected="block">
        <h4>It starts strict</h4>
        {changed.reset.length === 0 && !changed.screenOff && <p>Nothing had to be turned off.</p>}
        <ul>
          {changed.reset.map((what) => (
            <li key={what}>{RESET_WORDS[what]}</li>
          ))}
          {changed.screenOff && <li>{SCREEN_OFF_WORDS}</li>}
        </ul>
      </div>
      {changed.newFolder && (
        <p>
          Score doesn’t work in the folder it had, so it made a new one:{' '}
          <code>{changed.newFolder}</code>
        </p>
      )}
      {changed.taken.length > 0 && (
        <ul>
          {changed.taken.map(({ field, from }) => (
            <li key={field}>
              {FIELD_TEXT[field]}: what it had on {ENGINE_NAME[from]} counts now.
            </li>
          ))}
        </ul>
      )}
      <section className="bold-move-block" aria-labelledby="move-left">
        <h4 id="move-left">Left to do</h4>
        {jobs === 0 && after.length === 0 && <p>Nothing. Say hello to {name}.</p>}
        {jobs > 0 && (
          <p>
            <Link className="link" to="/b/tasks/repeating">
              Turn on its {jobs === 1 ? 'repeating job' : `${jobs} repeating jobs`}
            </Link>
          </p>
        )}
        <HermesCommands commands={after} />
      </section>
    </>
  )
}
