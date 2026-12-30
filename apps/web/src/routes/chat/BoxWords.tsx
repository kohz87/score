import type { Approval } from '@score/contract'
import type { boxWords } from './score-approval-model.ts'
import './box-words.css'

// What only a card about the closed box of an agent's commands says (decision 266).

export function BoxWords({
  box,
  approval: { program },
  agentName,
}: {
  box: NonNullable<ReturnType<typeof boxWords>>
  approval: Approval
  agentName: string
}) {
  return (
    <>
      {program?.words && (
        <p className="score-approval-why" data-protected="any">
          {agentName} says: “{program.words}”
        </p>
      )}
      <div className="score-approval-box" data-protected="flex">
        <p data-protected="any">
          <b>{box.title}</b>
        </p>
        {box.lines.map((line) => (
          <p key={line} data-protected="any">
            {line}
          </p>
        ))}
      </div>
    </>
  )
}

/** The end of one, once the person answered; null: every other end, which the usual chip says. */
export function boxEnd(
  { program, decision, closedReason, delivery }: Approval,
  agentName: string,
): string | null {
  if (!program?.box || decision?.by !== 'you' || closedReason || delivery !== 'applied') return null
  if (decision.choice === 'deny') return `Not approved. ${agentName} goes on without it.`
  return program.box === 'downloads' || decision.choice === 'session'
    ? 'Approved for this job.'
    : 'Approved, this once.'
}
