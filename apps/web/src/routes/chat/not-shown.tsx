import { ApiError, apiFetch } from '../../data/api.ts'

/** Its words and, where Score knows it, why it isn't there. */
export function NotShown({ words, why }: { words: string; why: string | null }) {
  return (
    <>
      <span className="chat-md-image">{words}</span>
      {why && <span className="chat-md-image-why"> ({why.replace(/\.$/, '')})</span>}
    </>
  )
}

/** The same address says in words what an `<img>` can't. */
export const whyNot = (src: string): Promise<string> =>
  apiFetch(src.replace(/^\/api\//, '')).then(
    () => 'This picture can’t be shown.',
    (error: unknown) =>
      error instanceof ApiError ? error.message : 'This picture can’t be shown.',
  )
