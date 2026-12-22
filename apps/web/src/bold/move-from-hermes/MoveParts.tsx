import type { CopyItem, CopyPart, HermesCopyPreview } from '@score/contract'
import {
  anyChange,
  hasTicks,
  isTicked,
  keyOf,
  PART_NAME,
  sizeOf,
  type Changes,
  type Choices,
} from './move-model.ts'

const MARK = { new: 'New', changed: 'Changed since you looked' } as const

/** Step 2: everything that was found. What stays is first and open; what comes along is a row per part. */
export function MoveParts({
  preview,
  choices,
  changes,
  onTick,
  onKeep,
}: {
  preview: HermesCopyPreview
  choices: Choices
  /** What is different since the person last looked. */
  changes: Changes
  onTick: (part: CopyPart, id: string, on: boolean) => void
  onKeep: (part: HermesCopyPreview['changedInScore'][number]['part'], keep: boolean) => void
}) {
  const stays = preview.parts.filter(
    ({ items, failed }) => failed !== null || items.some(({ result }) => result === 'left'),
  )
  const comes = preview.parts.filter(({ items }) => items.some(({ result }) => result !== 'left'))
  const nothing = preview.parts.filter(({ items, failed }) => items.length === 0 && failed === null)
  const mark = (part: CopyPart, id: string) => changes.marks.get(keyOf(part, id))
  return (
    <>
      {anyChange(changes) && (
        <div role="status" className="bold-move-changed">
          <b>Something changed since you looked.</b> It is marked below.
          {changes.gone.length > 0 && (
            <ul>
              {changes.gone.map(({ part, label }, index) => (
                <li key={`${part} ${index}`}>
                  Not there any more: {label} ({PART_NAME[part]})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <section className="bold-move-stays" data-protected="block" aria-labelledby="move-stays">
        <h4 id="move-stays">Stays in Hermes</h4>
        {stays.length === 0 && <p>Nothing. All of it comes along.</p>}
        {stays.map(({ part, items, failed }) => (
          <div key={part} className="bold-move-group" data-part={part}>
            <h5>
              {PART_NAME[part]} <Mark mark={mark(part, '')} />
            </h5>
            {failed !== null && (
              <p role="alert">Couldn’t be read, so nothing of it comes along. {failed}</p>
            )}
            {byReason(items.filter(({ result }) => result === 'left')).map(([why, same]) => (
              <div key={why} className="bold-move-reason">
                <ul>
                  {same.map((item) => (
                    <li key={item.id}>
                      <Name item={item} /> <Mark mark={mark(part, item.id)} />
                    </li>
                  ))}
                </ul>
                <p>{why}</p>
              </div>
            ))}
          </div>
        ))}
      </section>
      {preview.changedInScore.map(({ part, text }) => (
        <fieldset key={part} className="bold-move-keep">
          <legend>
            You changed its {PART_NAME[part].toLowerCase()} in Score after the last move{' '}
            <Mark mark={mark(part, '')} />
          </legend>
          {([false, true] as const).map((keep) => (
            <label key={String(keep)} className="bold-move-tick">
              <input
                type="radio"
                name={`move-keep-${part}`}
                checked={choices.keep.includes(part) === keep}
                onChange={() => onKeep(part, keep)}
              />
              {keep ? 'Keep the one in Score' : 'Take the one from Hermes'}
            </label>
          ))}
          <details>
            <summary>The one in Score</summary>
            <Text text={text} label={`${PART_NAME[part]} in Score`} />
          </details>
        </fieldset>
      ))}
      <section aria-labelledby="move-comes" className="bold-move-comes">
        <h4 id="move-comes">Comes along</h4>
        {comes.length === 0 && <p>Nothing. Its chats in Score stay.</p>}
        {comes.map(({ part, items }) => (
          <ComingPart
            key={part}
            part={part}
            items={items.filter(({ result }) => result !== 'left')}
            choices={choices}
            changes={changes}
            onTick={onTick}
          />
        ))}
        {nothing.length > 0 && (
          <p className="muted">
            Nothing found in Hermes: {nothing.map(({ part }) => PART_NAME[part]).join(', ')}.
          </p>
        )}
      </section>
    </>
  )
}

function ComingPart({
  part,
  items,
  choices,
  changes,
  onTick,
}: {
  part: CopyPart
  items: readonly CopyItem[]
  choices: Choices
  changes: Changes
  onTick: (part: CopyPart, id: string, on: boolean) => void
}) {
  const ticks = hasTicks(part) ? part : null
  const on = ticks ? items.filter((item) => isTicked(ticks, item, choices)).length : items.length
  const changed = items.filter(({ result }) => result === 'changed')
  const marked = items.some(({ id }) => changes.marks.has(keyOf(part, id)))
  return (
    <div className="bold-move-part" data-part={part}>
      <details open={marked || undefined}>
        <summary>
          <b>{PART_NAME[part]}</b>
          <span className="muted">
            {ticks ? `${on} of ${items.length}` : items.length > 1 ? items.length : ''}
            {part === 'jobs' && ' · they come turned off'}
          </span>
          <span className="bold-move-state">
            {on === 0 ? 'none ticked' : changed.length > 0 ? 'changed' : 'comes along'}
          </span>
        </summary>
        <ul>
          {items.map((item) => {
            const mark = changes.marks.get(keyOf(part, item.id))
            return (
              <li key={item.id}>
                {ticks ? (
                  <label className="bold-move-tick">
                    <input
                      type="checkbox"
                      checked={isTicked(ticks, item, choices)}
                      onChange={(event) => onTick(part, item.id, event.target.checked)}
                    />
                    <span>
                      {item.label} <Mark mark={mark} />
                    </span>
                  </label>
                ) : (
                  <span className="bold-move-label">
                    {item.label} <Mark mark={mark} />
                  </span>
                )}
                <Words item={item} />
              </li>
            )
          })}
        </ul>
      </details>
      {changed.length > 0 && (
        <ul className="bold-move-why" aria-label={`${PART_NAME[part]}: what changes`}>
          {changed.map(({ id, label, why }) => (
            <li key={id}>
              {label !== PART_NAME[part] && <b>{label}</b>} {why}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function byReason(items: readonly CopyItem[]): [string, CopyItem[]][] {
  const groups = new Map<string, CopyItem[]>()
  for (const item of items) {
    const why = item.why ?? ''
    groups.set(why, [...(groups.get(why) ?? []), item])
  }
  return [...groups]
}

/** Something that stays: its name, and its text behind it when it has one. */
function Name({ item }: { item: CopyItem }) {
  if (item.text === null && item.bytes === 0) return <span>{item.label}</span>
  if (item.text === '') return <span>{item.label}</span>
  return (
    <details>
      <summary>{item.label}</summary>
      <Words item={item} />
    </details>
  )
}

function Words({ item: { text, bytes, label } }: { item: CopyItem }) {
  if (text === null)
    return bytes === 0 ? null : (
      <p className="small muted">This text is too long to show here ({sizeOf(bytes)}).</p>
    )
  return text === '' ? null : <Text text={text} label={label} />
}

/** The agent's words as they are: never as markdown. */
const Text = ({ text, label }: { text: string; label: string }) => (
  <pre tabIndex={0} aria-label={`Text of ${label}`}>
    {text}
  </pre>
)

const Mark = ({ mark }: { mark: keyof typeof MARK | undefined }) =>
  mark ? <span className="bold-move-mark">{MARK[mark]}</span> : null
