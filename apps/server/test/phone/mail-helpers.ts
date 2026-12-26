import { AppWaitingSchema, type AppApproval } from '@score/contract'
import { madeUpCode } from '../../src/fake/connector-services.ts'
import { PASSWORD, say, until, type Chat, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// A whole Score with a linked phone and an agent that may move mails of the made-up Gmail to the trash (decision 228).

const HERE = 'http://127.0.0.1:8740'
/** Signs in at the made-up Google and gives Gmail to the agent. `trash`: whether Score asks before it moves something. */
export async function giveGmail(
  { api, server: { app } }: Joined,
  agentId: string,
  trash: 'ask' | 'run',
) {
  // A sign-in comes back to the browser that started it, so here it has an address and a session.
  const headers: Record<string, string> = { 'x-score-client': 'web', origin: HERE }
  const post = async (url: string, payload: object) => {
    const answer = await app.inject({ method: 'POST', url, headers, payload })
    if (answer.statusCode >= 300) throw new Error(`${url} -> ${answer.statusCode} ${answer.body}`)
    return answer
  }
  const paired = await post('/api/session/pair', { token: app.pairing.createToken() })
  headers['cookie'] = paired.headers['set-cookie']!.toString().split(';')[0]!
  const started = await post('/api/mcp-sign-ins/google', {
    ...{ rights: ['gmail.read'], password: PASSWORD },
    ...{ clientId: 'made-up.apps.example', clientSecret: 'made-up-client-secret-1' },
  })
  const { address } = started.json<{ address: string }>()
  await post('/api/mcp-sign-ins/finish', {
    ...{ state: new URL(address).searchParams.get('state'), code: madeUpCode(address) },
    iss: new URL(address).origin,
  })
  await api('PUT', '/api/mcp-servers/gmail/agents', { agentIds: [agentId] })
  type Server = { id: string; tools: { name: string; digest: string }[] }
  const { items } = await api<{ items: Server[] }>('GET', '/api/mcp-servers')
  const { tools } = items.find(({ id }) => id === 'gmail')!
  for (const [name, level] of [['search_threads', 'run'], ['trash_thread', trash]] as const) {
    const { digest } = tools.find((tool) => tool.name === name)!
    await api('PUT', `/api/mcp-servers/gmail/tools/${name}`, {
      ...{ level, digest, ...(level === 'run' ? { password: PASSWORD } : {}) },
    })
  } // prettier-ignore
}

export async function mailWorld(trash: 'ask' | 'run') {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const { id, chat } = await addWorker(score)
  await giveGmail(score, id, trash)
  /** The card that waits now, as the phone gets it. */
  const card = async (after?: string): Promise<AppApproval> => {
    for (let i = 0; ; i++) {
      const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
      const found = items.find((one) => one.kind === 'approval' && one.id !== after)
      if (found?.kind === 'approval') return found
      if (i > 400) throw new Error('No card came')
      await new Promise((done) => setTimeout(done, 10))
    }
  }
  const press = (one: AppApproval, body: object) =>
    phone.ask('POST', `/waiting/approvals/${one.id}`, body)
  const clean = (words: string, to: Chat = chat) => say(score, to, words)
  return { score, phone, id, chat, card, press, clean, until }
}
