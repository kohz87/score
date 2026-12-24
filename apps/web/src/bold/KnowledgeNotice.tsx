/** What the last action did. */
export function KnowledgeNotice({
  notice,
  onDismiss,
}: {
  notice: string | null
  onDismiss: () => void
}) {
  if (!notice) return null
  return (
    <p className="kn-banner" role="status">
      {notice}{' '}
      <button type="button" onClick={onDismiss}>
        Dismiss
      </button>
    </p>
  )
}
