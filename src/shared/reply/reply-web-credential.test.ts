import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { z } from 'zod/v4'
import {
  REPLY_WEB_CREDENTIAL_MAX_ENCODED_LENGTH,
  REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS,
  ReplyWebCredentialError,
  createReplyWebCredentials,
  replyWebDigestSchema,
  type ReplyWebCredentialScope,
  type ReplyWebCredentials,
} from './reply-web-credential.server'

// Invented key material: every test process makes its own.
const hex = () => randomBytes(32).toString('hex')
const HMAC_V1 = `v1:${hex()}`
const HMAC_V2 = `v2:${hex()}`
const SEAL_V1 = `s1:${hex()}`
const SEAL_V2 = `s2:${hex()}`

const T0 = new Date('2026-12-16T10:00:00.000Z')
const SCOPE: ReplyWebCredentialScope = Object.freeze({
  organizationId: '0b6f7c1e-5d2a-4f43-9b8e-1f3d2c4b5a69',
  actorId: 'user_9QmZ2c7RkT',
})
const OTHER_ACTOR: ReplyWebCredentialScope = Object.freeze({
  ...SCOPE,
  actorId: 'user_7XpA4b1LwS',
})
const OTHER_ORGANIZATION: ReplyWebCredentialScope = Object.freeze({
  ...SCOPE,
  organizationId: '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
})

const previewClaims = z.strictObject({
  propertyId: z.uuid(),
  reviewRevision: z.number().int().positive(),
  preparation: z.enum(['automatic', 'explicit']),
  textDigest: replyWebDigestSchema,
})
type PreviewClaims = z.infer<typeof previewClaims>

const settingsClaims = z.strictObject({
  propertyId: z.uuid(),
  fromVersion: z.number().int().nonnegative(),
})

const writerClaims = z.strictObject({
  innerProof: z.string().min(1).max(12_000),
})

const minutes = (count: number) => count * 60_000

function service(
  input: Partial<{
    hmacKeys: string
    sealKeys: string
    now: () => Date
    randomBytes: (size: number) => Buffer
  }> = {},
): ReplyWebCredentials {
  return createReplyWebCredentials({
    hmacKeys: input.hmacKeys ?? HMAC_V1,
    sealKeys: input.sealKeys ?? SEAL_V1,
    now: input.now ?? (() => T0),
    ...(input.randomBytes ? { randomBytes: input.randomBytes } : {}),
  })
}

function claimsFor(credentials: ReplyWebCredentials): PreviewClaims {
  return {
    propertyId: '7d1c3b2a-9e8f-4a6b-8c5d-3e2f1a0b9c8d',
    reviewRevision: 4,
    preparation: 'automatic',
    textDigest: credentials.digest(
      'local-preview-text-v1',
      'Thank you for staying with us.',
    ),
  }
}

function issuePreview(
  credentials: ReplyWebCredentials,
  overrides: Partial<{ scope: ReplyWebCredentialScope; expiresAt: Date }> = {},
) {
  return credentials.purpose('local-preview-v1', previewClaims).issue({
    scope: overrides.scope ?? SCOPE,
    claims: claimsFor(credentials),
    expiresAt: overrides.expiresAt ?? new Date(T0.getTime() + minutes(10)),
  })
}

/** Replace one dot-separated envelope field, keeping the others. */
function withField(credential: string, index: number, value: string): string {
  const fields = credential.split('.')
  fields[index] = value
  return fields.join('.')
}

/** Flip one bit inside a base64url field and re-encode it canonically. */
function flipBit(field: string): string {
  const bytes = Buffer.from(field, 'base64url')
  bytes[0] = bytes[0]! ^ 0x01
  return bytes.toString('base64url')
}

describe('a sealed reply web credential', () => {
  it('is redeemed by another web process holding the same keys, with the exact claims and times', () => {
    const issuer = service()
    const reader = service({ now: () => new Date(T0.getTime() + minutes(9)) })
    const issued = issuePreview(issuer)

    const redeemed = reader
      .purpose('local-preview-v1', previewClaims)
      .redeem({ scope: SCOPE, credential: issued.credential })

    expect(redeemed).toEqual({
      ok: true,
      claims: claimsFor(issuer),
      issuedAt: T0,
      expiresAt: new Date(T0.getTime() + minutes(10)),
    })
  })

  it('is an rv1 envelope of seven fields whose claims cannot be read without the keys', () => {
    const credentials = service()
    const { credential } = issuePreview(credentials)
    const fields = credential.split('.')

    expect(fields.slice(0, 4)).toEqual(['rv1', 'local-preview-v1', 'v1', 's1'])
    expect(Buffer.from(fields[4]!, 'base64url')).toHaveLength(12)
    expect(Buffer.from(fields[6]!, 'base64url')).toHaveLength(16)
    expect(credential).toMatch(/^[A-Za-z0-9._-]+$/)
    const decoded = fields
      .slice(4)
      .map((field) => Buffer.from(field, 'base64url').toString('latin1'))
      .join('')
    for (const secret of ['automatic', '7d1c3b2a', SCOPE.actorId, 'propertyId']) {
      expect(credential).not.toContain(secret)
      expect(decoded).not.toContain(secret)
    }
  })

  it('uses a fresh nonce, so the same claims never produce the same credential', () => {
    const credentials = service()
    expect(issuePreview(credentials).credential).not.toBe(
      issuePreview(credentials).credential,
    )
  })

  it('refuses a nonce source that does not return twelve bytes', () => {
    const credentials = service({ randomBytes: () => Buffer.alloc(8, 7) })
    expect(() => issuePreview(credentials)).toThrow(ReplyWebCredentialError)
  })
})

describe('purpose and scope', () => {
  it('refuses a credential redeemed under another purpose, even with an accepting schema', () => {
    const credentials = service()
    const issued = credentials.purpose('settings-v1', settingsClaims).issue({
      scope: SCOPE,
      claims: { propertyId: '7d1c3b2a-9e8f-4a6b-8c5d-3e2f1a0b9c8d', fromVersion: 3 },
      expiresAt: new Date(T0.getTime() + minutes(5)),
    })

    for (const purpose of ['local-preview-v1', 'reply-restore-v1'] as const) {
      expect(
        credentials
          .purpose(purpose, settingsClaims)
          .redeem({ scope: SCOPE, credential: issued.credential }),
      ).toEqual({ ok: false, reason: 'purpose' })
    }
  })

  it('refuses a header relabelled to another purpose: the label is authenticated', () => {
    const credentials = service()
    const issued = credentials.purpose('settings-v1', settingsClaims).issue({
      scope: SCOPE,
      claims: { propertyId: '7d1c3b2a-9e8f-4a6b-8c5d-3e2f1a0b9c8d', fromVersion: 3 },
      expiresAt: new Date(T0.getTime() + minutes(5)),
    })
    const relabelled = withField(issued.credential, 1, 'reply-restore-v1')

    expect(
      credentials
        .purpose('reply-restore-v1', settingsClaims)
        .redeem({ scope: SCOPE, credential: relabelled }),
    ).toEqual({ ok: false, reason: 'invalid' })
  })

  it('accepts only the purposes Reputation and AI deliver on the web', () => {
    const credentials = service()
    for (const purpose of ['permission-review-v1', 'reply-draft-v5', 'settings-v2', '']) {
      expect(() => credentials.purpose(purpose as 'settings-v1', settingsClaims)).toThrow(
        ReplyWebCredentialError,
      )
    }
  })

  it('refuses another actor or another organization', () => {
    const credentials = service()
    const { credential } = issuePreview(credentials)
    const handle = credentials.purpose('local-preview-v1', previewClaims)

    expect(handle.redeem({ scope: OTHER_ACTOR, credential })).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(handle.redeem({ scope: OTHER_ORGANIZATION, credential })).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })

  it('refuses to issue for, or redeem under, an incomplete scope', () => {
    const credentials = service()
    const handle = credentials.purpose('local-preview-v1', previewClaims)
    for (const scope of [
      { ...SCOPE, actorId: '' },
      { ...SCOPE, organizationId: ' ' },
      { ...SCOPE, actorId: 'a'.repeat(129) },
      { ...SCOPE, actorId: 'user\u0000x' },
    ]) {
      expect(() => issuePreview(credentials, { scope })).toThrow(ReplyWebCredentialError)
    }
    const { credential } = issuePreview(credentials)
    expect(handle.redeem({ scope: { ...SCOPE, actorId: '' }, credential })).toEqual({
      ok: false,
      reason: 'scope',
    })
  })
})

describe('the claims', () => {
  it('must match the owner’s schema exactly when issued', () => {
    const credentials = service()
    const handle = credentials.purpose('local-preview-v1', previewClaims)
    const base = claimsFor(credentials)
    const expiresAt = new Date(T0.getTime() + minutes(10))

    for (const claims of [
      { ...base, extra: true },
      { ...base, preparation: 'promoted' },
      { propertyId: base.propertyId, reviewRevision: 4, preparation: 'explicit' },
    ]) {
      expect(() =>
        handle.issue({ scope: SCOPE, claims: claims as PreviewClaims, expiresAt }),
      ).toThrow(ReplyWebCredentialError)
    }
  })

  it('refuses a schema that would silently strip or rewrite a claim', () => {
    const credentials = service()
    const stripping = z.object({ propertyId: z.uuid() })
    const rewriting = z.strictObject({
      propertyId: z.uuid().transform((id) => id.toUpperCase()),
    })
    const expiresAt = new Date(T0.getTime() + minutes(1))

    expect(() =>
      credentials.purpose('settings-v1', stripping).issue({
        scope: SCOPE,
        claims: {
          propertyId: '7d1c3b2a-9e8f-4a6b-8c5d-3e2f1a0b9c8d',
          legacy: 1,
        } as never,
        expiresAt,
      }),
    ).toThrow(ReplyWebCredentialError)
    expect(() =>
      credentials.purpose('settings-v1', rewriting).issue({
        scope: SCOPE,
        claims: { propertyId: '7d1c3b2a-9e8f-4a6b-8c5d-3e2f1a0b9c8d' },
        expiresAt,
      }),
    ).toThrow(ReplyWebCredentialError)
  })

  it('refuses a genuine credential whose claims no longer satisfy the reader’s schema', () => {
    const credentials = service()
    const { credential } = issuePreview(credentials)
    const narrower = previewClaims.extend({ preparation: z.literal('explicit') })

    expect(
      credentials
        .purpose('local-preview-v1', narrower)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'claims' })
    expect(
      credentials
        .purpose('local-preview-v1', previewClaims.omit({ textDigest: true }))
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'claims' })
  })

  it('carries an inner gateway proof intact inside a writer preview', () => {
    const credentials = service()
    const innerProof = `rd5.${randomBytes(3_000).toString('base64url')}`
    const handle = credentials.purpose('writer-preview-v1', writerClaims)
    const issued = handle.issue({
      scope: SCOPE,
      claims: { innerProof },
      expiresAt: new Date(T0.getTime() + minutes(10)),
    })

    expect(issued.credential.length).toBeLessThanOrEqual(
      REPLY_WEB_CREDENTIAL_MAX_ENCODED_LENGTH,
    )
    expect(issued.credential).not.toContain(innerProof.slice(4, 40))
    const redeemed = handle.redeem({ scope: SCOPE, credential: issued.credential })
    expect(redeemed.ok && redeemed.claims.innerProof).toBe(innerProof)
  })
})

describe('lifetime', () => {
  it('ends strictly at the deadline', () => {
    const issuer = service()
    const { credential } = issuePreview(issuer, {
      expiresAt: new Date(T0.getTime() + minutes(2)),
    })
    const at = (ms: number) =>
      service({ now: () => new Date(T0.getTime() + ms) })
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential })

    expect(at(minutes(2) - 1).ok).toBe(true)
    expect(at(minutes(2))).toEqual({ ok: false, reason: 'expired' })
    expect(at(minutes(60))).toEqual({ ok: false, reason: 'expired' })
  })

  it('is never issued for longer than ten minutes, already expired, or at a fractional time', () => {
    const credentials = service()
    for (const expiresAt of [
      new Date(T0.getTime() + REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS + 1),
      T0,
      new Date(T0.getTime() - 1),
      new Date(Number.NaN),
    ]) {
      expect(() => issuePreview(credentials, { expiresAt })).toThrow(
        ReplyWebCredentialError,
      )
    }
    expect(REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS).toBe(minutes(10))
  })

  it('refuses a credential issued by a clock far ahead of the reader', () => {
    const ahead = service({ now: () => new Date(T0.getTime() + minutes(3)) })
    const { credential } = ahead.purpose('local-preview-v1', previewClaims).issue({
      scope: SCOPE,
      claims: claimsFor(ahead),
      expiresAt: new Date(T0.getTime() + minutes(13)),
    })

    expect(
      service()
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('keys', () => {
  it('refuses a credential from a deployment with other keys under the same IDs', () => {
    const { credential } = issuePreview(service())
    const otherDeployment = service({ hmacKeys: `v1:${hex()}`, sealKeys: `s1:${hex()}` })

    expect(
      otherDeployment
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses a credential sealed correctly but signed with another HMAC key', () => {
    const forger = service({ hmacKeys: `v1:${hex()}` })
    const forged = forger.purpose('local-preview-v1', previewClaims).issue({
      scope: SCOPE,
      claims: { ...claimsFor(service()) },
      expiresAt: new Date(T0.getTime() + minutes(10)),
    })

    expect(
      service()
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential: forged.credential }),
    ).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses a key ID the reader does not hold', () => {
    const { credential } = issuePreview(service({ hmacKeys: HMAC_V2, sealKeys: SEAL_V2 }))

    expect(
      service()
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'key' })
  })

  it('rotates: verify-only first, then switch issuers, then retire the old key', () => {
    // Every reader holds v1 active and the new v2 for verification only.
    const distributed = service({
      hmacKeys: `${HMAC_V1},${HMAC_V2}`,
      sealKeys: `${SEAL_V1},${SEAL_V2}`,
    })
    const oldIssue = issuePreview(service()).credential
    expect(oldIssue.split('.').slice(2, 4)).toEqual(['v1', 's1'])

    // Issuers switch to v2 once every reader holds it.
    const switched = service({
      hmacKeys: `${HMAC_V2},${HMAC_V1}`,
      sealKeys: `${SEAL_V2},${SEAL_V1}`,
    })
    const newIssue = issuePreview(switched).credential
    expect(newIssue.split('.').slice(2, 4)).toEqual(['v2', 's2'])

    const redeem = (reader: ReplyWebCredentials, credential: string) =>
      reader
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }).ok
    expect(redeem(distributed, oldIssue)).toBe(true)
    expect(redeem(distributed, newIssue)).toBe(true)
    expect(redeem(switched, oldIssue)).toBe(true)

    // Retiring v1 rejects anything still outstanding under it.
    const retired = service({ hmacKeys: HMAC_V2, sealKeys: SEAL_V2 })
    expect(redeem(retired, newIssue)).toBe(true)
    expect(
      retired
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential: oldIssue }),
    ).toEqual({ ok: false, reason: 'key' })
  })

  it.each([
    [
      'the same key in both rings',
      `v1:${'1f'.repeat(16)}${'2e'.repeat(16)}`,
      `s1:${'1f'.repeat(16)}${'2e'.repeat(16)}`,
    ],
    ['a repeated key inside one ring', `${HMAC_V1},v2:${HMAC_V1.slice(3)}`, SEAL_V1],
    ['three entries', `${HMAC_V1},${HMAC_V2},v3:${hex()}`, SEAL_V1],
    ['a repeated version', `${HMAC_V1},v1:${hex()}`, SEAL_V1],
    ['upper-case hex', HMAC_V1.toUpperCase(), SEAL_V1],
    ['a short key', HMAC_V1.slice(0, -2), SEAL_V1],
    ['an empty seal ring', HMAC_V1, ''],
    ['a padded entry', ` ${HMAC_V1}`, SEAL_V1],
  ])('refuses %s, naming no key', (_label, hmacKeys, sealKeys) => {
    let caught: unknown
    try {
      service({ hmacKeys, sealKeys })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ReplyWebCredentialError)
    expect(String((caught as Error).message)).not.toMatch(/[a-f0-9]{16}/i)
  })
})

describe('tampering and limits', () => {
  it('refuses any altered field', () => {
    const credentials = service()
    const { credential } = issuePreview(credentials)
    const handle = credentials.purpose('local-preview-v1', previewClaims)
    const fields = credential.split('.')

    for (const index of [4, 5, 6] as const) {
      const altered = withField(credential, index, flipBit(fields[index]!))
      expect(handle.redeem({ scope: SCOPE, credential: altered })).toEqual({
        ok: false,
        reason: 'invalid',
      })
    }
    expect(
      handle.redeem({ scope: SCOPE, credential: withField(credential, 3, 's2') }),
    ).toEqual({ ok: false, reason: 'key' })
  })

  it.each([
    ['an empty string', ''],
    [
      'another version',
      'rv2.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AA.AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'a missing field',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'an extra field',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AA.AAAAAAAAAAAAAAAAAAAAAA.AA',
    ],
    [
      'padding',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AA==.AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'standard base64',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAA+.AA.AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'a short nonce',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAA.AA.AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'a short tag',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AA.AAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'non-canonical trailing bits',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AB.AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'an empty ciphertext',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA..AAAAAAAAAAAAAAAAAAAAAA',
    ],
    [
      'non-ASCII text',
      'rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.AÄ.AAAAAAAAAAAAAAAAAAAAAA',
    ],
  ])('refuses %s as malformed', (_label, credential) => {
    expect(
      service()
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'malformed' })
  })

  it('refuses anything longer than 16 KiB before decoding it', () => {
    const credential = `rv1.local-preview-v1.v1.s1.AAAAAAAAAAAAAAAA.${'A'.repeat(16_400)}.AAAAAAAAAAAAAAAAAAAAAA`
    expect(
      service()
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'too_large' })
    expect(REPLY_WEB_CREDENTIAL_MAX_ENCODED_LENGTH).toBe(16_384)
  })

  it('applies a lower endpoint limit to both issue and redeem', () => {
    const credentials = service()
    const wide = credentials.purpose('writer-preview-v1', writerClaims)
    const narrow = credentials.purpose('writer-preview-v1', writerClaims, {
      maxEncodedLength: 512,
    })
    const big = wide.issue({
      scope: SCOPE,
      claims: { innerProof: 'p'.repeat(600) },
      expiresAt: new Date(T0.getTime() + minutes(1)),
    })

    expect(narrow.redeem({ scope: SCOPE, credential: big.credential })).toEqual({
      ok: false,
      reason: 'too_large',
    })
    expect(() =>
      narrow.issue({
        scope: SCOPE,
        claims: { innerProof: 'p'.repeat(600) },
        expiresAt: new Date(T0.getTime() + minutes(1)),
      }),
    ).toThrow(ReplyWebCredentialError)
    expect(() =>
      credentials.purpose('writer-preview-v1', writerClaims, {
        maxEncodedLength: 20_000,
      }),
    ).toThrow(ReplyWebCredentialError)
  })

  it('refuses to issue claims that would exceed the envelope limit', () => {
    expect(() =>
      service()
        .purpose('writer-preview-v1', z.strictObject({ innerProof: z.string() }))
        .issue({
          scope: SCOPE,
          claims: { innerProof: 'p'.repeat(13_000) },
          expiresAt: new Date(T0.getTime() + minutes(1)),
        }),
    ).toThrow(ReplyWebCredentialError)
  })
})

describe('keyed digests', () => {
  it('are stable across processes holding the same key and differ by domain', () => {
    const a = service()
    const b = service({ now: () => new Date(T0.getTime() + minutes(30)) })
    const text = 'Thank you for staying with us.'

    expect(a.digest('local-preview-text-v1', text)).toBe(
      b.digest('local-preview-text-v1', text),
    )
    expect(a.digest('local-preview-text-v1', text)).not.toBe(
      a.digest('restore-text-v1', text),
    )
    expect(a.digest('local-preview-text-v1', text)).not.toBe(
      service({ hmacKeys: `v1:${hex()}` }).digest('local-preview-text-v1', text),
    )
    expect(
      replyWebDigestSchema.safeParse(a.digest('settings-v1', { a: 1 })).success,
    ).toBe(true)
  })

  it('compare structured values by their canonical form, not key order', () => {
    const credentials = service()
    const digest = credentials.digest('settings-v1', {
      voice: 3,
      brand: 2,
      parts: ['a', 'b'],
    })

    expect(
      credentials.digestMatches(
        'settings-v1',
        { parts: ['a', 'b'], brand: 2, voice: 3 },
        digest,
      ),
    ).toBe(true)
    expect(
      credentials.digestMatches(
        'settings-v1',
        { parts: ['b', 'a'], brand: 2, voice: 3 },
        digest,
      ),
    ).toBe(false)
    expect(
      credentials.digestMatches(
        'frame-v1',
        { voice: 3, brand: 2, parts: ['a', 'b'] },
        digest,
      ),
    ).toBe(false)
  })

  it('distinguish a string from the same characters inside a structure', () => {
    const credentials = service()
    expect(credentials.digest('body-v1', '1')).not.toBe(credentials.digest('body-v1', 1))
  })

  it('still match under a retained key after issuers switch, and not after it retires', () => {
    const before = service().digest('body-v1', 'A reply.')
    const switched = service({
      hmacKeys: `${HMAC_V2},${HMAC_V1}`,
      sealKeys: `${SEAL_V2},${SEAL_V1}`,
    })

    expect(switched.digestMatches('body-v1', 'A reply.', before)).toBe(true)
    expect(switched.digest('body-v1', 'A reply.')).not.toBe(before)
    expect(
      service({ hmacKeys: HMAC_V2, sealKeys: SEAL_V2 }).digestMatches(
        'body-v1',
        'A reply.',
        before,
      ),
    ).toBe(false)
  })

  it('refuse an unversioned or malformed domain and a malformed digest', () => {
    const credentials = service()
    for (const domain of [
      'body',
      'Body-v1',
      'body-v0',
      'reply/body-v1',
      `${'a'.repeat(60)}-v1`,
    ]) {
      expect(() => credentials.digest(domain, 'x')).toThrow(ReplyWebCredentialError)
    }
    expect(credentials.digestMatches('body-v1', 'x', 'v1.short')).toBe(false)
    expect(credentials.digestMatches('body-v1', 'x', 'not a digest')).toBe(false)
  })
})

describe('disposal', () => {
  it('ends issue, redeem and digests at process shutdown', () => {
    const credentials = service()
    const { credential } = issuePreview(credentials)
    const digest = credentials.digest('body-v1', 'x')
    credentials.dispose()
    credentials.dispose()

    expect(() => issuePreview(credentials)).toThrow(ReplyWebCredentialError)
    expect(
      credentials
        .purpose('local-preview-v1', previewClaims)
        .redeem({ scope: SCOPE, credential }),
    ).toEqual({ ok: false, reason: 'unavailable' })
    expect(() => credentials.digest('body-v1', 'x')).toThrow(ReplyWebCredentialError)
    expect(credentials.digestMatches('body-v1', 'x', digest)).toBe(false)
  })
})
