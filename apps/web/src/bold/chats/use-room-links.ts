import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { orchestrationsQuery } from '../../routes/orchestrations/orchestration-queries.ts'
import { workflowRunsQuery } from '../../routes/workflows/workflow-queries.ts'
import type { SideMode } from '../bold-room-types.ts'
import { chatForRun, runIdOf } from './chat-model.ts'
import type { useChatLists } from './chat-queries.ts'

/**
 * The room's old addresses: `?note=`, `?library=` and `?run=` move to their new homes, `?jobs=` opens Info on the
 * topics. Returns how many times Info was asked to land on its topics.
 */
export function useRoomLinks({
  chatLists,
  directMode,
  phone,
  setMode,
  setPanelShut,
  setSheetOpen,
}: {
  chatLists: ReturnType<typeof useChatLists>
  directMode: boolean
  phone: boolean
  setMode: (mode: SideMode) => void
  setPanelShut: (shut: boolean) => void
  setSheetOpen: (open: boolean) => void
}): number {
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  // 3.22.0: the side panel is chat info only. The old Library, Runs and Thread addresses open their new homes.
  const notePath = params.get('note')
  const libraryOpen = params.get('library') === '1'
  const runId = params.get('run')
  // A run link names the run by its brief (3.29.0 gate): the run lists turn it into the run's own id.
  const orchestrations = useStreamQuery(orchestrationsQuery).data
  const workflowRuns = useStreamQuery(workflowRunsQuery).data

  // Old addresses redirect (3.22.0): a note or the Library opens on the Knowledge page, a run on the Workflows page.
  useEffect(() => {
    if (notePath !== null || libraryOpen) {
      const target = new URLSearchParams()
      if (notePath) target.set('note', notePath)
      void navigate(`/b/knowledge${target.size ? `?${target}` : ''}`, { replace: true })
    } else if (runId) {
      // Wait for the chats' jobs: a run that belongs to a chat opens there, otherwise on the Workflows page.
      if (!chatLists.ready || !chatLists.jobsSettled) return
      // The link names the run by its brief; the chat's job names it by its own id (3.29.0 gate).
      if (!orchestrations || !workflowRuns) return
      const chat = chatForRun(
        chatLists,
        chatLists.jobsByRoom,
        runIdOf(runId, [...orchestrations, ...workflowRuns]),
      )
      // 3.23.0: a run that belongs to a chat lands on its topic with the Graph tab open (a one-to-one has no graph).
      void navigate(
        chat
          ? chat.startsWith('/b?with=')
            ? chat
            : `${chat}&work=graph`
          : `/b/workflows?run=${encodeURIComponent(runId)}`,
        { replace: true },
      )
    }
  }, [chatLists, libraryOpen, navigate, notePath, orchestrations, runId, workflowRuns])

  // 3.24.0: the All topics screen is gone. An old `?jobs=1` link opens the chat with Info on its Topics.
  const jobsLink = params.get('jobs') === '1' || params.get('jobs') === 'open'
  // `?jobs=open` (the job bar's "+N more open") lands on Info's Open jobs; `?jobs=1` on Past jobs.
  const jobsLandOnOpen = params.get('jobs') === 'open'
  const [topicsLanding, setTopicsLanding] = useState(0)
  useEffect(() => {
    if (!jobsLink || directMode) return
    // Not cancelled by the cleanup: the replace below re-runs this effect, and the focus is still wanted.
    requestAnimationFrame(() => {
      const next = new URLSearchParams(params)
      next.delete('jobs')
      setTopicsLanding((count) => count + 1)
      setMode('info')
      setPanelShut(false)
      if (phone) setSheetOpen(true)
      setParams(next, { replace: true, state: location.state })
      requestAnimationFrame(() => {
        const heading =
          (jobsLandOnOpen ? document.getElementById('chat-info-open-jobs') : null) ??
          document.getElementById('chat-info-topics')
        heading?.scrollIntoView?.({ block: 'start' })
        heading?.focus()
      })
    })
  }, [
    directMode,
    jobsLandOnOpen,
    jobsLink,
    location.state,
    params,
    phone,
    setMode,
    setPanelShut,
    setParams,
    setSheetOpen,
  ])

  return topicsLanding
}
