import { ApiError } from '../data/api.ts'
import { providerProblem } from './providers/provider-errors.ts'

// One sentence for a refused setting of a Score agent or a connector (contract section 24). The words about the security
// password are those of the key panel; everything else is the server's own sentence, which names the rule.

export type SettingProblem = {
  text: string
  /** The refusal is about the password field. */
  password?: true
  /** Only the page of the security password helps. */
  setPassword?: true
}

const ABOUT_PASSWORD: readonly string[] = [
  'password_not_set',
  'wrong_password',
  'password_changed',
  'too_many_attempts',
]

export function settingProblem(error: unknown, gone: string): SettingProblem {
  if (!(error instanceof ApiError)) return { text: 'Score didn’t answer. Try again.' }
  if (ABOUT_PASSWORD.includes(error.code)) {
    const { text, setPassword } = providerProblem(error, 'key')
    return { text, password: true, ...(setPassword ? { setPassword } : {}) }
  }
  if (error.code === 'not_paired')
    return { text: 'Pair this browser using the link in the server terminal first.' }
  if (error.code === 'not_found') return { text: gone }
  if (error.code === 'agent_busy')
    return { text: 'This agent is working. Try again when it is done.' }
  return { text: error.message || 'That didn’t work. Try again.' }
}
