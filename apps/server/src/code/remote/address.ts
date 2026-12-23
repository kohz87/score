import { redactKeys } from '../../redact-keys.ts'

// Which addresses Code pushes to and pulls from (RT.U4-5). Pure. The text is an agent's, or comes out of the person's own Git
// settings: only two forms pass, both with a host, and nothing in them can be read as an option, a program or another host.

export type AddressCheck = { ok: true } | { ok: false; reason: string }

export const ADDRESS_MAX = 2000

/** Without a dot: `https://github.com@elsewhere` looks like the wrong place. */
const USER = String.raw`[A-Za-z0-9_][A-Za-z0-9_-]*`
const HOST = String.raw`[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?`
const PORT = String.raw`(?::[0-9]{1,5})?`
/** What can be seen and has no meaning of its own: no space, quote, ``, `?` or `#`. */
const PATH = String.raw`[A-Za-z0-9._~%!$&'()*+,;=:@/-]+`
const URL_FORM = new RegExp(`^(?:https|ssh)://(?:${USER}@)?${HOST}${PORT}/${PATH}$`)
/** `git@host:path`. Without the user it could be `ext::…` or a drive. */
const SHORT_FORM = new RegExp(`^(?!.*://)${USER}@${HOST}:(?![-:])${PATH}$`)
/** A number that a program could take for another computer than the one a person reads: `2130706433`, `0x7f.1`. */
const NUMBER_HOST = new RegExp(
  `^(?:[a-z]+://)?(?:${USER}@)?(?:[^/:@]*\\.)?(?:[0-9]+|0x[0-9a-f]*)(?=[:/])`,
  'i',
)
const FOUR_NUMBERS = new RegExp(
  `^(?:[a-z]+://)?(?:${USER}@)?(?:(?:0|[1-9][0-9]{0,2})\\.){3}(?:0|[1-9][0-9]{0,2})[:/]`,
)
/** Control characters, written out. */
const HIDDEN = /%(?:[01][0-9a-f]|7f)/i
const WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^/@]*:[^/]*@/i

const OTHER_FORM =
  'Code pushes to and pulls from addresses like “https://host/path” or “git@host:path” only, and this folder’s remote has another one.'
const no = (reason: string): AddressCheck => ({ ok: false, reason })

export function checkAddress(address: string): AddressCheck {
  // First, for the other looks take long on a long text.
  if (address.length > ADDRESS_MAX) return no(OTHER_FORM)
  // Nobody's key is repeated in a sentence, so none of these say the address.
  if (WITH_PASSWORD.test(address) || redactKeys(address) !== address)
    return no(
      'The address of this folder’s remote has a password in it, so Score doesn’t use it. Take it out with “git remote set-url”, and sign in to Git in your own terminal.',
    )
  if (
    HIDDEN.test(address) ||
    (NUMBER_HOST.test(address) && !FOUR_NUMBERS.test(address)) ||
    !(URL_FORM.test(address) || SHORT_FORM.test(address))
  )
    return no(OTHER_FORM)
  return { ok: true }
}
