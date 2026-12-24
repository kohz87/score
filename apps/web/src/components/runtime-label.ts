import { PAST_PROGRAMS, type Runtime } from '@score/contract'

const labels: Record<Runtime, string> = {
  hermes: 'Hermes',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  ...PAST_PROGRAMS,
  opencode: 'OpenCode',
  score: 'Score',
}

/** The runtime's name for a badge, or null for Hermes agents (the default, shown as nothing). */
export function runtimeLabel(runtime: Runtime | undefined): string | null {
  return runtime && runtime !== 'hermes' ? labels[runtime] : null
}
