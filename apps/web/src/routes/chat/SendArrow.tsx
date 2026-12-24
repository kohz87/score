/** What the round send button shows, and its name for a screen reader. */
export function SendArrow({ label = 'Send' }: { label?: string }) {
  return (
    <>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 19V5M6 11l6-6 6 6"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="chat-sr-only">{label}</span>
    </>
  )
}
