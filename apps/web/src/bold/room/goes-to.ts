import { mentionsIn, type AgentSummary } from '@score/contract'

/** Whom a message that is being written goes to: those named in it too, as the server reads them, and else the chat's own. */
export function goesTo(
  { text, to, subject }: { text: string; to: string[]; subject: string | null },
  agents: readonly AgentSummary[],
): { to: string[]; subjectId: string | null } {
  const { mentions } = mentionsIn(text, new Set(agents.map(({ id }) => id)))
  const all = [...new Set([...to, ...mentions])]
  return { to: all, subjectId: all[0] ?? subject }
}
