/** At the same time. */
const MOST = 32

/**
 * Some of them at a time, and none is still at work when this ends, also when it throws: each names its file by the number of a
 * folder that is held open, and a closed number soon stands for another folder. `after`: once some are done.
 */
export async function together<T>(
  all: readonly T[],
  work: (one: T) => Promise<unknown>,
  after?: () => void,
): Promise<void> {
  for (let n = 0; n < all.length; n += MOST) {
    const ends = await Promise.allSettled(all.slice(n, n + MOST).map(async (one) => work(one)))
    const failed = ends.find((end) => end.status === 'rejected')
    if (failed) throw failed.reason
    after?.()
  }
}
