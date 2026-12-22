import { useUnreadApprovals } from '../data/unread-approvals.ts'
import { useNewerServer } from './newer-server.ts'
import { reload, useUpdateAvailable } from './service-worker.ts'

export function UpdateBanner() {
  const update = useUpdateAvailable()
  const newer = useNewerServer()
  const unread = useUnreadApprovals()
  if (!update && !newer && !unread) return null
  return (
    <div
      className="update-banner"
      role="status"
      // An approval that waits: no custom look may hide that.
      {...(unread ? { 'data-protected': 'flex' } : {})}
    >
      <span>
        {unread === 1
          ? '1 approval can’t be shown here. Reload to see it.'
          : unread
            ? `${unread} approvals can’t be shown here. Reload to see them.`
            : update
              ? 'Update available'
              : 'Score was updated. Reload to use the new version.'}
      </span>
      <button type="button" onClick={reload}>
        Reload
      </button>
    </div>
  )
}
