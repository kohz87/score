import type { AppNewest } from '@score/contract'
import { join } from 'node:path'
import {
  appsIn,
  newestOf,
  withAppFile,
  type FetchedApps,
  type NewestApp,
} from './domain/app-updates/app-file.ts'

// Which app Score has ready for a phone: the one that a person put into `<home>/android-app/`, as `score-<version>-<build>.apk`, or the one that
// Score fetched from GitHub (decision 282). The highest build counts. Of a person's file Score says the size and sha256; whose app it is only the
// phone can tell, by who signed the app it runs. A fetched one is offered only to a phone that says its app has that same signature.

/** One look for all who ask at the same time. The bytes aren't kept, only what was found out about the file as it stood. */
export function newestApp(home: string, fetched?: FetchedApps) {
  const folder = join(home, 'android-app')
  let known: { of: string; app: AppNewest } | undefined

  async function read(whole: true): Promise<NewestApp | null>
  async function read(whole: false): Promise<AppNewest | null>
  async function read(whole: boolean): Promise<AppNewest | NewestApp | null> {
    const [found] = await appsIn(folder)
    if (!found) return null
    const { name, version, build } = found
    return withAppFile(folder, name, async (of, bytesOf) => {
      if (!whole && known?.of === of) return known.app
      const bytes = await bytesOf()
      const app = newestOf(bytes, build, version)
      // It may have been written on meanwhile: then the next look reads it again.
      if (of.split('/')[1] === String(bytes.length)) known = { of, app }
      return whole ? { ...app, bytes } : app
    })
  }
  let looking: Promise<AppNewest | null> | undefined
  const own = () =>
    (looking ??= read(false)
      // The first thing each phone asks for never fails because of it.
      .catch(() => null)
      .finally(() => (looking = undefined)))
  /** Of two with the same number the fetched one: Score has checked it, and nobody can say whose the other is. */
  async function choose(signer?: string) {
    const [mine, checked] = [await own(), await fetched?.look(signer).catch(() => null)]
    return checked && (!mine || checked.build >= mine.build)
      ? { app: checked, take: async () => fetched!.take(signer) }
      : { app: mine, take: async () => read(true) }
  }
  return {
    look: async (signer?: string) => (await choose(signer)).app,
    /** Only the chosen file is read whole. */
    take: async (signer?: string) => (await choose(signer)).take(),
  }
}
