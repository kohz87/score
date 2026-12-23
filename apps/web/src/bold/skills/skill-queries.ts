import {
  TeamSkillFileSchema,
  TeamSkillSchema,
  TeamSkillsResponseSchema,
  type PutTeamSkillRequest,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiFetch } from '../../data/api.ts'
import { useIdempotencyKeys } from '../repeating/idempotency-keys.ts'

// The team's skills (contract §25). Not on the stream: every change reads the list again, and the agents' own ticks.
const skillsKey = ['bold', 'team-skills'] as const
const enc = encodeURIComponent

export const useTeamSkills = () =>
  useQuery({
    queryKey: skillsKey,
    retry: false,
    queryFn: async ({ signal }) =>
      TeamSkillsResponseSchema.parse(await apiFetch('skills', { signal })).items,
  })

export const useSkillFile = (name: string, digest: string, path: string | null) =>
  useQuery({
    queryKey: ['bold', 'team-skill-file', name, digest, path],
    enabled: path !== null,
    retry: false,
    queryFn: async ({ signal }) =>
      TeamSkillFileSchema.parse(
        await apiFetch(`skills/${enc(name)}/files?path=${enc(path!)}`, { signal }),
      ).text,
  })

export function useTeamSkillActions() {
  const client = useQueryClient()
  const keys = useIdempotencyKeys()
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: skillsKey }),
      client.invalidateQueries({ queryKey: ['team', 'skills'] }),
    ])
  const save = useMutation({
    mutationFn: async ({ name, body }: { name: string; body: PutTeamSkillRequest }) =>
      TeamSkillSchema.parse(
        await apiFetch(`skills/${enc(name)}`, {
          method: 'PUT',
          headers: { 'Idempotency-Key': keys.take(`put:${name}`, body) },
          body: JSON.stringify(body),
        }),
      ),
    onSuccess: (_skill, { name }) => {
      keys.done(`put:${name}`)
      return refresh()
    },
    // Someone changed it meanwhile: show what is there now.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) void refresh()
    },
  })
  const remove = useMutation({
    mutationFn: async (name: string) => {
      await apiFetch(`skills/${enc(name)}`, {
        method: 'DELETE',
        headers: { 'Idempotency-Key': keys.take(`delete:${name}`) },
      })
    },
    onSuccess: (_none, name) => {
      keys.done(`delete:${name}`)
      return refresh()
    },
  })
  return { save, remove }
}
