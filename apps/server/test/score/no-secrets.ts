import { mcpSecrets } from '../../src/domain/mcp-servers/store.ts'

const sealer = () => {
  throw new Error('No secret here')
}
/** For tests in which no connector has a token or a sign-in: whoever opens one anyway fails. */
export const noSecrets = { sealer, secrets: mcpSecrets(sealer) }
