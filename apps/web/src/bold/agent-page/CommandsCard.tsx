import { isPhone, type CodingAgent, type CodingBox } from '@score/contract'
import { useMediaQuery } from '../../data/use-media.ts'
import { useCodingPatch } from '../../routes/team/coding-agent-queries.ts'
import './place.css'
import './commands-card.css'

const NAMES = {
  box: 'In a closed box, without asking',
  computer: 'On this computer, asks each time',
} as const
const SAYS = {
  box: 'It can change its project folder. It can’t reach your other files, other programs or the internet.',
  computer: 'Runs as you, with your files and the internet.',
} as const

/** "Commands" of a Claude Code agent on Workspace write (decision 266). A choice counts from its next turn. */
export function CommandsCard({
  coding,
  box,
  onChanged,
}: {
  coding: CodingAgent
  box: CodingBox
  onChanged: () => void
}) {
  const small = useMediaQuery('(max-width: 860px)')
  const phone = small || isPhone(navigator.userAgent)
  const save = useCodingPatch(coding, onChanged, () => undefined)
  const sent = save.isPending ? (save.variables as { box: boolean }).box : box.on
  const chosen = sent ? 'box' : 'computer'
  const says = (kind: keyof typeof NAMES) =>
    kind === 'box' && box.problem
      ? { text: box.problem, warn: true }
      : { text: SAYS[kind], warn: undefined }
  return (
    <section
      className="team-card bold-box-card"
      data-protected="flex"
      id="agent-commands"
      aria-labelledby="coding-commands"
    >
      <h2 id="coding-commands">Commands</h2>
      {phone ? (
        <>
          <p className="team-model-name">{NAMES[chosen]}</p>
          <p className="bold-box-says" data-warn={says(chosen).warn}>
            {says(chosen).text}
          </p>
          <p className="team-muted">You can change this on a computer.</p>
        </>
      ) : (
        <div role="radiogroup" aria-labelledby="coding-commands" className="bold-place-choices">
          {(['box', 'computer'] as const).map((kind) => (
            <label key={kind} className="bold-place-choice" data-on={kind === chosen || undefined}>
              <input
                type="radio"
                name="coding-commands"
                checked={kind === chosen}
                disabled={save.isPending}
                onChange={() => save.mutate({ box: kind === 'box' })}
              />
              <span>
                <b>{NAMES[kind]}</b>
                <span className="small" data-warn={says(kind).warn}>
                  {says(kind).text}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      {save.error && <p role="alert">{save.error.message}</p>}
    </section>
  )
}
