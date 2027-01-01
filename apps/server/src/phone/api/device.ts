import {
  APP_API,
  APP_TOO_OLD,
  AppAgentsSchema,
  AppDeviceSchema,
  AppHelloSchema,
  AppHomeSchema,
  CONTRACT_VERSION,
  OLDEST_APP,
  PhoneSettingsSchema,
} from '@score/contract'
import { mainAgent } from '../../domain/main-agent/main.ts'
import { HttpError } from '../../errors.ts'
import { snapshot } from '../../hub/snapshot.ts'
import { setSettings } from '../store.ts'
import { asked, phoneIn, signerOfApp, stillAllowed, type Part } from './context.ts'
import { isTimezone } from './quiet.ts'
import { newestResults } from './results.ts'
import { homeScreen } from './screens.ts'
import { waitingOf } from './waiting.ts'

export const deviceRoutes: Part = (app, deps) => {
  const { db, clock, getEpoch } = deps

  app.get('/hello', async (request) => {
    const newest = await deps.newestApp.look(signerOfApp(request))
    const phone = phoneIn(request)
    const build = Number(request.headers['x-score-app'] ?? 0)
    const { asOfSeq, data: epoch } = snapshot(db, getEpoch)
    return AppHelloSchema.parse({
      ...{ api: APP_API, oldestApp: OLDEST_APP, score: String(CONTRACT_VERSION) },
      update: build >= OLDEST_APP ? null : APP_TOO_OLD,
      phone: { id: phone.id, name: phone.name, approves: phone.approvalKey !== null },
      ...{ seq: asOfSeq, epoch, newest },
    })
  })
  app.get('/home', async () => {
    const screen = await homeScreen(deps)
    const working = (await deps.agents()).filter(({ status }) => status === 'working').length
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const main = mainAgent(sqlite)
      return {
        main: main && { agentId: main.agentId, chatId: main.roomId, topicId: main.jobId },
        waiting: waitingOf(sqlite, deps, null).length,
        results: newestResults(sqlite, clock()),
      }
    })
    return AppHomeSchema.parse({ asOfSeq, ...data, working, screen })
  })
  app.get('/agents', async () => {
    const agents = await deps.agents()
    return db.read((sqlite) =>
      AppAgentsSchema.parse({
        items: agents.map(({ style, status, activity, ...agent }) => ({
          ...{ ...agent, ...style, state: status, doing: activity },
          noTasks: deps.whyNoTasks(sqlite, agent.id),
        })),
      }),
    )
  })

  app.get('/device', (request) => {
    const phone = phoneIn(request)
    return AppDeviceSchema.parse({ ...phone, approves: phone.approvalKey !== null })
  })
  app.put('/device/settings', (request) => {
    const settings = asked(PhoneSettingsSchema, request.body)
    if (!isTimezone(settings.quiet.timezone))
      throw new HttpError(400, 'bad_request', 'Score doesn’t know this time zone.')
    const still = stillAllowed(request)
    db.tx((sqlite) => setSettings(sqlite, still(sqlite).id, settings))
    return settings
  })
  // "Remove this phone" on the phone itself. Its key is worthless from here on; its connections end when the answer is on its way.
  app.delete('/device', (request, reply) => {
    const { id } = phoneIn(request)
    deps.unlink(id, stillAllowed(request))
    reply.raw.once('close', () => deps.drop(id))
    return reply.code(204).header('connection', 'close').send()
  })
}
