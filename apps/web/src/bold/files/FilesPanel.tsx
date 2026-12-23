import type { ComponentProps, ReactNode } from 'react'
import { FilesTab } from './FilesTab.tsx'

/** Files as the panel shows it: the tree alone, or in full screen the tree and the open file side by side. */
export function FilesPanel({
  beside,
  file,
  ...tab
}: Omit<ComponentProps<typeof FilesTab>, 'open'> & {
  beside: boolean
  /** The open file, when there is one. */
  file: ReactNode
}) {
  if (!beside) return <FilesTab {...tab} open={false} />
  return (
    <div className="bold-files-split">
      <FilesTab {...tab} open={Boolean(file)} />
      <div className="bold-files-beside">
        {file || <p className="bold-files-none">Pick a file to see it here.</p>}
      </div>
    </div>
  )
}
