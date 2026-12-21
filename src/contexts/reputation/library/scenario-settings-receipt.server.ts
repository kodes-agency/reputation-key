import { z } from 'zod/v4'
import {
  REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS,
  ReplyWebCredentialError,
  replyWebDigestSchema,
  type ReplyWebCredentialHandle,
  type ReplyWebCredentials,
} from '#/shared/reply/reply-web-credential.server'
import type { ScenarioActor } from './reply-library-repository.port.server'
import { SETTINGS_CONFIRMATION_MAX_LENGTH } from './scenario-voice.contracts'

/**
 * The sealed `settings-v1` confirmation for a manual property voice change.
 * The envelope authenticates the organisation and actor; the claims carry only
 * the property ID, both versions and one keyed digest of everything the admin
 * saw. Names, contact values, wording and the comparison stay out of it, so a
 * replica holding the same keys compares a fresh recomputation instead.
 */
const COMMITMENT_DOMAIN = 'property-voice-manual-v1'

const claimsSchema = z.strictObject({
  propertyId: z.uuid(),
  accountVersion: z.int().nonnegative(),
  propertyVersion: z.int().nonnegative(),
  commitment: replyWebDigestSchema,
})
type SettingsClaims = z.infer<typeof claimsSchema>

export type SettingsReceiptBinding = Readonly<{
  actor: ScenarioActor
  accountVersion: number
  propertyVersion: number
  /** Everything the confirmation covers; JSON, compared in canonical form. */
  commitment: unknown
}>

/** JSON drops absent optional fields, so one meaning has one canonical form. */
const jsonValue = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

const scopeOf = ({ organizationId, actorId }: ScenarioActor) => ({
  organizationId,
  actorId,
})

function handle(
  credentials: ReplyWebCredentials,
): ReplyWebCredentialHandle<SettingsClaims> {
  return credentials.purpose('settings-v1', claimsSchema, {
    maxEncodedLength: SETTINGS_CONFIRMATION_MAX_LENGTH,
  })
}

/** Null when the credential service cannot issue (disposed, bad scope or clock). */
export function issueSettingsReceipt(
  credentials: ReplyWebCredentials,
  binding: SettingsReceiptBinding,
  expiresAt: Date,
): string | null {
  try {
    const { actor, accountVersion, propertyVersion } = binding
    const commitment = credentials.digest(
      COMMITMENT_DOMAIN,
      jsonValue(binding.commitment),
    )
    return handle(credentials).issue({
      scope: scopeOf(actor),
      claims: {
        propertyId: actor.propertyId,
        accountVersion,
        propertyVersion,
        commitment,
      },
      expiresAt,
    }).credential
  } catch (error) {
    if (error instanceof ReplyWebCredentialError) return null
    throw error
  }
}

/**
 * True only for a genuine, unexpired settings-v1 receipt issued to this actor
 * in this organisation for this property, both versions and an identical
 * commitment, under a signing key this process still holds.
 */
export function settingsReceiptMatches(
  credentials: ReplyWebCredentials,
  binding: SettingsReceiptBinding,
  receipt: string,
  now: number,
): boolean {
  try {
    const redeemed = handle(credentials).redeem({
      scope: scopeOf(binding.actor),
      credential: receipt,
    })
    if (!redeemed.ok) return false
    const { claims, issuedAt, expiresAt } = redeemed
    return (
      expiresAt.getTime() > now &&
      expiresAt.getTime() - issuedAt.getTime() <= REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS &&
      claims.propertyId === binding.actor.propertyId &&
      claims.accountVersion === binding.accountVersion &&
      claims.propertyVersion === binding.propertyVersion &&
      credentials.digestMatches(
        COMMITMENT_DOMAIN,
        jsonValue(binding.commitment),
        claims.commitment,
      )
    )
  } catch (error) {
    if (error instanceof ReplyWebCredentialError) return false
    throw error
  }
}
