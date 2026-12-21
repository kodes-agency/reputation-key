import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { z } from 'zod/v4'
import { ReplyWebCredentialError } from '#/shared/reply/reply-web-credential.server'
import { createReplyWebCredentialsFromEnv } from './reply-web-credentials.server'

const KEYS = Object.freeze({
  REPLY_WEB_HMAC_KEYS: `v1:${randomBytes(32).toString('hex')}`,
  REPLY_WEB_SEAL_KEYS: `s1:${randomBytes(32).toString('hex')}`,
})
const now = () => new Date('2026-12-16T10:00:00.000Z')
const scope = { organizationId: 'org-1', actorId: 'user-1' }
const claims = z.strictObject({ propertyId: z.string() })

function build(
  env: Readonly<{
    NODE_ENV: 'production' | 'development' | 'test'
    REPLY_WEB_HMAC_KEYS?: string
    REPLY_WEB_SEAL_KEYS?: string
  }>,
  enableJobs: boolean,
) {
  return createReplyWebCredentialsFromEnv({ env, enableJobs, now })
}

describe('reply web credentials at composition', () => {
  it('are unavailable on a web process until both keyrings are provisioned', () => {
    expect(build({ NODE_ENV: 'production' }, false)).toBeUndefined()
  })

  it('let two web processes with the same keys issue and redeem for each other', () => {
    const a = build({ NODE_ENV: 'production', ...KEYS }, false)!
    const b = build({ NODE_ENV: 'production', ...KEYS }, false)!
    const { credential } = a.purpose('settings-v1', claims).issue({
      scope,
      claims: { propertyId: 'p-1' },
      expiresAt: new Date(now().getTime() + 60_000),
    })

    expect(b.purpose('settings-v1', claims).redeem({ scope, credential })).toMatchObject({
      ok: true,
      claims: { propertyId: 'p-1' },
    })
    a.dispose()
    b.dispose()
  })

  it('never build on a worker, and a production worker refuses to boot holding them', () => {
    expect(build({ NODE_ENV: 'development', ...KEYS }, true)).toBeUndefined()
    expect(build({ NODE_ENV: 'production' }, true)).toBeUndefined()
    expect(() => build({ NODE_ENV: 'production', ...KEYS }, true)).toThrow(
      'Reply web credential keys are web-only',
    )
    expect(() =>
      build(
        { NODE_ENV: 'production', REPLY_WEB_SEAL_KEYS: KEYS.REPLY_WEB_SEAL_KEYS },
        true,
      ),
    ).toThrow('Reply web credential keys are web-only')
  })

  it('refuse one ring without the other instead of running half-configured', () => {
    for (const env of [
      { NODE_ENV: 'production' as const, REPLY_WEB_HMAC_KEYS: KEYS.REPLY_WEB_HMAC_KEYS },
      { NODE_ENV: 'test' as const, REPLY_WEB_SEAL_KEYS: KEYS.REPLY_WEB_SEAL_KEYS },
    ]) {
      expect(() => build(env, false)).toThrow(ReplyWebCredentialError)
    }
  })

  it('refuse malformed keys without naming them', () => {
    const bad = `${KEYS.REPLY_WEB_HMAC_KEYS},v1:${randomBytes(32).toString('hex')}`
    let caught: unknown
    try {
      build({ NODE_ENV: 'production', ...KEYS, REPLY_WEB_HMAC_KEYS: bad }, false)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ReplyWebCredentialError)
    expect(String(caught)).not.toContain(KEYS.REPLY_WEB_HMAC_KEYS.slice(3, 20))
  })
})
