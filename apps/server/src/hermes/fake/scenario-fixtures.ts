import type { RunSummary } from '@score/contract'
import type { HermesPort } from '../port.ts'

export function fakeStatus(servedProfiles: string[]): ReturnType<HermesPort['status']> {
  return {
    hermes: {
      version: null,
      reachable: true,
      apiServer: true,
      capabilities: [],
      servedProfiles,
    },
    bridge: { producers: 0, lastSeenAt: null, isolation: 'unknown' },
    compatibility: { fingerprint: 'fake', tested: true, disabled: [] },
    agentIsolation: 'same_user',
    degraded: [],
  }
}

export function exampleRun(agentId: string, id: string, at: string): RunSummary {
  return {
    id,
    agentId,
    origin: 'score',
    status: 'queued',
    startedAt: at,
    endedAt: null,
    model: 'fake-model',
    toolsUsed: [],
    tokens: null,
    costUsd: null,
    refs: [],
    gaps: [],
  }
}

export const scenarioDuration = 180000
