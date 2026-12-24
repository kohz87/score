import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { KnowledgeInfo, KnowledgeNote } from '@score/contract'
import { requirePaired } from '../auth/human.ts'
import { HttpError } from '../errors.ts'
import { isDocumentPath } from '../knowledge/doc-types.ts'
import { visibleNote, type HiddenNotes } from '../knowledge/hidden-notes.ts'
import { parseVaultPath } from '../knowledge/note.ts'
import type { KnowledgeVault } from '../knowledge/vault.ts'

/**
 * Who reads Knowledge over HTTP (contract §12). Without a paired browser it may be an agent with a shell on this machine,
 * so it gets what agents get: nothing while Knowledge is off for them, and never a note they may not see.
 */
export function knowledgeViewer(app: FastifyInstance, vault: KnowledgeVault) {
  const isPerson = (request: FastifyRequest) => app.pairing.isPaired(request.headers.cookie)
  const assertPerson = (request: FastifyRequest) =>
    requirePaired(app.pairing, request.headers.cookie)
  /** Undefined for a person, who sees everything. */
  const hiddenFrom = (request: FastifyRequest): HiddenNotes | undefined => {
    if (isPerson(request)) return undefined
    if (!vault.agentAccess()) assertPerson(request)
    return vault.hidden()
  }
  return {
    assertPerson,
    hiddenFrom,
    /** Throws what a missing note or file throws. */
    assertSeen(request: FastifyRequest, target: string, what: 'note' | 'document'): void {
      const hidden = hiddenFrom(request)
      // The other kind is refused as such, whether it is there or not.
      if (isDocumentPath(target) !== (what === 'document')) return
      if (hidden?.isHidden(parseVaultPath(target).join('/')))
        throw new HttpError(404, 'not_found', `Couldn’t find that ${what}.`)
    },
    async note(request: FastifyRequest, target: string): Promise<KnowledgeNote> {
      this.assertSeen(request, target, 'note')
      const note = await vault.readNote(target)
      // Asked again: the reading may have found out that this is a note somebody moved here.
      this.assertSeen(request, target, 'note')
      const hidden = hiddenFrom(request)
      return hidden ? visibleNote(note, hidden) : note
    },
    info(request: FastifyRequest): KnowledgeInfo {
      const info = vault.info()
      // It names two notes, and neither may be there to ask about.
      return isPerson(request) || info.moveIssue === null || !vault.hidden().any
        ? info
        : { ...info, moveIssue: null }
    },
  }
}
