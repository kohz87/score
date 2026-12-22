import { ApiError } from '../../data/api.ts'

// One sentence per error word of the provider, key and price routes, and the field it stands next to (RT.R2-13).

export type ProviderField = 'name' | 'address' | 'key' | 'password' | 'readers' | 'price' | 'form'
export type ProviderProblem = {
  field: ProviderField
  text: string
  /** Set when only the page of the security password helps. */
  setPassword?: true
}

/** What the person was doing: the same word can mean another field. */
export type ProviderAct = 'add' | 'remove' | 'key' | 'price' | 'models'

type Entry = Partial<Record<ProviderAct, ProviderProblem>> & { any?: ProviderProblem }
const at = (field: ProviderField, text: string): ProviderProblem => ({ field, text })

const NOT_PAIRED = 'Pair this browser using the link in the server terminal first.'
const SENTENCES: Readonly<Record<string, Entry>> = {
  not_paired: { any: at('form', NOT_PAIRED) },
  not_found: { any: at('form', 'This endpoint is gone. It was removed somewhere else.') },
  security_store_unavailable: {
    any: at(
      'form',
      'Score can’t read the file that protects saved keys, so this key wasn’t saved. Check sealing.key in Score’s folder.',
    ),
  },
  password_not_set: {
    any: {
      ...at('password', 'Set a security password in Settings, Remote access and security, first.'),
      setPassword: true,
    },
  },
  wrong_password: { any: at('password', 'That isn’t the security password.') },
  password_changed: { any: at('password', 'The security password changed. Try again.') },
  too_many_attempts: {
    any: at('password', 'Too many wrong passwords. Wait 15 minutes and try again.'),
  },
  readers_changed: {
    any: at('readers', 'The agents that could read this key have changed. Check the list again.'),
  },
  agents_unknown: {
    any: at('readers', 'Score couldn’t list the agents, so it can’t say who could read this key.'),
  },
  key_from_environment: {
    any: at('key', 'This key comes from the environment. Change it there.'),
  },
  conflict: {
    add: at('name', 'This name’s ID is or was used by an endpoint. Choose another name.'),
    any: at('form', 'The address changed. Check it and add the key again.'),
  },
  unsupported: {
    price: at('form', 'This Score doesn’t check prices.'),
    key: at('form', 'Keys can’t be changed here.'),
  },
  provider_error: {
    models: at('form', 'The endpoint didn’t give its list of models.'),
    price: at('form', 'The price list couldn’t be fetched. The old prices stay.'),
  },
}
/** Words whose own sentence says which rule was broken; only where it stands is decided here. */
const FIELD_ONLY: Readonly<Record<string, Partial<Record<ProviderAct, ProviderField>>>> = {
  bad_address: { add: 'address' },
  bad_request: { add: 'form', key: 'key', price: 'price' },
  provider_in_use: { remove: 'form' },
}

export function providerProblem(error: unknown, act: ProviderAct): ProviderProblem {
  if (!(error instanceof ApiError)) return at('form', 'Score didn’t answer. Try again.')
  const known = SENTENCES[error.code]
  const own = known?.[act] ?? known?.any
  if (own) return own
  return at(FIELD_ONLY[error.code]?.[act] ?? 'form', error.message)
}
