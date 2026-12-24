import { isPastProgram, type CodingRuntime } from '@score/contract'

// Under which vendor and names the price list has a coding agent's model (RT.U1-36).

/** The vendor's name in the price list. A program of the past ran models of several. */
export function vendorOf(runtime: CodingRuntime, model: string): string | null {
  if (runtime === 'claude-code') return 'anthropic'
  if (runtime === 'codex') return 'openai'
  if (!isPastProgram(runtime)) return null
  return model.startsWith('claude-') ? 'anthropic' : model.startsWith('gpt-') ? 'openai' : 'google'
}

/** The names a price may stand under: as said, without "[1m]", without its date, and without the effort a program of the past added. */
export function priceNames(runtime: CodingRuntime, model: string): string[] {
  const plain = model.replace(/\[\w+\]$/, '')
  const undated = plain.replace(/-\d{8}$/, '')
  const name = isPastProgram(runtime) ? undated.replace(/-(?:low|medium|high)$/, '') : undated
  return [...new Set([model, plain, undated, name])].filter(Boolean)
}
