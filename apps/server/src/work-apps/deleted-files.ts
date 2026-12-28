import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

// A file that a program deletes and keeps open takes room on the disk, and no look at a folder finds it. So the programs of an app's
// box are asked what they hold: they are those of its unit, which nothing in the box can leave.

const unitOf = async (pid: number | 'self') =>
  /^0::(.+)$/m.exec(await readFile(`/proc/${pid}/cgroup`, 'utf8').catch(() => ''))?.[1]

/** All in the same unit as this one. None when it is gone, or still in Score's own unit, where each start begins. */
export async function programsBeside(pid: number): Promise<string[]> {
  const unit = await unitOf(pid)
  if (unit === undefined || unit === (await unitOf('self'))) return []
  const list = await readFile(join('/sys/fs/cgroup', unit, 'cgroup.procs'), 'utf8').catch(() => '')
  return list.split('\n').filter(Boolean)
}

/** Only on the disks of these folders: what a box has in memory has its own limit. */
export async function deletedBytes(pid: number, folders: readonly string[]): Promise<number> {
  const found = await Promise.all(folders.map((folder) => stat(folder).catch(() => null)))
  const disks = new Set(found.map((one) => one?.dev))
  const counted = new Set<number>()
  let bytes = 0
  for (const one of await programsBeside(pid)) {
    const open = `/proc/${one}/fd`
    for (const name of await readdir(open).catch((): string[] => [])) {
      // Through the link of the kernel, to the file itself.
      const file = await stat(join(open, name)).catch(() => null)
      if (!file?.isFile() || file.nlink > 0 || !disks.has(file.dev) || counted.has(file.ino))
        continue
      counted.add(file.ino)
      bytes += file.blocks * 512
    }
  }
  return bytes
}
