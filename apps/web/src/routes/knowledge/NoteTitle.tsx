import { folderLabel, folderOf } from './knowledge-paths.ts'

/** The title of the open note or file, under the folder it is in (on a phone the way back to the tree says that). */
export function NoteTitle({ path, title }: { path: string; title: string }) {
  return (
    <div className="kn-note-title">
      <p>{folderLabel(folderOf(path))}</p>
      <h2 tabIndex={-1} title={path}>
        {title}
      </h2>
    </div>
  )
}
