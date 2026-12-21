import type { Env } from '#/shared/config/env'
import {
  ReplyWebCredentialError,
  createReplyWebCredentials,
  type ReplyWebCredentials,
} from '#/shared/reply/reply-web-credential.server'

/**
 * The web process's reply credential service, built from validated settings
 * and independent of whether AI is installed. Undefined means unavailable: the
 * keys are not provisioned yet, or this is a worker. Callers pass the purpose
 * handles to the owning contexts and call `dispose` at shutdown.
 *
 * Workers never redeem a browser credential. A production worker holding
 * either key refuses to boot, so a shared variable cannot put web signing
 * material on a worker; elsewhere (one local overlay feeds both processes) a
 * worker simply ignores them.
 */
export function createReplyWebCredentialsFromEnv(
  input: Readonly<{
    env: Pick<Env, 'NODE_ENV' | 'REPLY_WEB_HMAC_KEYS' | 'REPLY_WEB_SEAL_KEYS'>
    enableJobs: boolean
    now: () => Date
  }>,
): ReplyWebCredentials | undefined {
  const { REPLY_WEB_HMAC_KEYS: hmacKeys, REPLY_WEB_SEAL_KEYS: sealKeys } = input.env
  if (input.enableJobs) {
    if (
      input.env.NODE_ENV === 'production' &&
      (hmacKeys !== undefined || sealKeys !== undefined)
    ) {
      throw new Error('Reply web credential keys are web-only')
    }
    return undefined
  }
  if (hmacKeys === undefined && sealKeys === undefined) return undefined
  if (hmacKeys === undefined || sealKeys === undefined) {
    throw new ReplyWebCredentialError('configuration')
  }
  return createReplyWebCredentials({ hmacKeys, sealKeys, now: input.now })
}
