import {
  createCipheriv,
  createDecipheriv,
  randomBytes as cryptoRandomBytes,
} from 'node:crypto'
import { z } from 'zod/v4'
import { parseReplyWebKeyring } from '#/shared/config/reply-web-keys'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import {
  createVersionedHmacKeyring,
  type VersionedHmacKeyring,
} from '#/shared/security/versioned-hmac-keyring'

/**
 * Sealed, purpose-bound credentials that the web hands to the browser and
 * redeems later on any web replica: `settings-v1`, `local-preview-v1` and
 * `reply-restore-v1` (Reputation) and `writer-preview-v1` (AI's wrapper around
 * the gateway-signed inner proof). Also keyed digests that let those claims
 * bind text, settings or frames without carrying them.
 *
 * Envelope: `rv1.<purpose>.<hmac key id>.<seal key id>.<nonce>.<ciphertext>.<tag>`,
 * binary fields unpadded base64url, at most 16 KiB. AES-256-GCM authenticates
 * the RFC 8785 header {version, purpose, both key IDs, organization, actor}; the
 * sealed plaintext is RFC 8785 {claims, iat, exp, mac} where mac is an
 * HMAC-SHA-256 over the header, times and claims under a per-purpose audience.
 * Organization and actor are never in the envelope: the redeemer supplies them
 * from its authenticated session, so another tenant or person fails decryption.
 *
 * The owner of each purpose supplies a strict claims schema. Claims must
 * survive that schema unchanged, on issue and on redeem, so a missing, extra,
 * rewritten or legacy claim is refused. Owners keep customer text and contact
 * values out of claims and bind them with `digest` instead. Comparing the
 * redeemed claims with current state stays with the owner.
 *
 * Web-only: composition builds this from validated settings; workers, queues
 * and the browser never hold it.
 */

const REPLY_WEB_CREDENTIAL_PURPOSES = [
  'settings-v1',
  'local-preview-v1',
  'reply-restore-v1',
  'writer-preview-v1',
] as const
export type ReplyWebCredentialPurpose = (typeof REPLY_WEB_CREDENTIAL_PURPOSES)[number]

export const REPLY_WEB_CREDENTIAL_MAX_ENCODED_LENGTH = 16_384
/** The draft window; owners cap it further by source and offer deadlines. */
export const REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS = 10 * 60_000
/** How far ahead of a reader another replica's issuing clock may run. */
const ISSUER_CLOCK_SKEW_MS = 30_000
const MIN_ENCODED_LENGTH_LIMIT = 256

const VERSION = 'rv1'
const NONCE_BYTES = 12
const TAG_BYTES = 16
const ENVELOPE =
  /^rv1\.([a-z][a-z0-9-]{0,39})\.([a-z][a-z0-9_-]{0,31})\.([a-z][a-z0-9_-]{0,31})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})$/
const SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const DIGEST_DOMAIN = /^[a-z][a-z0-9-]{0,40}-v[1-9][0-9]{0,2}$/
/** A versioned comparison domain such as `local-preview-text-v1`. */
const isDigestDomain = (domain: unknown): domain is string =>
  typeof domain === 'string' && DIGEST_DOMAIN.test(domain)
const DIGEST = /^([a-z][a-z0-9_-]{0,31})\.([A-Za-z0-9_-]{43})$/

/** A keyed digest as `<hmac key id>.<43 base64url>`; use it inside claim schemas. */
export const replyWebDigestSchema = z.string().regex(DIGEST)
export type ReplyWebDigest = string

export type ReplyWebCredentialScope = Readonly<{
  organizationId: string
  /** The authenticated actor issuing, and later redeeming, the credential. */
  actorId: string
}>

export type ReplyWebCredentialRefusal =
  /** Not an rv1 envelope of canonical fields. */
  | 'malformed'
  /** Longer than 16 KiB or the purpose's lower endpoint limit. */
  | 'too_large'
  /** A well-formed credential for another purpose. */
  | 'purpose'
  /** The redeemer's own scope is incomplete. */
  | 'scope'
  /** A key ID this process does not hold (never issued here, or retired). */
  | 'key'
  /** Failed authentication: tampering, another actor or tenant, other keys. */
  | 'invalid'
  | 'expired'
  /** Genuine, but the claims no longer satisfy the reader's schema exactly. */
  | 'claims'
  /** The service was disposed at shutdown. */
  | 'unavailable'

export type ReplyWebCredentialRedemption<T> =
  | Readonly<{ ok: true; claims: T; issuedAt: Date; expiresAt: Date }>
  | Readonly<{ ok: false; reason: ReplyWebCredentialRefusal }>

export type ReplyWebCredentialIssued = Readonly<{
  credential: string
  issuedAt: Date
  expiresAt: Date
}>

/** Typed issue and redeem for one purpose, handed to the context that owns it. */
export type ReplyWebCredentialHandle<T> = Readonly<{
  purpose: ReplyWebCredentialPurpose
  /** Throws ReplyWebCredentialError on inexact claims, a bad lifetime or size. */
  issue(
    input: Readonly<{ scope: ReplyWebCredentialScope; claims: T; expiresAt: Date }>,
  ): ReplyWebCredentialIssued
  redeem(
    input: Readonly<{ scope: ReplyWebCredentialScope; credential: string }>,
  ): ReplyWebCredentialRedemption<T>
}>

export type ReplyWebCredentials = Readonly<{
  purpose<T>(
    purpose: ReplyWebCredentialPurpose,
    claims: z.ZodType<T>,
    options?: Readonly<{ maxEncodedLength?: number }>,
  ): ReplyWebCredentialHandle<T>
  /**
   * A stable keyed digest of `value` (a string, or JSON compared in RFC 8785
   * form) under a versioned domain such as `local-preview-text-v1`. The same
   * key, domain and value always give the same digest; another domain never does.
   */
  digest(domain: string, value: unknown): ReplyWebDigest
  /** True when `digest` was made for this domain and value by a key still held. */
  digestMatches(domain: string, value: unknown, digest: string): boolean
  dispose(): void
}>

export type ReplyWebCredentialErrorCode = 'configuration' | 'issue' | 'unavailable'

const ERROR_MESSAGES: Readonly<Record<ReplyWebCredentialErrorCode, string>> = {
  configuration: 'Reply web credential keys are invalid',
  issue: 'Reply web credential cannot be issued',
  unavailable: 'Reply web credentials are unavailable',
}

/** Carries a fixed message only: never a key, claim or credential. */
export class ReplyWebCredentialError extends Error {
  readonly code: ReplyWebCredentialErrorCode
  constructor(code: ReplyWebCredentialErrorCode) {
    super(ERROR_MESSAGES[code])
    this.name = 'ReplyWebCredentialError'
    this.code = code
  }
}

type Header = Readonly<{
  version: typeof VERSION
  purpose: string
  signingKeyId: string
  sealingKeyId: string
  organizationId: string
  actorId: string
}>

const credentialAudience = (purpose: string) => `repkey/reply-web/credential/${purpose}`
const digestAudience = (domain: string) => `repkey/reply-web/digest/${domain}`

const isPurpose = (value: string): value is ReplyWebCredentialPurpose =>
  (REPLY_WEB_CREDENTIAL_PURPOSES as readonly string[]).includes(value)

const isCompleteScope = (scope: ReplyWebCredentialScope): boolean =>
  typeof scope?.organizationId === 'string' &&
  typeof scope.actorId === 'string' &&
  SCOPE_ID.test(scope.organizationId) &&
  SCOPE_ID.test(scope.actorId)

/** Canonical JSON, or null for a value with no canonical form. */
function canonical(value: unknown): string | null {
  try {
    return canonicalizeRfc8785(value)
  } catch {
    return null
  }
}

/** Unpadded base64url that round-trips exactly, so one byte string has one spelling. */
function decodeField(field: string): Buffer | null {
  const bytes = Buffer.from(field, 'base64url')
  return bytes.toString('base64url') === field ? bytes : null
}

/** The claims exactly as the schema accepts them, or null. */
function exactClaims<T>(schema: z.ZodType<T>, claims: unknown): T | null {
  const parsed = schema.safeParse(claims)
  if (!parsed.success) return null
  const before = canonical(claims)
  return before !== null && before === canonical(parsed.data) ? parsed.data : null
}

function macInput(header: Header, claims: unknown, iat: number, exp: number): string {
  return canonicalizeRfc8785({ ...header, claims, iat, exp })
}

function loadSealKeys(raw: string): Map<string, Buffer> {
  const entries = parseReplyWebKeyring(raw)
  if (!entries) throw new ReplyWebCredentialError('configuration')
  return new Map(entries.map((entry) => [entry.keyId, Buffer.from(entry.key, 'hex')]))
}

export function createReplyWebCredentials(
  input: Readonly<{
    hmacKeys: string
    sealKeys: string
    now: () => Date
    randomBytes?: (size: number) => Buffer
  }>,
): ReplyWebCredentials {
  const hmacEntries = parseReplyWebKeyring(input.hmacKeys)
  const sealEntries = parseReplyWebKeyring(input.sealKeys)
  if (!hmacEntries || !sealEntries) throw new ReplyWebCredentialError('configuration')
  const hmacKeys = new Set(hmacEntries.map((entry) => entry.key))
  if (sealEntries.some((entry) => hmacKeys.has(entry.key))) {
    throw new ReplyWebCredentialError('configuration')
  }
  const keyring: VersionedHmacKeyring = createVersionedHmacKeyring(input.hmacKeys)
  const seals = loadSealKeys(input.sealKeys)
  const activeSealId = sealEntries[0]!.keyId
  const heldHmacIds = new Set([keyring.activeVersion, ...keyring.retainedVersions])
  const randomBytes = input.randomBytes ?? cryptoRandomBytes
  let disposed = false

  const aad = (header: Header) => Buffer.from(canonicalizeRfc8785(header), 'utf8')

  function seal(header: Header, plaintext: string): string {
    const nonce = randomBytes(NONCE_BYTES)
    if (!Buffer.isBuffer(nonce) || nonce.length !== NONCE_BYTES) {
      throw new ReplyWebCredentialError('issue')
    }
    const cipher = createCipheriv('aes-256-gcm', seals.get(header.sealingKeyId)!, nonce)
    cipher.setAAD(aad(header))
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return [
      VERSION,
      header.purpose,
      header.signingKeyId,
      header.sealingKeyId,
      ...[nonce, ciphertext, tag].map((part) => part.toString('base64url')),
    ].join('.')
  }

  function open(header: Header, nonce: Buffer, ciphertext: Buffer, tag: Buffer) {
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        seals.get(header.sealingKeyId)!,
        nonce,
        { authTagLength: TAG_BYTES },
      )
      decipher.setAAD(aad(header))
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
        'utf8',
      )
    } catch {
      return null
    }
  }

  /** The sealed body when it is canonical, complete and correctly signed. */
  function authenticatedBody(header: Header, plaintext: string) {
    let body: unknown
    try {
      body = JSON.parse(plaintext)
    } catch {
      return null
    }
    if (canonical(body) !== plaintext || typeof body !== 'object' || body === null) {
      return null
    }
    const keys = Object.keys(body).sort()
    if (keys.join(',') !== 'claims,exp,iat,mac') return null
    const { claims, exp, iat, mac } = body as Record<string, unknown>
    if (
      !Number.isSafeInteger(iat) ||
      !Number.isSafeInteger(exp) ||
      typeof mac !== 'string'
    ) {
      return null
    }
    const signed = macInput(header, claims, iat as number, exp as number)
    if (
      !keyring.verify(
        credentialAudience(header.purpose),
        signed,
        header.signingKeyId,
        mac,
      )
    ) {
      return null
    }
    return { claims, iat: iat as number, exp: exp as number }
  }

  function redeem<T>(
    purpose: ReplyWebCredentialPurpose,
    schema: z.ZodType<T>,
    maxEncodedLength: number,
    request: Readonly<{ scope: ReplyWebCredentialScope; credential: string }>,
  ): ReplyWebCredentialRedemption<T> {
    const refuse = (reason: ReplyWebCredentialRefusal) =>
      Object.freeze({ ok: false as const, reason })
    if (disposed) return refuse('unavailable')
    const credential = request.credential
    if (typeof credential !== 'string') return refuse('malformed')
    if (credential.length > maxEncodedLength) return refuse('too_large')
    const match = ENVELOPE.exec(credential)
    if (!match) return refuse('malformed')
    const [, headerPurpose, signingKeyId, sealingKeyId, nonceField, bodyField, tagField] =
      match
    const nonce = decodeField(nonceField!)
    const ciphertext = decodeField(bodyField!)
    const tag = decodeField(tagField!)
    if (!nonce || !ciphertext || !tag || ciphertext.length === 0) {
      return refuse('malformed')
    }
    if (headerPurpose !== purpose) return refuse('purpose')
    if (!isCompleteScope(request.scope)) return refuse('scope')
    if (!heldHmacIds.has(signingKeyId!) || !seals.has(sealingKeyId!)) return refuse('key')

    const header: Header = {
      version: VERSION,
      purpose,
      signingKeyId: signingKeyId!,
      sealingKeyId: sealingKeyId!,
      organizationId: request.scope.organizationId,
      actorId: request.scope.actorId,
    }
    const plaintext = open(header, nonce, ciphertext, tag)
    const body = plaintext === null ? null : authenticatedBody(header, plaintext)
    if (!body) return refuse('invalid')
    const now = input.now().getTime()
    if (
      body.exp <= body.iat ||
      body.exp - body.iat > REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS ||
      body.iat > now + ISSUER_CLOCK_SKEW_MS
    ) {
      return refuse('invalid')
    }
    if (now >= body.exp) return refuse('expired')
    const claims = exactClaims(schema, body.claims)
    if (claims === null) return refuse('claims')
    return Object.freeze({
      ok: true as const,
      claims,
      issuedAt: new Date(body.iat),
      expiresAt: new Date(body.exp),
    })
  }

  function issue<T>(
    purpose: ReplyWebCredentialPurpose,
    schema: z.ZodType<T>,
    maxEncodedLength: number,
    request: Readonly<{ scope: ReplyWebCredentialScope; claims: T; expiresAt: Date }>,
  ): ReplyWebCredentialIssued {
    if (disposed) throw new ReplyWebCredentialError('unavailable')
    const iat = input.now().getTime()
    const exp =
      request.expiresAt instanceof Date ? request.expiresAt.getTime() : Number.NaN
    if (
      !isCompleteScope(request.scope) ||
      !Number.isSafeInteger(iat) ||
      !Number.isSafeInteger(exp) ||
      exp <= iat ||
      exp - iat > REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS
    ) {
      throw new ReplyWebCredentialError('issue')
    }
    const claims = exactClaims(schema, request.claims)
    if (claims === null) throw new ReplyWebCredentialError('issue')
    const header: Header = {
      version: VERSION,
      purpose,
      signingKeyId: keyring.activeVersion,
      sealingKeyId: activeSealId,
      organizationId: request.scope.organizationId,
      actorId: request.scope.actorId,
    }
    const { digest: mac } = keyring.sign(
      credentialAudience(purpose),
      macInput(header, claims, iat, exp),
    )
    const credential = seal(header, canonicalizeRfc8785({ claims, iat, exp, mac }))
    if (credential.length > maxEncodedLength) throw new ReplyWebCredentialError('issue')
    return Object.freeze({
      credential,
      issuedAt: new Date(iat),
      expiresAt: new Date(exp),
    })
  }

  return Object.freeze({
    purpose<T>(
      purpose: ReplyWebCredentialPurpose,
      schema: z.ZodType<T>,
      options: Readonly<{ maxEncodedLength?: number }> = {},
    ): ReplyWebCredentialHandle<T> {
      const limit = options.maxEncodedLength ?? REPLY_WEB_CREDENTIAL_MAX_ENCODED_LENGTH
      if (
        !isPurpose(purpose) ||
        !Number.isSafeInteger(limit) ||
        limit < MIN_ENCODED_LENGTH_LIMIT ||
        limit > REPLY_WEB_CREDENTIAL_MAX_ENCODED_LENGTH
      ) {
        throw new ReplyWebCredentialError('configuration')
      }
      return Object.freeze({
        purpose,
        issue: (request) => issue(purpose, schema, limit, request),
        redeem: (request) => redeem(purpose, schema, limit, request),
      })
    },
    digest(domain: string, value: unknown): ReplyWebDigest {
      if (disposed) throw new ReplyWebCredentialError('unavailable')
      const text = canonical(value)
      if (!isDigestDomain(domain) || text === null) {
        throw new ReplyWebCredentialError('issue')
      }
      const signed = keyring.sign(digestAudience(domain), text)
      return `${signed.keyVersion}.${signed.digest}`
    },
    digestMatches(domain: string, value: unknown, digest: string): boolean {
      if (disposed || !isDigestDomain(domain) || typeof digest !== 'string') {
        return false
      }
      const match = DIGEST.exec(digest)
      const text = canonical(value)
      if (!match || text === null) return false
      return keyring.verify(digestAudience(domain), text, match[1]!, match[2]!)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      keyring.dispose()
      for (const key of seals.values()) key.fill(0)
      seals.clear()
    },
  })
}
