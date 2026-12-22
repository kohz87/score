/**
 * What a command of a Score agent runs in: Node 24.24.0, git and Python 3.11, no ripgrep. The digest names it, and the name is
 * for people. Score never fetches it: `docs/SETUP.md` has the one command.
 */
export const SANDBOX_IMAGE = {
  name: 'node:24-bookworm',
  digest: 'sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f',
} as const
