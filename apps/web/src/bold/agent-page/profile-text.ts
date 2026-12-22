import {
  PROFILE_TEXT_MAX_BYTES,
  PROFILE_TEXT_WARN_BYTES,
  ProfileTextSchema,
  type ProfileText,
} from '@score/contract'
import { ApiError } from '../../data/api.ts'

// One text of a profile while a person types in it (RT.R2-13). Pure, so that two editors of one text can be tried in every
// order: what was typed leaves only when it is stored or the person drops it.

export type TextDraft = {
  /** Null: the field shows the stored text and follows it. */
  typed: string | null
  /** The stored revision the typing started from. */
  base: number
  /** What somebody else stored meanwhile. */
  theirs: ProfileText | null
  /** Typed text the person gave up for theirs; it can still be put back. */
  dropped: string | null
}
export const NO_DRAFT: TextDraft = { typed: null, base: 0, theirs: null, dropped: null }

export const shownText = (draft: TextDraft, stored: ProfileText) => draft.typed ?? stored.text
export const isChanged = (draft: TextDraft, stored: ProfileText) =>
  draft.typed !== null && (draft.typed !== stored.text || draft.theirs !== null)

export const type = (draft: TextDraft, stored: ProfileText, text: string): TextDraft => ({
  ...draft,
  typed: text,
  base: draft.typed === null ? stored.revision : draft.base,
})

/** The save of `sent` was stored: what was typed since stays, now on top of the new revision. */
export const saved = (draft: TextDraft, sent: string, stored: ProfileText): TextDraft =>
  draft.typed === sent || draft.typed === null
    ? NO_DRAFT
    : { ...draft, base: stored.revision, theirs: null }

/** The text that is stored now, from a refused save. */
export function theirsOf(error: unknown): ProfileText | null {
  if (!(error instanceof ApiError) || error.code !== 'conflict') return null
  return ProfileTextSchema.safeParse(error.details).data ?? null
}

export const refused = (draft: TextDraft, theirs: ProfileText): TextDraft => ({ ...draft, theirs })

/** Mine: it goes on top of theirs with the next Save. */
export const keepMine = (draft: TextDraft): TextDraft =>
  draft.theirs ? { ...draft, base: draft.theirs.revision, theirs: null } : draft
export const takeTheirs = (draft: TextDraft): TextDraft =>
  draft.theirs
    ? {
        typed: draft.theirs.text,
        base: draft.theirs.revision,
        theirs: null,
        dropped: draft.typed,
      }
    : draft
export const putBack = (draft: TextDraft): TextDraft =>
  draft.dropped === null ? draft : { ...draft, typed: draft.dropped, dropped: null }

export function sizeNote(text: string): { text: string; tooLong: boolean } | null {
  const bytes = new TextEncoder().encode(text).length
  if (bytes > PROFILE_TEXT_MAX_BYTES)
    return {
      text: `This text has ${Math.ceil(bytes / 1024)} KB. It can be saved up to ${PROFILE_TEXT_MAX_BYTES / 1024} KB.`,
      tooLong: true,
    }
  return bytes > PROFILE_TEXT_WARN_BYTES
    ? { text: 'Long texts cost tokens in every turn.', tooLong: false }
    : null
}
