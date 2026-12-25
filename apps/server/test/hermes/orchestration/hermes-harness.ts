import { attachFakeLead, type FakeLeadOptions } from '../../../src/hermes/fake/fake-lead.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'
import { harness, type Harness } from '../../orchestration/harness.ts'

/** The harness of the jobs' tests with a team in the test Hermes. */
export type HermesHarness = Omit<Harness, 'port' | 'engine' | 'leadWith'> & { port: FakePort }

export async function hermesHarness(
  options: Omit<NonNullable<Parameters<typeof harness>[0]>, 'lead' | 'team' | 'reply'> & {
    lead?: FakeLeadOptions
  } = {},
): Promise<HermesHarness> {
  const { lead, ...others } = options
  let port!: FakePort
  const h = await harness({
    ...others,
    team({ db, scheduler }) {
      port = new FakePort(1, { db, scheduler }, false, () => ({
        text: 'The step is done.',
        tools: [],
      }))
      return { port: port as never, engine: undefined as never }
    },
  })
  attachFakeLead(port, h.orch, lead)
  return { ...h, port }
}
