import type { AgentProfile, ProfileSection } from '@score/contract'
import { useState, type FormEvent } from 'react'
import { profileProblem, useSaveText } from './profile-queries.ts'
import {
  isChanged,
  keepMine,
  NO_DRAFT,
  putBack,
  refused,
  saved,
  shownText,
  sizeNote,
  takeTheirs,
  theirsOf,
  type,
  type TextDraft,
} from './profile-text.ts'

const TEXTS = [
  { section: 'persona', name: 'Persona', what: 'who it is and how it talks' },
  { section: 'instructions', name: 'Instructions', what: 'how it works and what it reports' },
] as const satisfies readonly { section: ProfileSection; name: string; what: string }[]

/** Persona and Instructions of a Score agent (prototype V.team, "Profile"): two texts with a revision each, one Save. */
export function ScoreProfileCard({ profile }: { profile: AgentProfile }) {
  const save = useSaveText(profile.id)
  const [drafts, setDrafts] = useState<Record<ProfileSection, TextDraft>>({
    persona: NO_DRAFT,
    instructions: NO_DRAFT,
  })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [problems, setProblems] = useState<Partial<Record<ProfileSection, string>>>({})
  const change = (section: ProfileSection, next: (draft: TextDraft) => TextDraft) =>
    setDrafts((now) => ({ ...now, [section]: next(now[section]) }))

  const changed = TEXTS.filter(({ section }) => isChanged(drafts[section], profile[section]))
  const blocked = TEXTS.some(
    ({ section }) =>
      drafts[section].theirs !== null ||
      sizeNote(shownText(drafts[section], profile[section]))?.tooLong,
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || blocked || changed.length === 0) return
    setBusy(true)
    setNotice('')
    setProblems({})
    let allSaved = true
    for (const { section } of changed) {
      const { typed, base } = drafts[section]
      try {
        const stored = await save(section, typed!, base)
        change(section, (draft) => saved(draft, typed!, stored))
      } catch (error) {
        const theirs = theirsOf(error)
        // An answer that got lost on the way: what is stored is what was sent.
        if (theirs?.text === typed) change(section, (draft) => saved(draft, typed!, theirs!))
        else {
          allSaved = false
          if (theirs) change(section, (draft) => refused(draft, theirs))
          else setProblems((now) => ({ ...now, [section]: profileProblem(error, 'text').text }))
        }
      }
    }
    setBusy(false)
    if (allSaved) setNotice('Saved. It counts from the next message.')
  }

  return (
    <form
      className="bold-profile-form"
      aria-label="Profile"
      onSubmit={(event) => void submit(event)}
    >
      {TEXTS.map(({ section, name, what }) => {
        const draft = drafts[section]
        const text = shownText(draft, profile[section])
        const note = sizeNote(text)
        const id = `profile-${section}`
        return (
          <div key={section} className="bold-profile-text">
            <label htmlFor={id}>
              <b>{name}</b> <span className="muted">{what}</span>
            </label>
            <textarea
              id={id}
              className="field"
              rows={section === 'persona' ? 5 : 7}
              aria-describedby={note ? `${id}-note` : undefined}
              value={text}
              onChange={(event) => {
                setNotice('')
                const { value } = event.target
                change(section, (now) => type(now, profile[section], value))
              }}
            />
            {note && (
              <p id={`${id}-note`} className="small" data-key-tone="warn">
                {note.text}
              </p>
            )}
            {problems[section] && <p role="alert">{problems[section]}</p>}
            {draft.theirs && (
              <div className="bold-profile-conflict" role="alert" aria-label={`${name} changed`}>
                <b>This text was changed somewhere else</b>
                <p>Yours is above and not saved. This is stored now:</p>
                <pre tabIndex={0} aria-label="The stored text">
                  {draft.theirs.text || '(empty)'}
                </pre>
                <div className="row wrap">
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => change(section, keepMine)}
                  >
                    Keep mine
                  </button>
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={() => change(section, takeTheirs)}
                  >
                    Use the stored one
                  </button>
                </div>
              </div>
            )}
            {draft.dropped !== null && (
              <button type="button" className="link" onClick={() => change(section, putBack)}>
                Put my text back
              </button>
            )}
          </div>
        )
      })}
      <div className="row wrap">
        <button
          type="submit"
          className="btn primary"
          disabled={busy || blocked || changed.length === 0}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {notice && <span role="status">{notice}</span>}
      </div>
    </form>
  )
}
