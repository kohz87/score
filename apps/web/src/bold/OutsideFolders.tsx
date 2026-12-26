import {
  ClearFolderRequestSchema,
  OutsideFoldersSchema,
  type ClearFolderRequest,
  type OutsideFolder,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { apiFetch } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { problem } from './agent-more/MoreCard.tsx'
import { unseen } from './code/code-words.ts'
import { inSentence, startTimeWords } from './task-start/start-words.ts'
import { workspacesKey } from './workspaces-queries.ts'
import './outside-folders.css'

// Folders with files that came from the web, mail or other people (RT.U5-6, decision 230): what is known of each file, and "This
// folder is fine". The same block in Settings › Workspaces and on the card of work that waits because of such a folder.

const outsideKey = [...workspacesKey, 'outside'] as const

const useOutsideFolders = (enabled = true) =>
  useQuery({
    queryKey: outsideKey,
    queryFn: async ({ signal }) =>
      OutsideFoldersSchema.parse(await apiFetch('workspaces/outside', { signal })).folders,
    enabled,
    // An agent may write there at any moment, and nothing tells the page of it.
    staleTime: 0,
    retry: false,
  })

const clearFolder = (request: ClearFolderRequest) =>
  apiFetch('workspaces/outside/clear', {
    method: 'POST',
    body: JSON.stringify(ClearFolderRequestSchema.parse(request)),
    headers: { 'Idempotency-Key': newId() },
  })

const wordsOf = ({ path, source, how, at }: OutsideFolder['files'][number]) => ({
  name: path === '' ? 'The whole folder (too many files to look through)' : unseen(path),
  known: `${how === 'written' ? 'Written by an agent' : 'Changed while an agent worked here'} that had read ${
    source === 'web' ? 'the web' : 'mail or words of other people'
  }, ${inSentence(startTimeWords(at, new Date()))}`,
})

/** What is known of the folder, and the one button. `after`: what clearing it leaves as it is. */
function Folder({ one, after }: { one: OutsideFolder; after?: string | undefined }) {
  const id = useId()
  const queryClient = useQueryClient()
  const clear = useMutation({
    mutationFn: clearFolder,
    onSettled: () => queryClient.invalidateQueries({ queryKey: outsideKey }),
  })
  return (
    <div
      className="bold-outside"
      data-protected="flex"
      role="group"
      aria-label={unseen(one.folder)}
    >
      <code className="bold-outside-path">{unseen(one.folder)}</code>
      {one.files.length > 0 && (
        <ul aria-label="Files from outside" tabIndex={0}>
          {one.files.map((file) => {
            const { name, known } = wordsOf(file)
            return (
              <li key={`${file.path} ${file.source} ${file.how}`}>
                <code>{name}</code>
                <span>{known}</span>
              </li>
            )
          })}
          {one.more > 0 && <li>And {one.more} more.</li>}
        </ul>
      )}
      {one.working || one.seen === null ? (
        <p>
          An agent works here now with words from outside. You can clear the folder when it has
          ended.
        </p>
      ) : (
        <>
          <p id={`${id}-means`}>
            “This folder is fine” says that you looked, and that the files in it now count as yours.
            {after && ` ${after}`}
          </p>
          <button
            type="button"
            className="btn sm ghost"
            aria-describedby={`${id}-means`}
            disabled={clear.isPending || clear.isSuccess}
            onClick={() => clear.mutate({ folder: one.folder, seen: one.seen! })}
          >
            {clear.isPending ? 'Saving…' : 'This folder is fine'}
          </button>
        </>
      )}
      {clear.isError && (
        <p role="alert">{problem(clear.error, 'Couldn’t save that. Try again.')}</p>
      )}
    </div>
  )
}

/** Settings › Workspaces: every such folder; nothing at all while there is none. */
export function OutsideFoldersCard() {
  const list = useOutsideFolders()
  if (!list.data?.length)
    return list.isError ? (
      <p className="small" role="alert">
        Couldn’t load which folders hold files from outside.
      </p>
    ) : null
  return (
    <section className="card bold-outside-card" aria-labelledby="settings-outside-folders">
      <h3 id="settings-outside-folders">Folders with files from outside</h3>
      <p className="muted">
        Agents that had read the web, mail or words of other people wrote in these. Work that reads
        such a file asks you before it goes on to another agent. When the files are gone the folder
        is clean by itself.
      </p>
      {list.data.map((one) => (
        <Folder key={one.folder} one={one} />
      ))}
    </section>
  )
}

/** On a card that waits: the folders whose files brought the words. */
export function NeedFolders({ folders }: { folders: readonly string[] | undefined }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const list = useOutsideFolders(open)
  if (!folders?.length) return null
  const names = folders.map(unseen)
  return (
    <div className="bold-need-folders">
      <p>
        The words came from {names.length === 1 ? 'files in ' : 'files in these folders: '}
        <span className="bold-outside-path">{names.join(', ')}</span>.
      </p>
      <button
        type="button"
        className="btn sm ghost"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Hide the files' : 'Look at the files'}
      </button>
      {open && (
        <div id={id} className="bold-need-folders">
          {list.isPending && <p role="status">Loading the files…</p>}
          {list.isError && (
            <p role="alert">Couldn’t load the files. Fold this and open it again.</p>
          )}
          {folders.map((folder) => {
            const one = list.data?.find((known) => known.folder === folder)
            if (one)
              return <Folder key={folder} one={one} after="This task still waits for your Start." />
            return (
              list.isSuccess && (
                <p key={folder} role="status">
                  Nothing from outside stands in {unseen(folder)} any more. This task still waits
                  for your Start.
                </p>
              )
            )
          })}
        </div>
      )}
    </div>
  )
}
