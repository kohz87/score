import type { HermesCopyPreview, HermesCopyTarget, ModelChoice } from '@score/contract'
import { Link } from 'react-router'
import { ModelPicker } from '../agent-page/ModelPicker.tsx'
import { useModelProviders } from '../providers/provider-queries.ts'
import { NEEDS_NEW_AGENT } from '../providers/personal-programs.ts'
import { abilitiesOf, listed, picksModel, suggestion, TARGET_NAME, TARGETS } from './move-model.ts'

/** Step 1: Score or Codex, what the agent can do there, and its model. */
export function MoveWhere({
  to,
  preview,
  model,
  onTarget,
  onModel,
}: {
  to: HermesCopyTarget
  /** Any reading of this agent: how it is signed in is the same for both. */
  preview: HermesCopyPreview | null
  model: ModelChoice
  onTarget: (to: HermesCopyTarget) => void
  onModel: (model: ModelChoice) => void
}) {
  const providers = useModelProviders(picksModel(to))
  return (
    <>
      {preview && <p>{suggestion(preview)}</p>}
      <div className="bold-move-targets" role="radiogroup" aria-label="Where to">
        {TARGETS.map((target) => {
          const { can, cannot } = abilitiesOf(target)
          return (
            <label key={target} className="bold-move-target" data-on={target === to || undefined}>
              <input
                type="radio"
                name="move-target"
                checked={target === to}
                aria-label={TARGET_NAME[target]}
                onChange={() => onTarget(target)}
              />
              <span>
                <b>{TARGET_NAME[target]}</b>
                <span>It can {listed(can)}.</span>
                {cannot.length > 0 && (
                  <span className="muted">It can’t {listed(cannot).replace(/ and /, ' or ')}.</span>
                )}
              </span>
            </label>
          )
        })}
      </div>
      <p className="small muted">{NEEDS_NEW_AGENT}</p>
      {picksModel(to) ? (
        providers.data?.length === 0 ? (
          <p role="note">
            Score has no key for a model yet.{' '}
            <Link className="link" to="/b/settings/connections">
              Add one under Models and keys
            </Link>
          </p>
        ) : (
          <>
            <ModelPicker providers={providers.data ?? []} value={model} onChange={onModel} />
            {providers.isError && <p role="alert">Couldn’t load your models. Try again later.</p>}
          </>
        )
      ) : (
        <p className="muted">It uses the ChatGPT sign-in of Codex on this computer.</p>
      )}
    </>
  )
}
