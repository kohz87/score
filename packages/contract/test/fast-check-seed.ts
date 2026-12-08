import fc from 'fast-check'

// Property tests replay the same cases on every run, so the check never flips. FC_SEED=<n> explores other cases.
// The contract package has no Node types, so process is read through globalThis.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
fc.configureGlobal({ seed: Number(env?.['FC_SEED'] ?? 20261207) })
