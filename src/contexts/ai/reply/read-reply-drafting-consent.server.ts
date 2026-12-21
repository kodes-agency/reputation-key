import {
  runtimeBindingFor,
  policyForExecution,
  type AiRuntimePolicySource,
  type AiConsentExecution,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import {
  requireAiPropertyReadAccess,
  type AiPropertyAccess,
} from '../consent/ai-property-read-access.server'
import type { AiAuthorizationPort } from '../consent/ai-authorization.port.server'

export function replyDraftingConsent(
  scope: Readonly<{ propertyId: PropertyId }>,
  snapshot: Awaited<ReturnType<AiAuthorizationPort['readMerchantAuthorization']>>,
  servedExecution: AiConsentExecution,
) {
  const runtime = snapshot?.capabilityRuntimeProfileVersions.reply_drafting
  if (snapshot?.state !== 'enabled' || !snapshot.authorizationLineageId || !runtime)
    return null
  return {
    subjectType: 'property' as const,
    subjectId: scope.propertyId,
    purpose: 'ai.generate_reply',
    expectedFence: {
      authorizationLineageId: snapshot.authorizationLineageId,
      capabilityEpoch: snapshot.capabilityEpochs.reply_drafting.epoch,
      authorizedSourceEpoch: snapshot.authorizedSourceEpoch,
      stateVersion: snapshot.stateVersion,
      noticeDigest: snapshot.noticeDigest,
      recordedRuntimeProfileVersion: runtime,
      servedExecution,
    },
  }
}

/** An Inbox reader may check drafting availability without managing AI settings. */
export const createReadReplyDraftingConsent =
  (
    authorization: AiAuthorizationPort,
    propertyAccess: AiPropertyAccess,
    policy?: AiRuntimePolicySource,
  ) =>
  async (
    scope: Readonly<{ organizationId: OrganizationId; propertyId: PropertyId }>,
    actor: AuthContext,
  ) => {
    await requireAiPropertyReadAccess(propertyAccess, actor, 'inbox.read', scope)
    const snapshot = await authorization.readMerchantAuthorization(scope)
    const { runtimes } = policyForExecution(policy, scope)
    const execution =
      runtimeBindingFor('reply_drafting', 'classify', runtimes) ??
      runtimeBindingFor('reply_drafting', undefined, runtimes)
    return execution ? replyDraftingConsent(scope, snapshot, execution) : null
  }
