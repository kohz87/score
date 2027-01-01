/**
 * SHA-256 (64 small hex digits) of the certificate of the owner's signing key, as `scripts/score app-key` prints it. It is public; the key and
 * its password never come near this repository. Null: no key yet, so Score never asks GitHub for an app (decision 282).
 */
export const APP_KEY: string | null =
  'bb5215d8c19f9ad67ce28517263576adf3b9d8679dc552c659b68961bfc15d28'
