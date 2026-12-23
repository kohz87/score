import type { TeamSkill } from '@score/contract'
import { useMemo, useRef, useState } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { problem } from '../agent-more/MoreCard.tsx'
import { focusSoon, RemoveConfirm } from '../RemoveConfirm.tsx'
import { previewSkill, readPicked, sizeWords, type SkillPreview } from './skill-folder.ts'
import { useSkillFile, useTeamSkillActions, useTeamSkills } from './skill-queries.ts'
import './team-skills.css'

// Settings › Tools and triggers › Skills (RT.R4-10): folders of plain text the person adds, looks into and removes. The text
// of a skill is only ever shown as text: no links, no pictures, no markup.

const ADD = 'add-team-skill'

/** Its files as buttons; the one that is picked, as it is written. */
function SkillText({ skill }: { skill: TeamSkill }) {
  const [path, setPath] = useState('SKILL.md')
  const file = useSkillFile(skill.name, skill.digest, path)
  return (
    <div className="bold-sk-inside">
      <div className="row wrap" role="group" aria-label={`Files of ${skill.name}`}>
        {skill.files.map((item) => (
          <button
            key={item.path}
            type="button"
            className="btn sm ghost"
            aria-pressed={item.path === path}
            onClick={() => setPath(item.path)}
          >
            {item.path} · {sizeWords(item.bytes)}
          </button>
        ))}
      </div>
      {file.isPending && <p role="status">Reading it…</p>}
      {file.isError && <p role="alert">Couldn’t read this file. Try again.</p>}
      {file.data !== undefined && (
        <pre className="bold-sk-text" tabIndex={0} aria-label={path}>
          {file.data}
        </pre>
      )}
    </div>
  )
}

/** What the folder would become; nothing was sent yet. */
function Preview({
  skill,
  replaces,
  users,
  busy,
  error,
  onSave,
  onCancel,
}: {
  skill: SkillPreview
  replaces: TeamSkill | undefined
  /** The agents that load the one it replaces, by name. */
  users: string
  busy: boolean
  error: string | null
  onSave: () => void
  onCancel: () => void
}) {
  return (
    <div
      className="bold-sk-preview"
      data-protected="flex"
      role="group"
      aria-label={`Add the skill ${skill.name}`}
    >
      <b>{replaces ? `Replace “${skill.name}”?` : `Add “${skill.name}”?`}</b>
      {skill.description && <span>{skill.description}</span>}
      {replaces && (
        <span>
          {users ? `${users} will load the new text.` : 'No agent loads it yet.'} The old text is
          gone then.
        </span>
      )}
      {!skill.problem && (
        <span>Its text tells an agent what to do. Add only what you have read or trust.</span>
      )}
      <ul>
        {skill.files.map((file) => (
          <li key={file.path}>
            {file.path} · {sizeWords(file.bytes)}
          </li>
        ))}
        {skill.left.map((file) => (
          <li key={file.path}>
            {file.path} · left out: {file.why}
          </li>
        ))}
      </ul>
      {(skill.problem ?? error) && <p role="alert">{skill.problem ?? error}</p>}
      <span className="row wrap">
        <button type="button" className="btn sm ghost" onClick={onCancel}>
          Cancel
        </button>
        {!skill.problem && (
          <button type="button" className="btn sm primary" disabled={busy} onClick={onSave}>
            {busy ? 'Saving…' : replaces ? 'Replace it' : 'Add it'}
          </button>
        )}
      </span>
    </div>
  )
}

export function TeamSkills() {
  const skills = useTeamSkills()
  const team = useStreamQuery(agentsQuery).data
  const { save, remove } = useTeamSkillActions()
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<SkillPreview | null>(null)
  const [unread, setUnread] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const names = useMemo(
    () => (skill: TeamSkill) =>
      skill.agents
        .map((id) => {
          const agent = team?.find((item) => item.id === id)
          return agent ? agentDisplayName(agent) : id
        })
        .join(', '),
    [team],
  )
  const replaces = skills.data?.find((skill) => skill.name === preview?.name)

  async function pick(list: FileList | null) {
    if (!list?.length) return
    save.reset()
    setUnread(false)
    try {
      setPreview(previewSkill(await readPicked(list)))
    } catch {
      setPreview(null)
      setUnread(true)
    }
    // The same folder can be chosen again after it was changed.
    if (input.current) input.current.value = ''
  }
  const close = () => {
    setPreview(null)
    save.reset()
    focusSoon(ADD)
  }
  return (
    <section className="card bold-sk" aria-labelledby="bold-skills-title">
      <div className="row wrap">
        <h3 id="bold-skills-title">Skills</h3>
        <span className="small muted">
          Folders with instructions. Turn one on for an agent on its own page.
        </span>
        <button
          type="button"
          id={ADD}
          className="btn sm primary bold-sk-push"
          disabled={!skills.isSuccess}
          onClick={() => input.current?.click()}
        >
          Add a folder
        </button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          aria-label="Folder of a skill"
          // React has no name for it; every browser of today knows it.
          {...{ webkitdirectory: '' }}
          onChange={(event) => void pick(event.target.files)}
        />
      </div>
      {unread && <p role="alert">Couldn’t read that folder. Try again.</p>}
      {preview && (
        <Preview
          skill={preview}
          replaces={replaces}
          users={replaces ? names(replaces) : ''}
          busy={save.isPending}
          error={save.isError ? problem(save.error, 'Couldn’t save it. Try again.') : null}
          onCancel={close}
          onSave={() =>
            save.mutate(
              {
                name: preview.name,
                body: {
                  files: preview.files.map(({ path, text }) => ({ path, text })),
                  ...(replaces ? { baseDigest: replaces.digest } : {}),
                },
              },
              { onSuccess: close },
            )
          }
        />
      )}
      {skills.isPending && <p role="status">Loading skills…</p>}
      {skills.isError && (
        <p role="alert">
          Couldn’t load the skills.{' '}
          <button type="button" className="link" onClick={() => void skills.refetch()}>
            Try again
          </button>
        </p>
      )}
      {skills.data?.length === 0 && !preview && (
        <span className="small muted">
          No skills yet. Choose a folder with a SKILL.md at its top.
        </span>
      )}
      {skills.data?.map((skill) =>
        removing === skill.name ? (
          <RemoveConfirm
            key={skill.name}
            what="skill"
            text={`Remove “${skill.name}”? ${
              skill.agents.length ? `${names(skill)} can no longer load it.` : 'No agent loads it.'
            }`}
            pending={remove.isPending}
            error={remove.isError ? remove.error : null}
            onCancel={() => {
              remove.reset()
              setRemoving(null)
              focusSoon(`remove-skill-${skill.name}`)
            }}
            onRemove={() =>
              remove.mutate(skill.name, {
                onSuccess: () => {
                  setRemoving(null)
                  focusSoon(ADD)
                },
              })
            }
          />
        ) : (
          <article key={skill.name} className="bold-sk-row" aria-label={skill.name}>
            <div className="row wrap">
              <span className="grow">
                <b>{skill.name}</b> <span className="small muted">{skill.description}</span>
              </span>
              <span className="small muted">
                {skill.agents.length ? names(skill) : 'No agent yet'}
              </span>
              <button
                type="button"
                className="btn sm ghost"
                aria-expanded={open === skill.name}
                aria-label={`Look into ${skill.name}`}
                onClick={() => setOpen(open === skill.name ? null : skill.name)}
              >
                {open === skill.name ? 'Close' : 'Look inside'}
              </button>
              <button
                type="button"
                id={`remove-skill-${skill.name}`}
                className="btn sm ghost"
                aria-label={`Remove ${skill.name}`}
                onClick={() => {
                  remove.reset()
                  setRemoving(skill.name)
                }}
              >
                Remove
              </button>
            </div>
            {open === skill.name && <SkillText key={skill.digest} skill={skill} />}
          </article>
        ),
      )}
    </section>
  )
}
