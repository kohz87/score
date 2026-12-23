import { open } from 'node:fs/promises'

/**
 * Whether a file of Score's is a bundle (RT.U4-5b). Git would take one with `gitdir: …` in it for a way to a repository, and
 * open any one of this computer, with its settings.
 */
export async function isBundle(file: string): Promise<boolean> {
  const from = await open(file, 'r')
  try {
    const { buffer, bytesRead } = await from.read(Buffer.alloc(16), 0, 16, 0)
    return /^# v[23] git bundle\n$/.test(buffer.toString('latin1', 0, bytesRead))
  } finally {
    await from.close()
  }
}
