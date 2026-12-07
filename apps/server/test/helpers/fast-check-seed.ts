import fc from 'fast-check'

// Property tests replay the same cases on every run, so the check never flips. FC_SEED=<n> explores other cases.
fc.configureGlobal({ seed: Number(process.env['FC_SEED'] ?? 20261207) })
