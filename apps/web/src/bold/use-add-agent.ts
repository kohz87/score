import {
  CodingAgentSchema,
  ScoreAgentCreateSchema,
  type AgentStyle,
  type AgentSummary,
  type CodingPermission,
  type ModelChoice,
} from '@score/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { ApiError, apiFetch } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { readsOutsideWorkspace } from '../routes/team/coding-agent-permissions.ts'
import { useAgentCreateDraft } from '../routes/team/use-agent-create.ts'
import { createScoreAgent, NAME_TAKEN, profileProblem } from './agent-page/profile-queries.ts'
import { firstModel, freeStyle, keepLastModel, lastModel } from './bold-add-agent.ts'
import {
  ENGINES,
  LOCAL_RUNS,
  type AddedAgent,
  type AddProblem,
  type EngineDraft,
  type NewEngine,
  type Runs,
} from './bold-add-agent-types.ts'
import type { FolderPick } from './FolderChoice.tsx'
import { useModelProviders } from './providers/provider-queries.ts'
import { useCodexState } from './providers/sign-in-queries.ts'
import { settingProblem } from './setting-problem.ts'
import { useSecretForm } from './use-secret-form.ts'

/** What every engine is told: who the agent is. Its name is its id. */
type Who = { id: string; name: string; role: string; style: AgentStyle }
type OnAdded = (agent: AddedAgent) => void

/**
 * The one form of Add an agent. What was typed for an engine stays while another is chosen, so nothing is lost by looking
 * around; only a security password goes with its field.
 */
export function useAddAgent(agents: AgentSummary[], withoutHermes: boolean, onAdded: OnAdded) {
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [picked, setStyle] = useState<AgentStyle | null>(null)
  const [chosen, setEngine] = useState<NewEngine>('score')
  const engines = ENGINES.filter(({ ofHermes }) => !withoutHermes || !ofHermes)
  const { value: engine, signsIn = false } =
    engines.find(({ value }) => value === chosen) ?? ENGINES[0]!
  const style = freeStyle(agents, picked)
  const who = { id: name, name, role: role.trim(), style }
  const score = useScoreDraft(who, onAdded)
  const codex = useCodexDraft(who, signsIn, onAdded)
  const hermes = useHermesDraft(who)
  const draft: EngineDraft = { score, codex, hermes }[engine]
  return {
    ...{ agents, engines },
    ...{ name, setName, role, setRole, style, setStyle, engine, setEngine },
    ...{ score, codex, hermes, draft },
    /** The changes of a Hermes profile, once they are shown. */
    preview: draft === hermes ? hermes.create.preview : null,
    // While it is being added it can already be in the list.
    taken: !draft.busy && !draft.askedBefore && agents.some((agent) => agent.id === name),
  }
}
export type AddAgent = ReturnType<typeof useAddAgent>

/** Score's own engine: an endpoint and a model, and a folder of its own unless another is chosen. */
function useScoreDraft({ role, ...who }: Who, onAdded: OnAdded) {
  const client = useQueryClient()
  const providers = useModelProviders()
  const [last] = useState(lastModel)
  const [picked, setModel] = useState<ModelChoice | null>(null)
  const [folder, setFolder] = useState<FolderPick>(undefined)
  // One key per draft: pressing Add again after a lost answer finds the agent that was made.
  const sent = useRef<{ text: string; key: string } | null>(null)
  const model = picked ?? firstModel(providers.data ?? [], last)
  const body = ScoreAgentCreateSchema.safeParse({
    ...who,
    role,
    model: { ...model, model: model.model.trim() },
    ...(folder === undefined ? {} : { workspace: folder?.trim() ?? null }),
  })
  const text = JSON.stringify(body.data)
  const create = useMutation({
    mutationFn: (asked: {
      body: Parameters<typeof createScoreAgent>[0]
      text: string
      key: string
    }) => createScoreAgent(asked.body, asked.key),
    onSuccess: ({ id, name, model: used, workspace, folderProblem }, asked) => {
      for (const queryKey of [['team'], ['chat', 'agents'], ['model-providers']])
        void client.invalidateQueries({ queryKey })
      keepLastModel(used)
      onAdded({
        ...{ id, name, style: asked.body.style },
        ...(workspace === null &&
          folderProblem !== null && {
            trouble: {
              text: `It has no folder yet, so it can’t save files. ${folderProblem}`,
              where: true,
            },
          }),
      })
    },
  })
  const refused = create.error && create.variables?.text === text ? create.error : null
  const said = refused && profileProblem(refused, 'create')
  const problem: AddProblem | null = said && {
    field: said.field === 'text' ? 'form' : said.field,
    text: said.text,
  }
  return {
    ...{ providers, model, setModel, folder, setFolder },
    busy: create.isPending,
    ready: body.success,
    needsOptions: folder?.trim() === '' || problem?.field === 'folder',
    problem,
    askedBefore: refused !== null && !(refused instanceof ApiError),
    send: () => {
      if (!body.success) return
      if (sent.current?.text !== text) sent.current = { text, key: newId() }
      create.mutate({ body: body.data, text, key: sent.current.key })
    },
  }
}

const CODEX_FIELDS: Readonly<Record<string, AddProblem['field']>> = {
  conflict: 'id',
  workspace_unavailable: 'folder',
}

/** Codex on this computer. What it can read is accepted with a tick; full access takes the security password. */
function useCodexDraft({ role, ...who }: Who, wanted: boolean, onAdded: OnAdded) {
  const client = useQueryClient()
  const program = useCodexState(wanted)
  const [model, setModel] = useState('')
  const [folder, setFolder] = useState('')
  const [permission, setPermission] = useState<CodingPermission>('workspace-write')
  const [accepted, setAccepted] = useState(false)
  const [refused, setRefused] = useState<{ text: string; problem: AddProblem } | null>(null)
  const secret = useSecretForm('Codex can’t be added on this Score.')
  const asksReads = readsOutsideWorkspace('codex', permission)
  const unverified = program.info?.unverifiedPermissions ?? []
  const body = {
    ...who,
    ...(role && { role }),
    ...{ runtime: 'codex', permission },
    ...(folder.trim() && { workspace: folder.trim() }),
    ...(model.trim() && { model: model.trim() }),
    ...(asksReads && { acknowledgeReads: true }),
  }
  const text = JSON.stringify(body)
  const full = permission === 'full'
  const problem = refused?.text === text ? refused.problem : null
  const usable = !unverified.includes(permission)
  return {
    ...{ program, model, setModel, folder, setFolder, permission, setPermission, unverified },
    ...{ asksReads, accepted, setAccepted, full, password: secret.field },
    busy: secret.busy,
    ready:
      program.installed &&
      who.id !== '' &&
      usable &&
      (!asksReads || accepted) &&
      (!full || secret.password !== ''),
    needsOptions: full || !usable || problem?.field === 'folder',
    problem,
    send: () => {
      const password = full ? { password: secret.password } : {}
      setRefused(null)
      void secret.send(
        async () =>
          CodingAgentSchema.parse(
            await apiFetch('coding-agents', {
              method: 'POST',
              body: JSON.stringify({ ...body, ...password }),
            }),
          ),
        ({ id, name, style, cli }) => {
          for (const queryKey of [['coding'], ['team']]) void client.invalidateQueries({ queryKey })
          onAdded({
            ...{ id, name, style },
            ...(cli.problem !== null && {
              trouble: { text: `It can’t work yet. ${cli.problem}` },
            }),
          })
        },
        (error) => {
          const said = settingProblem(error, 'Codex can’t be added on this Score.')
          const code = error instanceof ApiError ? error.code : ''
          setRefused({
            text,
            problem: {
              field: said.password ? 'password' : (CODEX_FIELDS[code] ?? 'form'),
              text: CODEX_FIELDS[code] === 'id' ? NAME_TAKEN : said.text,
              ...(said.setPassword && { setPassword: true }),
            },
          })
        },
      )
    },
  }
}

/** A Hermes profile. Its changes are shown first, with the ticks some of them ask for. */
function useHermesDraft(who: Who) {
  const [chosen, setChosen] = useState<{ model: string; provider?: string; cloneFrom?: string }>({
    model: '',
  })
  const [runs, setRuns] = useState<Runs>(LOCAL_RUNS)
  const create = useAgentCreateDraft({ ...who, ...chosen })
  const { preview, ticks } = create
  const placed = runs.backend !== 'ssh' || Boolean(runs.sshHost.trim() && runs.sshUser.trim())
  const answered =
    !preview ||
    (preview.blockers.length === 0 &&
      (!chosen.cloneFrom || ticks.inherits) &&
      (!preview.reusesName || ticks.reuse))
  return {
    ...{ chosen, setChosen, runs, setRuns, create },
    busy: create.looking || create.creating || create.operation !== null,
    ready: Boolean(who.id && who.role && chosen.model.trim()) && placed && answered,
    needsOptions: !placed,
    problem: create.error && { field: 'form' as const, text: create.error.message },
    send: preview ? create.create : create.review,
  }
}
