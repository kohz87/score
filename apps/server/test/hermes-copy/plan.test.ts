import {
  CopyItemSchema,
  CopyPartSchema,
  HermesCopyTargetSchema,
  type HermesCopyTarget,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { notCopied } from '../../src/domain/hermes-copy/map-job.ts'
import { COPY_LIMITS, splitNote } from '../../src/domain/hermes-copy/plan-notes.ts'
import { joinedText } from '../../src/domain/hermes-copy/plan-texts.ts'
import { planCopy } from '../../src/domain/hermes-copy/plan.ts'
import { soulHash } from '../../src/domain/hermes-copy/standard-texts.ts'
import { addRow, deleteRowsOf, rowsOf } from '../../src/domain/score-agents/memory-rows.ts'
import { factOf } from '../../src/knowledge/memory/lines.ts'
import { parseSkill } from '../../src/domain/skills/parse.ts'
import '../db-helpers.ts'
import { migrated, NOW } from '../engines/engines-helpers.ts'
import { shapedKey } from '../helpers/made-up-keys.ts'
import { anyValues, foundOf, haveOf, jobOf, PROVIDERS, skillOf, taskOf } from './copy-helpers.ts'

const target = fc.constantFrom(...HermesCopyTargetSchema.options)
const bare = (text: string) => text.replace(/[\s\p{Cc}\p{Cs}\uFFFD]/gu, '')

test('nothing that was found gets lost without a word', () => {
  fc.assert(
    fc.property(anyValues, target, fc.boolean(), (values, to, last) => {
      const plan = planCopy(foundOf(values), to, haveOf({ last, providers: PROVIDERS }))
      const { parts, profile } = plan
      const { texts, model, notes, skills, jobs, tasks, extras } = values
      const some = (text: string | null) => (text?.trim() ? 1 : 0)
      const count = Object.fromEntries(
        CopyPartSchema.options.map((part) => [part, parts[part].items.length]),
      )
      const long = texts.role.trim().length > 200
      expect(count).toEqual({
        role: some(texts.role),
        persona: some(texts.soul),
        instructions: long || some(texts.agents) ? 1 : 0,
        model: model ? 1 + model.fallbacks.length : 0,
        ...{ notes: notes.length, skills: skills.length, jobs: jobs.length, tasks: tasks.length },
        approvals: extras.approvals.length,
        tools: extras.tools.length,
        channels: extras.channels.length,
        sessions: extras.outsideSessions ? 1 : 0,
      })
      expect(parts.sessions.failed === null).toBe(extras.outsideSessions !== null)
      for (const part of CopyPartSchema.options) {
        const { items } = parts[part]
        for (const item of items) CopyItemSchema.parse(item)
        expect(new Set(items.map(({ id }) => id)).size).toBe(items.length)
      }

      // The texts of what is written hold every character of what was found.
      expect(bare(profile.role + profile.instructions)).toBe(
        bare(texts.role + (texts.agents ?? '')),
      )
      expect(bare(profile.persona)).toBe(bare(texts.soul ?? ''))
      expect(profile.role.length).toBeLessThanOrEqual(200)
      const took = (part: 'notes' | 'skills' | 'jobs' | 'tasks') =>
        parts[part].items.filter(({ result }) => result !== 'left').map(({ id }) => id)
      for (const part of ['notes', 'skills', 'jobs', 'tasks'] as const)
        expect(plan[part].map(({ id }) => id)).toEqual(took(part))
      for (const { id, texts: made } of plan.notes)
        expect(bare(made.join(''))).toBe(
          bare(parts.notes.items.find((item) => item.id === id)!.text!),
        )
    }),
    { numRuns: 150 },
  )
})

test('a copy never carries a right', () => {
  fc.assert(
    fc.property(anyValues, target, (values, to) => {
      const { profile } = planCopy(foundOf(values), to, haveOf({ providers: PROVIDERS }))
      expect(Object.keys(profile).sort()).toEqual(
        [
          ...['role', 'persona', 'instructions', 'model', 'codexModel', 'fallbacks'],
          ...['sandbox', 'network', 'screen', 'servers', 'grants'],
        ].sort(),
      )
      expect(profile).toMatchObject({
        ...{ sandbox: 'docker', network: false, screen: false, servers: [], grants: [] },
      })
    }),
    { numRuns: 50 },
  )
})

/** A key, also one that is broken up by a character nobody sees, and notes of nothing but such characters. */
const hardNotes = fc.array(
  fc.record({
    about: fc.constant('work' as const),
    text: fc.oneof(
      shapedKey,
      shapedKey.map((key) => `${key.slice(0, 12)}\u200B${key.slice(12)}`),
      fc.constantFrom('', '\u200B \u2060', 'a\0b', '\uD800x'),
    ),
  }),
  { maxLength: 3 },
)

test('every planned note and skill is one that Score takes, all of them together', () => {
  const { sqlite } = migrated()
  fc.assert(
    fc.property(anyValues, hardNotes, ({ notes: easy, skills }, hard) => {
      const notes = [...hard, ...easy]
      deleteRowsOf(sqlite, 'lead')
      const plan = planCopy(foundOf({ notes, skills }), 'score', haveOf())
      for (const { about, texts } of plan.notes)
        for (const text of texts)
          // As a move writes them: the same fact once.
          if (!rowsOf(sqlite, 'lead').some((row) => factOf(row.text) === factOf(text)))
            addRow(sqlite, { agentId: 'lead', about, text }, NOW)
      expect(rowsOf(sqlite, 'lead').map(({ text }) => factOf(text))).toEqual([
        ...new Set(plan.notes.flatMap(({ texts }) => texts.map(factOf))),
      ])
      const byName = new Map<string, string>()
      for (const { skill } of plan.skills) {
        expect(parseSkill(skill.files)).toMatchObject({ ok: true, name: skill.name })
        expect(byName.get(skill.name) ?? skill.digest).toBe(skill.digest)
        byName.set(skill.name, skill.digest)
      }
      // A second look finds the same notes and skills in Score and makes nothing twice.
      const again = planCopy(
        foundOf({ notes, skills }),
        'score',
        haveOf({
          notes: rowsOf(sqlite, 'lead').map(({ text }) => factOf(text)),
          skills: [...byName].map(([name, digest]) => ({ name, digest })),
        }),
      )
      expect(new Set(again.skills.map(({ skill }) => skill.name))).toEqual(new Set(byName.keys()))
      expect(again.notes).toEqual(plan.notes)
    }),
    { numRuns: 60 },
  )
})

test('the suggested model, or the reason, for every sign-in, target and provider', () => {
  for (const signIn of ['key', 'chatgpt', 'other'] as const)
    for (const to of HermesCopyTargetSchema.options as HermesCopyTarget[])
      for (const provider of ['anthropic', 'openrouter', 'openai-codex', 'elsewhere'])
        for (const hasKey of [true, false, null])
          for (const codexModels of [['example-large'], [], null]) {
            const providers =
              hasKey === null ? [] : PROVIDERS.map((one) => ({ ...one, hasKey: hasKey }))
            const plan = planCopy(
              foundOf({ model: { provider, model: 'example-large', fallbacks: [], signIn } }),
              to,
              haveOf({ providers, codexModels }),
            )
            const id = { anthropic: 'claude', openrouter: 'router' }[provider]
            const fits = to === 'score' && signIn !== 'chatgpt' && hasKey === true && id
            const offered = to === 'codex' && codexModels?.length === 1
            expect(plan.profile.model).toEqual(
              fits ? { providerId: id, model: 'example-large' } : null,
            )
            expect(plan.profile.codexModel).toBe(offered ? 'example-large' : null)
            expect(plan.signIn).toBe(signIn)
            const [item] = plan.parts.model.items
            expect(item!.result).toBe(fits || offered ? 'copied' : 'left')
            if (to === 'score' && !fits) expect(item!.why).toMatch(/Pick a model\.$/)
          }
})

test('a provider at another address is not taken for the one Hermes uses', () => {
  const providers = [
    { ...PROVIDERS[0], origin: 'https://proxy.example' },
    { ...PROVIDERS[1], origin: 'https://api.anthropic.com' },
  ]
  const model = { provider: 'anthropic', model: 'm', fallbacks: [], signIn: 'key' as const }
  expect(planCopy(foundOf({ model }), 'score', haveOf({ providers })).profile.model).toBeNull()
})

test('spare models: those that map, each once, three at most', () => {
  const at = (model: string, provider = 'anthropic') => ({ provider, model })
  const model = {
    ...{ ...at('main'), signIn: 'key' as const },
    fallbacks: [at('main'), at('a'), at('a'), at('x', 'elsewhere'), at('b'), at('c'), at('d')],
  }
  const plan = planCopy(foundOf({ model }), 'score', haveOf({ providers: PROVIDERS }))
  expect(plan.profile.fallbacks.map((one) => one.model)).toEqual(['a', 'b', 'c'])
  const left = plan.parts.model.items.filter(({ result }) => result === 'left')
  expect(left.map(({ why }) => why)).toEqual([
    'The agent has this model already.',
    'The agent has this model already.',
    'Score has no key for elsewhere.',
    'An agent has at most 3 spare models.',
  ])
})

test('Hermes’ standard text stays there; one changed letter makes it the person’s', () => {
  const known = ['You are a made-up agent.\nBe kind.', 'An older made-up text.']
  const standardSouls = new Set(known.map(soulHash))
  const persona = (soul: string) =>
    planCopy(
      foundOf({ texts: { role: '', soul, agents: null } }),
      'score',
      haveOf({ standardSouls }),
    )
  for (const text of known)
    for (const same of [text, text.replaceAll('\n', '\r\n'), `${text}\n\n`]) {
      const plan = persona(same)
      expect(plan.profile.persona).toBe('')
      expect(plan.parts.persona.items).toMatchObject([
        { result: 'left', why: 'Hermes’ standard text.', text: same },
      ])
    }
  const own = persona(known[0]!.replace('kind', 'kinder'))
  expect(own.profile.persona).toContain('kinder')
  expect(own.parts.persona.items[0]!.result).toBe('copied')
})

test('the rest of a long description is on top of Instructions', () => {
  const role = 'word '.repeat(60).trim()
  const { profile, parts } = planCopy(
    foundOf({ texts: { role, soul: null, agents: 'Mine.' } }),
    'score',
    haveOf(),
  )
  expect(profile.role).toHaveLength(199)
  expect(profile.instructions).toMatch(/^word [^]*word\n\nMine\.$/)
  expect(parts.role.items[0]).toMatchObject({ result: 'changed', text: role })
  expect(parts.instructions.items[0]).toMatchObject({
    result: 'changed',
    text: profile.instructions,
  })
  const emoji = planCopy(
    foundOf({ texts: { role: `x${'😀'.repeat(150)}`, soul: null, agents: null } }),
    'score',
    haveOf(),
  )
  expect(emoji.profile.role.isWellFormed()).toBe(true)
})

test('a text that is too long for the engine blocks the move and is never cut', () => {
  const texts = { role: '', soul: 'é'.repeat(3000), agents: 'a'.repeat(1999) }
  const codex = planCopy(foundOf({ texts }), 'codex', haveOf())
  expect(Buffer.byteLength(joinedText(codex.profile))).toBe(8001)
  expect(codex.blockers).toEqual([
    {
      ...{ kind: 'hermes_part', id: 'instructions' },
      label: expect.stringMatching(/8001 bytes together\. Codex takes 8000/) as string,
    },
  ])
  const fits = { ...texts, agents: 'a'.repeat(1998) }
  expect(planCopy(foundOf({ texts: fits }), 'codex', haveOf()).blockers).toEqual([])
  expect(planCopy(foundOf({ texts }), 'score', haveOf()).blockers).toEqual([])
  const huge = { role: '', soul: null, agents: 'a'.repeat(262_145) }
  expect(planCopy(foundOf({ texts: huge }), 'score', haveOf()).blockers).toMatchObject([
    { kind: 'hermes_part', id: 'instructions' },
  ])
})

test('a long note is split at paragraphs, and one past the room is left', () => {
  const paragraph = `${'word '.repeat(299)}end`
  const text = [paragraph, paragraph.replace('end', 'fin'), 'Last.'].join('\n\n')
  expect(splitNote(text)).toEqual([paragraph, `${paragraph.replace('end', 'fin')}\n\nLast.`])
  expect(splitNote('x'.repeat(4001)).map((part) => part.length)).toEqual([2000, 2000, 1])
  const notes = Array.from({ length: 5 }, (_, n) => ({
    about: 'work' as const,
    text: String(n).repeat(1900),
  }))
  const { parts } = planCopy(
    foundOf({ notes: [...notes, { about: 'person', text: 'Short.' }] }),
    'score',
    haveOf(),
  )
  expect(parts.notes.items.map(({ result }) => result)).toEqual([
    ...['copied', 'copied', 'copied', 'copied', 'left', 'copied'],
  ])
  expect(parts.notes.items[4]!.why).toBe('There is no more room.')
  const many = Array.from({ length: 70 }, (_, n) => ({ about: 'work' as const, text: `Note ${n}` }))
  expect(planCopy(foundOf({ notes: many }), 'score', haveOf()).notes).toHaveLength(
    COPY_LIMITS.entries,
  )
})

test('skills of one name: equal ones are joined, different ones get a number', () => {
  const digestOf = (skill: ReturnType<typeof skillOf>) => {
    const parsed = parseSkill(skill.files)
    if (!parsed.ok) throw new Error(parsed.text)
    return { name: parsed.name, digest: parsed.digest }
  }
  const [one, two, three] = [
    skillOf('notes', 'One'),
    skillOf('notes', 'Two'),
    skillOf('notes', '3'),
  ]
  const plan = (skill: typeof one, have: { name: string; digest: string }[]) => {
    const made = planCopy(foundOf({ skills: [skill] }), 'score', haveOf({ skills: have }))
    return { ...made.skills[0]!.skill, item: made.parts.skills.items[0]! }
  }
  const first = plan(one, [])
  expect(first).toMatchObject({ name: 'notes', item: { result: 'copied', why: null } })
  expect(plan(one, [digestOf(one)])).toMatchObject({ name: 'notes', item: { result: 'copied' } })
  const second = plan(two, [first])
  expect(second).toMatchObject({ name: 'notes-2', item: { result: 'changed' } })
  expect(second.files[0]!.text).toBe(two.files[0]!.text.replace('name: notes', 'name: "notes-2"'))
  expect(plan(three, [first, second]).name).toBe('notes-3')
  // The same skill of a third agent, and of a second move.
  expect(plan(two, [first, second])).toMatchObject({ name: 'notes-2', digest: second.digest })
  const long = 'a'.repeat(64)
  expect(plan(skillOf(long, 'Two'), [digestOf(skillOf(long, 'One'))]).name).toBe(
    `${'a'.repeat(62)}-2`,
  )
  const unnamed = {
    ...skillOf('notes'),
    files: [{ path: 'SKILL.md', text: '---\r\ndescription: Something\r\n---\r\nText' }],
  }
  expect(plan(unnamed, [first]).name).toBe('notes-2')
})

test('work: what is on blocks, what belongs to nobody waits for the last agent', () => {
  const jobs = [jobOf({ id: 'on', enabled: true }), jobOf({ id: 'off' })]
  const tasks = [
    taskOf({ id: '1', status: 'running' }),
    taskOf({ id: '2', assignee: null }),
    taskOf({ id: '3', assignee: 'builder', status: 'running' }),
    taskOf({ id: '4', comments: [{ author: 'lead', at: '', text: '[redacted]' }] }),
  ]
  const plan = (last: boolean) => planCopy(foundOf({ jobs, tasks }), 'score', haveOf({ last }))
  expect(plan(false).blockers.map(({ kind, id }) => [kind, id])).toEqual([
    ['hermes_job', 'on'],
    ['hermes_task', '1'],
  ])
  expect(plan(false).tasks.map(({ id }) => id)).toEqual(['main:4'])
  expect(plan(true).tasks.map(({ id }) => id)).toEqual(['main:2', 'main:4'])
  expect(plan(false).parts.tasks.items.at(-1)).toMatchObject({
    ...{ result: 'changed', why: 'A key was removed from this text.' },
  })
})

test('R7-5e: with nothing in the way, no job or task of the agent is one that Hermes starts now', () => {
  const met = { ready: 0, free: 0 }
  fc.assert(
    fc.property(anyValues, target, fc.boolean(), (values, to, last) => {
      const { blockers } = planCopy(foundOf(values), to, haveOf({ last }))
      const on = values.jobs.filter((job) => job.enabled).length
      const atWork = values.tasks.filter(
        (task) => task.assignee === 'lead' && ['ready', 'running'].includes(task.status),
      )
      const named = (kind: string) => blockers.filter((one) => one.kind === kind).length
      expect(named('hermes_job')).toBe(on)
      expect(named('hermes_task') + named('hermes_ready')).toBe(atWork.length)
      met.ready += named('hermes_ready')
      if (on + atWork.length === 0) met.free += 1
    }),
    { numRuns: 150 },
  )
  expect(Math.min(met.ready, met.free)).toBeGreaterThan(5)
})

test('a file without its key is copied, and one that stays is not: each has its own sentence', () => {
  const skill = {
    ...skillOf('notes', 'Use [redacted].'),
    left: [
      { path: 'SKILL.md', why: 'A key was removed from this text.' },
      { path: 'logo.png', why: 'It isn’t text.' },
    ],
  }
  const plan = planCopy(foundOf({ skills: [skill] }), 'score', haveOf())
  expect(plan.parts.skills.items[0]).toMatchObject({
    result: 'changed',
    why: 'A key was removed from “SKILL.md”. “logo.png” isn’t copied: It isn’t text.',
  })
  // The same of a job and a task, which name it among what they leave behind.
  const said = 'Not copied: its script. A key was removed from this text.'
  expect(notCopied(['script', 'A key was removed from this text.']).join(' ')).toBe(said)
})
