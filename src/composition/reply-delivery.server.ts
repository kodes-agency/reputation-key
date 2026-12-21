import type { buildIdentityContext } from '#/contexts/identity/build'
import { createReplyUrgentConflictCheck } from '#/contexts/ai/analysis/reply-urgent-conflict.server'
import {
  createDraftingChecks,
  type DraftAccess,
} from '#/contexts/ai/reply/drafting-checks.server'
import { readDraftAuthority } from '#/contexts/ai/reply/draft-grant.server'
import { createReplyWriterAuthority } from '#/contexts/ai/reply/reply-writer-authority.server'
import type { AiTrialPolicyApproval } from '#/contexts/ai/execution/account-token-budget.server'
import { runtimeCoversNotice } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { MERCHANT_AI_NOTICES_IN_FORCE } from '#/shared/merchant-ai-notice-contract'
import { BETA_REPLY_POLICY } from '#/shared/merchant-ai-notice/reply-beta.server'
import type { CompositionRuntime } from './runtime'
import type { AiRuntimeProviders } from './provider-runtime'

type Identity = ReturnType<typeof buildIdentityContext>
function draftAccess(
  { clock, db, replyBeta }: Pick<CompositionRuntime, 'clock' | 'db' | 'replyBeta'>,
  identity: Pick<Identity, 'authority'>,
): DraftAccess {
  return {
    now: clock,
    policy: BETA_REPLY_POLICY,
    appliesTo: replyBeta.includes,
    urgent: createReplyUrgentConflictCheck({
      db,
      nowEpochMillis: () => clock().getTime(),
      propertyAccessFor: (connection) =>
        identity.authority.accessFor(connection).propertyAccess,
    }),
    authorize: async (tx, { organizationId, propertyId, actor, consent }, at) => {
      if (
        actor.organizationId !== organizationId ||
        !replyBeta.includes({ organizationId, propertyId })
      )
        return false
      const membership = await identity.authority.decideManagerPropertyAuthorities(tx, {
        organizationId,
        at,
        requirements: [
          {
            userId: actor.userId,
            propertyId,
            permissions: [
              'inbox.read',
              'review.read',
              'reply.manage',
              'ai.reply.generate',
            ],
          },
        ],
      })
      if (!membership.allowed) return false
      const policy = await identity.authority.accessFor(tx).executionPolicy.decide({
        principal: { kind: 'user', ctx: actor },
        organizationId,
        propertyId,
        action: 'ai.reply.generate',
        executionKind: 'interactive',
        now: at,
        consent,
      })
      return policy.allowed
        ? { expiresAtEpochMillis: membership.expiresAtEpochMillis }
        : false
    },
  }
}

export function buildReplyDelivery(
  runtime: CompositionRuntime,
  identity: Identity,
  providers: AiRuntimeProviders,
  // The composition root supplies the same code-owned account allocation
  // to web and worker. The list carries no rate or quota settings.
  approval?: AiTrialPolicyApproval,
) {
  if (!runtime.replyBeta.enabled) return undefined
  if (approval?.account.interactiveReserveTokens === undefined)
    throw new Error('Reply pilot capacity has not been approved')
  const { runtimes, compatibility } = BETA_REPLY_POLICY
  if (
    !runtimeCoversNotice(
      'reply_drafting',
      MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting[0]!,
      runtimes,
      compatibility,
    )
  )
    throw new Error('Reply pilot notice coverage is unavailable')
  if (
    !runtime.redis ||
    (!runtime.enableJobs &&
      (!runtime.replyWebCredentials ||
        !providers.inference?.draftStage ||
        !providers.provenancePublicKeys?.size))
  )
    throw new Error('Reply pilot prerequisites are unavailable')
  const access = draftAccess(runtime, identity)
  const credentials = runtime.replyWebCredentials
  const provenanceKeys = providers.provenancePublicKeys
  const writerAuthority = createReplyWriterAuthority({
    ...access,
    authorize: async (tx, { actor, ...facts }) =>
      (await readDraftAuthority(tx, access, { actor, facts })) !== null,
  })
  return Object.freeze({
    approval,
    review: {
      appliesTo: runtime.replyBeta.includes,
      credentials,
      provenanceKeys,
      writerAuthority,
      drafting: createDraftingChecks(access),
    },
    ai: { credentials, provenanceKeys, access },
  })
}
