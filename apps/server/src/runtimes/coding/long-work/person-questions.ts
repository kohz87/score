import { randomUUID } from 'node:crypto'
import {
  closeRunQuestions,
  requestRunQuestion,
  settleRunQuestion,
} from '../../../domain/questions.ts'
import type { Ingest } from '../../../hub/ingest.ts'

export interface Asked {
  agentId: string
  runId: string
  question: string
  options: readonly string[]
}
export interface OpenQuestion {
  /** One of the options; null: the turn is being stopped, or it was taken back. */
  answer: Promise<string | null>
  withdraw(): void
}

/** What Score itself asks about a long turn: a card in its chat, on which nothing but the person's press counts (LW-2). */
export class PersonQuestions {
  private readonly open = new Map<
    string,
    { runId: string; end: (answer: string | null) => void; close: () => void }
  >()

  constructor(
    private readonly deps: {
      ingest: Pick<Ingest, 'submit'>
      onError?: ((error: unknown) => void) | undefined
    },
  ) {}

  /** One at a time for each turn. What an earlier Score asked about it is closed. */
  ask({ agentId, runId, question, options }: Asked): OpenQuestion {
    const promptId = randomUUID()
    const { ingest, onError } = this.deps
    const submit = (what: string, apply: Parameters<Ingest['submit']>[0]['apply']) =>
      ingest.submit({
        ...{ source: `coding:${agentId}`, identity: `long:${runId}:${promptId}:${what}` },
        apply,
      })
    let end: (answer: string | null) => void = () => undefined
    const answer = new Promise<string | null>((resolve) => {
      end = (value) => {
        this.open.delete(promptId)
        resolve(value)
      }
    })
    const close = () => {
      end(null)
      submit('gone', ({ sqlite, now }) => settleRunQuestion(sqlite, runId, promptId, now)).catch(
        (error: unknown) => onError?.(error),
      )
    }
    this.open.set(promptId, { runId, end, close })
    const about = { profile: agentId, runId, promptId, question, options: [...options] }
    submit('ask', ({ sqlite, now }) => [
      ...closeRunQuestions(sqlite, runId, now),
      ...requestRunQuestion(
        sqlite,
        { ...about, generation: null, multiSelect: false, expiresAt: null },
        now,
      ),
    ]).catch((error: unknown) => {
      onError?.(error)
      // No card, so nobody can answer.
      end(null)
    })
    return {
      answer,
      withdraw: () => {
        if (this.open.has(promptId)) close()
      },
    }
  }

  /** The person's answer; `applied` only while this very question waits here. */
  answered(req: { runId: string; promptId: string; answer: string }): 'applied' | 'not_pending' {
    const waits = this.open.get(req.promptId)
    if (waits?.runId !== req.runId) return 'not_pending'
    waits.end(req.answer)
    return 'applied'
  }

  /** The turn is over, or is being stopped. `later`: Score ends, and asks again when it is back, so the card stays. */
  stop(runId: string, later = false): void {
    for (const one of [...this.open.values()])
      if (one.runId === runId) {
        if (later) one.end(null)
        else one.close()
      }
  }
}
