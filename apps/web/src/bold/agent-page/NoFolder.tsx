import type { AgentProfile } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { workspaceKey } from '../../routes/team/workspace-queries.ts'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { makeFolder } from './place-queries.ts'
import { profileQuery } from './profile-queries.ts'
import './no-folder.css'

/**
 * Where an agent's files would be: "Make a folder" for a Score agent that has none (RT.U1-21). For any other agent, and one
 * whose folder can't be used now, `children` say what is the matter.
 */
export function NoFolder({
  agentId,
  name,
  children = null,
}: {
  agentId: string
  name: string
  children?: ReactNode
}) {
  // Another engine's agent has no profile: refused, and nothing to offer.
  const profile = useQuery({ ...profileQuery(agentId), retry: false })
  if (profile.isPending) return null
  if (!profile.data || profile.data.workspace !== null) return children
  return <MakeFolder profile={profile.data} name={name} />
}

function MakeFolder({ profile, name }: { profile: AgentProfile; name: string }) {
  const client = useQueryClient()
  const form = useSecretForm('This agent is gone. It was removed somewhere else.')
  const { password, busy } = form
  // Its commands run on this computer, outside Docker: a folder then needs the security password.
  const secret = profile.sandbox === 'local'
  const make = () =>
    form.send(
      () => makeFolder(profile.id, secret ? password : undefined),
      (stored) => {
        client.setQueryData(profileQuery(profile.id).queryKey, stored)
        void client.invalidateQueries({ queryKey: workspaceKey(profile.id) })
        void client.invalidateQueries({ queryKey: ['team', 'detail', profile.id] })
      },
    )
  return (
    <section className="bold-make-folder" data-protected="flex" aria-label="Make a folder">
      <p>
        {name} has no folder, so it can’t save files. With a folder of its own it can, and run
        commands there.
      </p>
      {secret && <PasswordField {...form.field} />}
      <button
        type="button"
        className="btn"
        disabled={busy || (secret && password === '')}
        onClick={() => void make()}
      >
        {busy ? 'Making it…' : 'Make a folder'}
      </button>
      <SettingRefusal problem={form.problem} />
      {form.problem && (
        <Link className="link" to={`/b/agents/${encodeURIComponent(profile.id)}#agent-where`}>
          Choose a folder at Where it works
        </Link>
      )}
    </section>
  )
}
