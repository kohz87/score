// A chat that took no work for a while (it was being rewound, or archived) takes it again. What waits in its Next up starts
// with the next end of a job, and there may never be one, so whoever starts waiting calls is told (`http/one-job.ts`).

type Listener = (roomId: string) => void
const listeners = new Set<Listener>()

/** Returns how to stop listening. */
export function onChatReopened(listener: Listener): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Called once the chat is open again, after its commit. */
export function chatReopened(roomId: string): void {
  for (const listener of listeners) listener(roomId)
}
