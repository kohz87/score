import type { AgentSummary, CodeFolderAgents } from '@score/contract'
import { useState } from 'react'
import { canTalkTo } from '../../bold-agents.ts'
import { remember, remembered } from '../code-links.ts'
import { useFolderAgents } from '../code-queries.ts'
import { partsOfKey, type FolderKey } from '../tabs-model.ts'

export type Offered = CodeFolderAgents['agents'][number] & { agent: AgentSummary }

/** The one who was asked last here; else whose folder it is; else the first that may change files. */
export function firstOf(offered: readonly Offered[], ref: string, last: string | null) {
  return (
    offered.find(({ agentId }) => agentId === last) ??
    offered.find(({ agentId }) => ref === `agent:${agentId}`) ??
    offered.find(({ can }) => can === 'write') ??
    offered[0]
  )
}

/** Whom one can ask in this folder, and who it is now. */
export function useAsked(folder: FolderKey, agents: readonly AgentSummary[], on: boolean) {
  const { ref } = partsOfKey(folder)
  const query = useFolderAgents(ref, on)
  const [last, setLast] = useState(() => remembered(`agent.${ref}`))
  /** Words that another agent is given as soon as its chat is there. */
  const [passed, setPassed] = useState<{ agentId: string; words: string } | null>(null)
  const offered = (query.data ?? []).flatMap((one): Offered[] => {
    const agent = agents.find(({ id }) => id === one.agentId)
    return agent && canTalkTo(agent) ? [{ ...one, agent }] : []
  })
  const choose = (agentId: string) => {
    setLast(agentId)
    remember(`agent.${ref}`, agentId)
  }
  return {
    offered,
    one: firstOf(offered, ref, last),
    query,
    choose,
    passed,
    pass(agentId: string, words: string) {
      choose(agentId)
      setPassed({ agentId, words })
    },
    taken: () => setPassed(null),
  }
}
export type Asked = ReturnType<typeof useAsked>
