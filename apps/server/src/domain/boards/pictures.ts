import type { DatabaseSync } from 'node:sqlite'
import type { BoardChange } from '@score/contract'
import { isImageType } from '../../media/sniff.ts'
import type { Who } from './apply.ts'

// The files behind the images of boards (RT.U2-8). They lie in the media store; a card only names one.

const GONE = 'This picture isn’t in Score any more. Add it from its file again.'
const NO_PICTURE = 'This file isn’t a picture. A board takes PNG, JPEG, GIF and WebP.'
const PEOPLE_ONLY = 'Only a person can add a picture.'

/** Why the picture of a new image can't be on a board; null for every other change. What an undo puts back isn't asked. */
export function pictureProblem(sqlite: DatabaseSync, change: BoardChange, by: Who): string | null {
  if (change.type !== 'add' || !change.item.image) return null
  if (by.kind !== 'person') return PEOPLE_ONLY
  const file = sqlite
    .prepare('SELECT content_type AS type FROM media WHERE id = ?')
    .get(change.item.image.mediaId)
  if (!file) return GONE
  return isImageType(String(file['type'])) ? null : NO_PICTURE
}

/**
 * SQL for the clean-up of the media store: this row of `media` is the picture of an image. A deleted card keeps its row, for an undo
 * may bring it back, and a deleted board keeps all of them until it goes for good (tidy.ts). Counted from the cards themselves,
 * so there is no number that could be wrong.
 */
export const ON_A_BOARD = 'EXISTS (SELECT 1 FROM board_items b WHERE b.media_id = media.id)'
