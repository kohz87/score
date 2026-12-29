import { siteOfApp } from './address.ts'
import { AppError, AppFailed, type WorkApps } from './types.ts'

/** Fake mode: no process and no file. A command that begins with "broken" doesn't start. */
export function fakeWorkApps(): WorkApps {
  const nothing = () => Promise.resolve()
  return {
    unready: () => null,
    needsPostgres: () => null,
    hasRoom: () => Promise.resolve(true),
    start({ setting }) {
      const site = siteOfApp(setting.address)
      if (site === null) return Promise.reject(new AppError('The app’s address can’t be used.'))
      if (setting.command.startsWith('broken'))
        return Promise.reject(new AppFailed('The app didn’t start. The app ended with 1.'))
      return Promise.resolve({
        way: { site, connect: () => Promise.resolve(null) },
        gone: () => null,
        end: nothing,
      })
    },
    ...{ tidy: nothing, cleanUp: nothing, close: nothing },
  }
}
