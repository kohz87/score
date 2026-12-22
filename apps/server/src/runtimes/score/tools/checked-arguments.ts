import type { JSONSchema7 } from 'json-schema'
import { z } from 'zod'

// The arguments of Score's own tools, those a turn has because of its work (hand-offs, leading) included: the schema a model is sent and the check.

export function parametersOf(input: z.ZodObject): JSONSchema7 {
  const made = z.toJSONSchema(input, { target: 'draft-7', io: 'input' })
  delete made.$schema
  return made as JSONSchema7
}

/** `input` is strict: nothing beside its fields. The text names the field and the rule, never a value. */
export function checkedArguments<T extends z.ZodObject>(
  input: T,
  args: Record<string, unknown>,
): { ok: true; args: z.infer<T> } | { ok: false; text: string } {
  const checked = input.safeParse(args)
  if (checked.success) return { ok: true, args: checked.data }
  const issue = checked.error.issues[0]!
  // The model made the name of an unknown field up, so it isn't repeated.
  if (issue.code === 'unrecognized_keys')
    return { ok: false, text: 'The arguments hold a field that this tool does not have.' }
  return { ok: false, text: `\`${issue.path.join('.')}\`: ${issue.message}.` }
}
