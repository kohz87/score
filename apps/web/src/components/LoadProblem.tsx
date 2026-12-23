import { loadFailure } from '../data/load-failure.ts'

/** Why something couldn't be loaded, in one true sentence; with a way to pair where only that helps. */
export function LoadProblem({
  error,
  what,
  gone,
  className,
  onRetry,
}: {
  error: unknown
  /** Said in the sentence: "this file". */
  what: string
  /** Instead of "moved or deleted" for a 404. */
  gone?: string
  className?: string
  onRetry?: () => void
}) {
  const { text, pair } = loadFailure(error, what, gone)
  return (
    <p className={className} role="alert">
      {text}
      {pair && (
        <>
          {' '}
          <a className="link" href="/pair">
            Open the pairing page
          </a>
        </>
      )}
      {onRetry && (
        <>
          {' '}
          <button type="button" className="link" onClick={onRetry}>
            Try again
          </button>
        </>
      )}
    </p>
  )
}
