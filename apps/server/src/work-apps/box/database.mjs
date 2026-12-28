// The PostgreSQL beside an app (decision 252), started by `app.mjs` inside the app's own box: it listens on the box's loopback, which
// nothing else on this computer reaches, and its files lie in the one folder that Score keeps for the goal.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const UP_MS = 60_000
const LOOK_MS = 20

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const read = (path) => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** Its data can't be used: they are damaged, or made by another version. Not of a new one: then PostgreSQL itself is at fault. */
export class DataBroken extends Error {}

/** Throws a sentence. `isNew`: it is empty; `filled` says that what belongs into it is there. */
export async function startDatabase({ bin, libs, folder, boot, port, fresh }, address) {
  const { username, password, pathname } = new URL(address)
  const [data, ready, log, word] = ['pg', 'ready', 'log', 'word'].map((name) => join(folder, name))
  const env = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', ...(libs && { LD_LIBRARY_PATH: libs }) }
  // It doesn't wait for the disk, so after a power cut its files could be half written. Then it begins anew.
  const isNew = fresh || read(ready) !== boot
  const run = (name, args, input = '') => {
    const done = spawnSync(join(bin, name), args, { env, input, encoding: 'utf8' })
    if (done.status !== 0)
      throw new Error(`PostgreSQL didn’t start.\n${done.error?.code ?? done.stderr}`)
  }
  if (isNew) {
    rmSync(ready, { force: true })
    rmSync(data, { recursive: true, force: true })
    writeFileSync(word, password, { mode: 0o600 })
    run('initdb', [
      ...['-D', data, '-U', username, `--pwfile=${word}`, '--auth=scram-sha-256'],
      ...['-E', 'UTF8', '--locale=C.UTF-8', '--no-sync'],
    ])
    rmSync(word)
    run(
      'postgres',
      ['--single', '-F', '-D', data, 'postgres'],
      `CREATE DATABASE ${pathname.slice(1)}\n`,
    )
  }
  // Of one that was ended at once with its box; the numbers in it belong to other programs now.
  const state = join(data, 'postmaster.pid')
  rmSync(state, { force: true })
  const set = {
    ...{ listen_addresses: '127.0.0.1', port, unix_socket_directories: '', shared_buffers: '64MB' },
    ...{ fsync: 'off', full_page_writes: 'off', log_checkpoints: 'off' },
  }
  const child = spawn(
    join(bin, 'postgres'),
    ['-D', data, ...Object.entries(set).flatMap(([name, value]) => ['-c', `${name}=${value}`])],
    { env, stdio: ['ignore', 'ignore', openSync(log, 'w', 0o600)] },
  )
  let gone = false
  child.on('error', () => (gone = true))
  child.on('exit', () => (gone = true))
  for (const from = Date.now(); !gone && Date.now() - from < UP_MS; await sleep(LOOK_MS))
    if (existsSync(state) && read(state).split('\n')[7]?.trim() === 'ready')
      return { child, isNew, filled: () => writeFileSync(ready, boot) }
  const words = `PostgreSQL didn’t start.\n${read(log).slice(-1000)}`
  throw isNew ? new Error(words) : new DataBroken(words)
}
