import type { AgentQuestion, AgentSummary, Job } from '@score/contract'
import type { ReactNode } from 'react'
import { QuestionCard } from './QuestionCard.tsx'

export function RoomQuestions({
  questions,
  jobs,
  agents,
  foot,
}: {
  questions: AgentQuestion[]
  jobs: Job[]
  agents: AgentSummary[]
  /** What stands under each card. */
  foot?: (questionId: string) => ReactNode
}) {
  return (
    <>
      {questions.map((question) => (
        <QuestionCard
          key={question.id}
          question={question}
          agent={agents.find((item) => item.id === question.agentId)}
          jobTitle={jobs.find((item) => item.id === question.jobId)?.title}
          foot={foot?.(question.id)}
        />
      ))}
    </>
  )
}
