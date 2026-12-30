import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { useEffect, useRef } from 'react'
import { expect, test } from 'vitest'
import { useComposerUploads } from './use-composer-uploads.ts'

const ignore = () => undefined

/** Adds a workspace file in the effects of its first render. */
function useAdds(uploads: ReturnType<typeof useComposerUploads>, path: string) {
  const added = useRef(false)
  useEffect(() => {
    if (added.current) return
    added.current = true
    uploads.addWorkspaceFile('builder', path)
  })
}
/** A child's effects run before its parent's, so before the composer's own one of the same render. */
function Before({ uploads }: { uploads: ReturnType<typeof useComposerUploads> }) {
  useAdds(uploads, 'one.md')
  return null
}
function Tray() {
  const uploads = useComposerUploads({ draftText: '', setNotice: ignore })
  useAdds(uploads, 'two.md')
  return (
    <>
      <output>
        {uploads.attachments.map((item) => (item.kind === 'workspace' ? item.path : '')).join(' ')}
      </output>
      <Before uploads={uploads} />
    </>
  )
}

test('AP-16: a file added before the effects of an earlier render run is still there when the next one is added', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Tray />
    </QueryClientProvider>,
  )
  expect(screen.getByRole('status').textContent).toBe('one.md two.md')
})
