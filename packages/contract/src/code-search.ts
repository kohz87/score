import { z } from 'zod'

// Contract section 30 (RT.U4-13): finding a file of a folder of Code, and words in all of them.

export const CODE_SEARCH_MAX_CHARS = 200
const path = z.string().min(1).max(4096)
const sentence = z.string().min(1)

export const CodeFileNamesSchema = z.object({
  files: z.array(path),
  /** Why some are missing; null when all are here. */
  cut: sentence.nullable(),
})
export type CodeFileNames = z.infer<typeof CodeFileNamesSchema>

/** Plain text, never an expression: what a person types can't keep the server busy. */
export const CodeSearchQuerySchema = z.object({
  text: z
    .string()
    .min(1)
    .max(CODE_SEARCH_MAX_CHARS)
    .refine((text) => !/[\r\n\0]/.test(text), 'Search for something on one line.'),
  case: z.enum(['1']).optional(),
  word: z.enum(['1']).optional(),
})

export const CodeSearchHitSchema = z.object({
  /** Both from 1; the column counts as a browser does (UTF-16). */
  line: z.int().positive(),
  column: z.int().positive(),
  /** A piece of the line before it, the words as they stand there, and a piece after it. */
  before: z.string(),
  match: z.string().min(1),
  after: z.string(),
})
export type CodeSearchHit = z.infer<typeof CodeSearchHitSchema>
export const CodeSearchSchema = z.object({
  files: z.array(z.object({ path, hits: z.array(CodeSearchHitSchema).min(1) })),
  cut: sentence.nullable(),
})
export type CodeSearch = z.infer<typeof CodeSearchSchema>
