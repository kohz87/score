import { HttpError } from '../../errors.ts'
import { signerOfApp, type Part } from './context.ts'

// The app itself, for a phone that is linked: what lies in Score's own folders for it (docs/ANDROID.md). It answers an app of any
// age, for one that is too old needs it most.

export const updateRoute: Part = (app, deps) => {
  let under = false
  app.get(
    '/update',
    {
      // One at a time: it is held in memory while it goes out.
      async onRequest(_request, reply) {
        if (under)
          throw new HttpError(429, 'busy', 'Another phone gets the app now. Try again in a moment.')
        under = true
        reply.raw.once('close', () => (under = false))
      },
    },
    async (request, reply) => {
      const newest = await deps.newestApp.take(signerOfApp(request))
      if (!newest) throw new HttpError(404, 'not_found', 'Score has no app ready any more.')
      return reply.header('content-type', 'application/octet-stream').send(newest.bytes)
    },
  )
}
