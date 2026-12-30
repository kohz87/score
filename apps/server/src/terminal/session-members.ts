import { readdirSync, readFileSync } from 'node:fs'

/** What `/proc` says of a process or a thread, from its state on: "pid (comm) state ppid pgrp session ...". */
function fieldsOf(folder: string): string[] {
  const stat = readFileSync(`${folder}/stat`, 'utf8')
  // The name may hold spaces and parentheses, so cut after the last ")".
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')
}

/** Shown as ended is also a process whose first thread alone has: the others go on. */
function goesOn(pid: string): boolean {
  return readdirSync(`/proc/${pid}/task`).some((thread) => {
    try {
      return !/^[ZX]/.test(fieldsOf(`/proc/${pid}/task/${thread}`)[0]!)
    } catch {
      return false
    }
  })
}

/**
 * Process ids whose session is `sid` (the shell's own pid: node-pty makes it a session leader). Interactive shells put
 * every job in a process group of its own, so signalling the shell's group alone leaves background jobs running when
 * the shell does not hang them up in time. Linux only (/proc); elsewhere the shell's group is all there is.
 * One that has ended and only waits to be cleared away by its parent doesn't count: nothing of it runs, and no signal
 * makes it go. The shell itself does, as its end is still to be told.
 */
export function sessionMembers(sid: number): { pid: number; pgid: number }[] {
  let names: string[]
  try {
    names = readdirSync('/proc')
  } catch {
    return []
  }
  const members: { pid: number; pgid: number }[] = []
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue
    try {
      const fields = fieldsOf(`/proc/${name}`)
      if (Number(fields[3]) !== sid) continue
      if (fields[0] !== 'Z' || Number(name) === sid || goesOn(name))
        members.push({ pid: Number(name), pgid: Number(fields[2]) })
    } catch {
      // Exited while we looked.
    }
  }
  return members
}
