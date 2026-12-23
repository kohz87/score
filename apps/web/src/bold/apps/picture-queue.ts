/**
 * Who may load a picture now (RT.U3-7): a page of an app can be large, so only a few are fetched at once. `ask` calls back
 * at once or once there is room; the answer gives the place back, or takes the wish back, however often it is called.
 */
export function pictureQueue(most: number) {
  let loading = 0
  const waiting: (() => void)[] = []
  const next = () => {
    while (loading < most && waiting.length > 0) {
      loading++
      waiting.shift()!()
    }
  }
  return {
    ask(start: () => void): () => void {
      let state: 'waiting' | 'loading' | 'over' = 'waiting'
      const mine = () => {
        state = 'loading'
        start()
      }
      waiting.push(mine)
      next()
      return () => {
        if (state === 'waiting') waiting.splice(waiting.indexOf(mine), 1)
        if (state === 'loading') loading--
        state = 'over'
        next()
      }
    },
  }
}
