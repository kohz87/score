import { sign } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { agentsYesBytes, type AgentsYes } from '../../../src/phone/proofs.ts'
import { newKey } from '../../phone/made-up-phone.ts'

// Makes agents.json, the worked examples of Resume and another model in docs/APP-API.md:
// node apps/server/test/fixtures/phone/make-agents.ts. The private key isn’t kept.
const key = newKey()
const phoneId = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
const seen = '2026-12-27T08:15:30.123Z'
const examples: AgentsYes[] = [
  { act: 'resume_all', seen },
  { act: 'resume', agentId: 'builder', seen },
  {
    ...{ act: 'model', agentId: 'builder', seen },
    from: { providerId: 'one', model: 'café-large' },
    to: { providerId: 'other', model: 'vendor/small:free' },
  },
]
const all = examples.map((yes) => {
  const bytes = agentsYesBytes(phoneId, yes)
  const signature = sign('sha256', bytes, { key: key.privateKey, dsaEncoding: 'der' })
  return { yes, bytes: bytes.toString('hex'), signature: signature.toString('base64url') }
})
writeFileSync(
  new URL('agents.json', import.meta.url),
  JSON.stringify({ phoneId, approvalKey: key.spki.toString('base64url'), all }, null, 2) + '\n',
)
