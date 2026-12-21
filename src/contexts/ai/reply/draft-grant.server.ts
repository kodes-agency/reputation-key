import { and, eq, inArray, isNull } from 'drizzle-orm'
import {
  aiExecutionControlHeads as controls,
  aiPropertyProcessingProfiles as profiles,
  merchantAiEnablement as consents,
  properties,
} from '#/shared/db/schema'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import { REPLY_DRAFTING_V3 as draft } from '#/shared/domain/reply-drafting-v3'
import { AI_REDACTION_PROFILE_VERSION } from '#/shared/ai-redaction/ai-deterministic-redactor'
import {
  runtimeBindingFor,
  runtimeCoversNotice,
  type AiRuntimePolicy,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { resolveAiProcessingCell } from '../domain/rules'
import type { AiPropertyProcessingProfile } from '../domain/types'
import { merchantAuthorization } from '../consent/ai-authorization.adapter.server'
import { replyDraftingConsent } from './read-reply-drafting-consent.server'

type Scope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  sourceEpoch: number
}>
export type AuthorizeDraftAccess = (
  tx: Tx,
  input: Omit<Scope, 'sourceEpoch'> & {
    actor: AuthContext
    consent: NonNullable<ReturnType<typeof replyDraftingConsent>>
  },
  at: Date,
) => Promise<false | Readonly<{ expiresAtEpochMillis: number | null }>>

export type DraftAuthorityDependencies = Readonly<{
  now: () => Date
  authorize: AuthorizeDraftAccess
  appliesTo?: (scope: Scope) => boolean
  policy: AiRuntimePolicy
}>

/** Observe a held processing profile, never provisioning or refreshing it
 * during an editor read, comparison, or a request for a local reply. */
export async function lockedDraftProfile(
  tx: Tx,
  input: Scope,
): Promise<AiPropertyProcessingProfile | null> {
  const { organizationId, propertyId, sourceEpoch } = input
  const [row] = await tx
    .select({
      profile: profiles,
      country: properties.countryCode,
      timezone: properties.timezone,
    })
    .from(properties)
    .innerJoin(
      profiles,
      and(
        eq(profiles.organizationId, properties.organizationId),
        eq(profiles.propertyId, properties.id),
      ),
    )
    .where(
      and(
        eq(properties.organizationId, organizationId),
        eq(properties.id, propertyId),
        isNull(properties.deletedAt),
        eq(properties.lifecycleState, 'active'),
        eq(properties.sourceEpoch, sourceEpoch),
      ),
    )
    .for('share')
  if (!row?.country) return null
  const { profile, country, timezone } = row
  const cell = resolveAiProcessingCell({ countryCode: country, timezone })
  if (
    cell.status !== 'available' ||
    profile.sourceEpoch !== sourceEpoch ||
    profile.lifecycleState !== 'active' ||
    profile.timezone !== timezone ||
    profile.countryCode !== country ||
    profile.processingRegion !== cell.processingRegion ||
    profile.providerDeploymentProfileVersion !== draft.deployment ||
    cell.providerDeploymentProfileVersion !== draft.deployment ||
    profile.routingPolicyVersion !== cell.routingPolicyVersion
  )
    return null
  return {
    organizationId,
    propertyId,
    sourceEpoch,
    countryCode: country,
    timezone,
    lifecycleState: 'active',
    processingRegion: cell.processingRegion,
    routingPolicyVersion: cell.routingPolicyVersion,
    profileVersion: profile.profileVersion,
  }
}

async function currentStopFence(tx: Tx) {
  const providerKey = 'provider:' + draft.deployment
  const heads = await tx
    .select()
    .from(controls)
    .where(
      inArray(controls.scopeKey, ['global', providerKey, 'capability:reply_drafting']),
    )
    .orderBy(controls.scopeKey)
    // A stop can hold these rows while draining affected replies. Abort
    // this transaction on contention, so it releases the Reply lock and
    // never interprets a concurrent stop as a committed withdrawal.
    .for('share', { noWait: true })
  const head = (key: string) =>
    heads.find(
      (h) =>
        h.scopeKey === key &&
        h.executionState === 'enabled' &&
        h.admissionState === 'accepting',
    )
  const global = head('global'),
    provider = head(providerKey),
    capability = head('capability:reply_drafting')
  return global && provider && capability
    ? {
        globalControlId: global.controlId,
        globalGeneration: global.generation,
        providerControlId: provider.controlId,
        providerGeneration: provider.generation,
        capabilityControlId: capability.controlId,
        capabilityGeneration: capability.generation,
      }
    : null
}

/** The caller already holds the property and review. Use these same records
 * for each comparison on every web process, including after a withdrawal. */
export async function readDraftAuthority(
  tx: Tx,
  deps: DraftAuthorityDependencies,
  input: Readonly<{ actor: AuthContext; facts: Scope }>,
) {
  const { policy } = deps
  const { facts, actor } = input
  if (deps.appliesTo && !deps.appliesTo(facts)) return null
  const { organizationId, propertyId, sourceEpoch } = facts
  const binding = runtimeBindingFor('reply_drafting', 'classify', policy.runtimes)
  if (!binding || actor.organizationId !== organizationId) return null
  const [row] = await tx
    .select()
    .from(consents)
    .where(
      and(
        eq(consents.organizationId, organizationId),
        eq(consents.propertyId, propertyId),
      ),
    )
    .for('share')
  if (
    !row ||
    row.state !== 'enabled' ||
    row.authorizedSourceEpoch !== sourceEpoch ||
    !row.authorizationLineageId ||
    !row.capabilities.includes('reply_drafting') ||
    row.redactionProfileFamily !== AI_REDACTION_PROFILE_VERSION ||
    !runtimeCoversNotice('reply_drafting', row, policy.runtimes, policy.compatibility)
  )
    return null
  const snapshot = merchantAuthorization({ organizationId, propertyId }, row)
  const consent = replyDraftingConsent({ propertyId }, snapshot, binding)
  if (!consent) return null
  const access = await deps.authorize(
    tx,
    { organizationId, propertyId, actor, consent },
    deps.now(),
  )
  if (!access) return null
  const profile = await lockedDraftProfile(tx, facts)
  if (!profile) return null
  const stopFence = await currentStopFence(tx)
  const accessExpiresAtEpochMillis = access.expiresAtEpochMillis
  if (
    !stopFence ||
    (accessExpiresAtEpochMillis !== null &&
      (!Number.isSafeInteger(accessExpiresAtEpochMillis) ||
        accessExpiresAtEpochMillis <= deps.now().getTime()))
  )
    return null
  const { authorizationLineageId, replyDraftingEpoch, authorizedSourceEpoch } = row
  return {
    accessExpiresAtEpochMillis,
    grant: { authorizationLineageId, replyDraftingEpoch, authorizedSourceEpoch },
    authorization: {
      organizationId,
      propertyId,
      state: snapshot.state,
      capabilities: ['reply_drafting' as const],
      noticeVersion: snapshot.noticeVersion,
      noticeDigest: snapshot.noticeDigest,
      sourcePolicyId: snapshot.sourcePolicyId,
      sourceCanonicalizerDigest: snapshot.sourceCanonicalizerDigest,
      redactionProfileFamily: snapshot.redactionProfileFamily,
      authorizationLineageId,
      replyDraftingEpoch,
      authorizedSourceEpoch,
    },
    profile,
    stopFence,
  }
}
export type DraftAuthority = NonNullable<Awaited<ReturnType<typeof readDraftAuthority>>>
