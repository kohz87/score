import fc from 'fast-check'

// Property tests replay the same cases on every run, so the check never flips. FC_SEED=<n> explores other cases.
// `process` is read through globalThis because this package's tsconfig has no Node types.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
fc.configureGlobal({ seed: Number(env?.['FC_SEED'] ?? 20261207) })
