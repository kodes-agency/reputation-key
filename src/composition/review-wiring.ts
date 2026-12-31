import { createHmac, randomUUID } from 'node:crypto'
import { buildReviewContext } from '#/contexts/reputation/build-review'
import { reputationReplyScopeEffects } from './reply-scope-effects'
import { getLogger } from '#/shared/observability/logger'
import type { buildIdentityContext } from '#/contexts/identity/build'
import type { buildPropertyContext } from '#/contexts/property/build'
import type { buildPortalContext } from '#/contexts/portal/build'
import type { buildIntegrationContext } from '#/contexts/integration/build'
import type { buildAiRuntime } from './ai-wiring'
import type { ContextWiringInput } from './runtime'

export function wireReview(
  {
    db,
    env,
    outboxRepo,
    clock,
    pool,
    infra,
    reviewProviderSubjectKeyring,
  }: ContextWiringInput,
  identity: ReturnType<typeof buildIdentityContext>,
  property: ReturnType<typeof buildPropertyContext>,
  portal: ReturnType<typeof buildPortalContext>,
  integration: ReturnType<typeof buildIntegrationContext>,
  aiRuntime: ReturnType<typeof buildAiRuntime>,
) {
  const review = buildReviewContext({
    db,
    replyEffects: reputationReplyScopeEffects,
    replyDelivery: aiRuntime.delivery?.review,
    outboxRepo,
    clock,
    idGen: randomUUID,
    snapshotRunIdGen: randomUUID,
    staffPublicApi: identity.publicApi.people,
    scenarioVoiceAuthority: {
      authorizeAccount: (tx, { organizationId, actorId }) =>
        identity.publicApi.accountAdminAuthority.isCurrentAccountAdmin(
          { organizationId, userId: actorId },
          tx,
        ),
      readBrand: portal.publicApi.portal.readCurrentAiReplyBrandProfile,
      appliesTo: aiRuntime.delivery?.review.appliesTo ?? (() => false),
      ...(aiRuntime.delivery
        ? { settingsCredentials: aiRuntime.delivery.review.credentials ?? null }
        : {}),
      confirmationKey: createHmac('sha256', env.BETTER_AUTH_SECRET)
        .update('repkey/property-voice/preview-key/v1')
        .digest(),
      authorize: async (
        tx,
        { organizationId, propertyId, actorId },
        at,
        permission = 'reply_library.manage',
      ) => {
        const result = await identity.authority.decideManagerPropertyAuthorities(tx, {
          organizationId,
          at,
          requirements: [
            {
              propertyId,
              userId: actorId,
              permissions:
                permission === 'reply.manage' &&
                aiRuntime.delivery?.review.appliesTo({ organizationId, propertyId })
                  ? ['inbox.read', 'review.read', permission]
                  : [permission],
            },
          ],
        })
        return (
          result.allowed &&
          (permission === 'reply.manage' || result.decisions[0]?.role === 'AccountAdmin')
        )
      },
    },
    publicationActorAuthority: async (tx, authorityInput) =>
      (await identity.authority.decidePublicationActorAuthority(tx, authorityInput))
        .allowed,
    googleReviewApi: integration.reviewSync.googleReviewApi,
    googleConnectionStatus: integration.reviewSync.googleConnectionStatus,
    targetedReviewReferences: integration.reviewSync.googleReviewPushTargetResolver,
    jobQueue: infra.jobQueue,
    workerRuntime: {
      pool,
      registry: infra.jobRegistry,
      backgroundQueue: infra.backgroundQueue,
    },
    logger: getLogger(),
    propertyApi: property.publicApi,
    providerSubjectKeyring: reviewProviderSubjectKeyring,
    aiReplyProvenancePublicKeys: aiRuntime.provenancePublicKeys,
    replyBrandProfiles: portal.publicApi.portal,
  })
  return review
}
