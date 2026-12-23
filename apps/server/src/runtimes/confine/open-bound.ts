import { realpathSync } from 'node:fs'
import { boundPaths, type Confinement } from './args.ts'
import { closePaths, openPaths } from './open-paths.mjs'

export const closeBound = closePaths

/**
 * Opens what will be bound, in the order of `boundPaths`. bwrap then binds these very folders: a name that is swapped for
 * a link later changes nothing. Throws when one isn't there, or was reached through a link. Close them after the start.
 */
export const openBound = (c: Confinement): number[] => openPaths(boundPaths(c))

/** The real files behind the shell and the Node that Score runs with, which are what a confinement takes. */
export const localPrograms = () => ({
  shell: realpathSync('/bin/sh'),
  node: realpathSync(process.execPath),
})
