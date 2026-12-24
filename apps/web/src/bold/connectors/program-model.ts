import {
  CreateProgramRequestSchema,
  PutProgramRequestSchema,
  type ConnectorProgram,
  type CreateProgramRequest,
  type McpServer,
  type ProgramFolder,
  type ProgramNetwork,
  type PutProgramRequest,
} from '@score/contract'
import { idFromName } from '../providers/providers-model.ts'

// A connector that is a program on this computer, as the page says it (RT.R3-11).

export const NETWORKS: Readonly<Record<ProgramNetwork, string>> = {
  none: 'No network',
  internet: 'The internet, but not this computer or your own network',
}
export const HERE = 'A program on this computer'
/** They fetch their program from the internet. */
export const fetchesCode = (command: string) => /^(?:npx|uvx)$/.test(command.trim())

/** The value itself isn't here: it lives in the form alone. */
export type ProgramVariable = { key: number; name: string; value: string; stored: boolean }
export type ProgramDraft = {
  name: string
  command: string
  /** One on each line. */
  args: string
  env: ProgramVariable[]
  network: ProgramNetwork
  folders: (ProgramFolder & { key: number })[]
  source: string
}
export const programDraftOf = (server?: McpServer): ProgramDraft => {
  const program = server?.program
  return {
    name: server?.label ?? '',
    command: program?.command ?? '',
    args: program?.args.join('\n') ?? '',
    env: program?.env.map((name, key) => ({ key, name, value: '', stored: true })) ?? [],
    network: program?.network ?? 'none',
    folders: program?.folders.map((folder, key) => ({ ...folder, key })) ?? [],
    source: program?.source ?? '',
  }
}

const wordsOf = (draft: ProgramDraft) => ({
  command: draft.command.trim(),
  // A line is an argument as it is; an empty one is none.
  args: draft.args.split('\n').filter((line) => line !== ''),
  network: draft.network,
  folders: draft.folders.map(({ path, write }) => ({ path: path.trim(), write })),
  ...(draft.source.trim() === '' || fetchesCode(draft.command)
    ? {}
    : { source: draft.source.trim() }),
})
const missesValue = ({ value, stored }: ProgramVariable) => value === '' && !stored

/** Null while something is missing; the server says the rest. */
export function programRequest(draft: ProgramDraft, password: string): CreateProgramRequest | null {
  if (draft.env.some((one) => one.value === '')) return null
  const label = draft.name.trim()
  const parsed = CreateProgramRequestSchema.safeParse({
    ...{ id: idFromName(label), label, password, ...wordsOf(draft) },
    env: draft.env.map(({ name, value }) => ({ name: name.trim(), value })),
  })
  return parsed.data ?? null
}
export function programChange(draft: ProgramDraft, password: string): PutProgramRequest | null {
  if (draft.env.some(missesValue)) return null
  const parsed = PutProgramRequestSchema.safeParse({
    ...{ password, ...wordsOf(draft) },
    env: draft.env.map(({ name, value }) => ({
      name: name.trim(),
      ...(value === '' ? {} : { value }),
    })),
  })
  return parsed.data ?? null
}
/** Whether anything but the name is another one: then a person has to approve it again. */
export function isAnotherProgram(program: ConnectorProgram, draft: ProgramDraft): boolean {
  const { command, args, network, folders, source } = program
  const now = { source: undefined, ...wordsOf(draft) }
  const before = { source: source ?? undefined, command, args, network, folders }
  return (
    (Object.keys(before) as (keyof typeof before)[]).some(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(now[key]),
    ) ||
    draft.env.some(({ value }) => value !== '') ||
    JSON.stringify(draft.env.map(({ name }) => name.trim())) !== JSON.stringify(program.env)
  )
}

/** The programs that wait for a person's yes, for the bell: the newest first. */
export interface WaitingProgram {
  id: string
  name: string
  since: string
}
export const waitingPrograms = (servers: readonly McpServer[]): WaitingProgram[] =>
  servers
    .flatMap(({ id, label, program }) =>
      program?.state === 'approve' ? [{ id, name: label, since: program.changedAt ?? '' }] : [],
    )
    .sort((a, b) => b.since.localeCompare(a.since))

const MB = 1_000_000
export const sizeText = ({ files, bytes }: { files: number; bytes: number }): string =>
  `${files === 1 ? '1 file' : `${files.toLocaleString('en')} files`}, ${
    bytes < MB / 10 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / MB).toFixed(1)} MB`
  }`
