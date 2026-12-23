import type { preHandlerHookHandler } from 'fastify'
import { HttpError } from '../errors.ts'
import type { PairingService } from './pairing.ts'

export function requirePaired(pairing: PairingService, cookie: string | undefined): void {
  if (!pairing.isPaired(cookie))
    throw new HttpError(
      401,
      'not_paired',
      'Pair this browser first. Open the pairing link shown in the server terminal.',
    )
}

export function humanGuard(pairing: PairingService): preHandlerHookHandler {
  return async (request) => requirePaired(pairing, request.headers.cookie)
}
