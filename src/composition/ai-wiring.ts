import { randomUUID } from 'node:crypto'
import { privateReplyCapacity } from '#/contexts/ai/execution/account-token-budget.server'
import { buildAiContext } from '#/contexts/ai/build'
import { createAnalyzeReviewNowEnqueue } from '#/contexts/ai/replay/ai-job-enqueue.server'
import { createScheduledScopeAuthorizer } from '#/shared/jobs/delayed-execution-gate'
import { getLogger } from '#/shared/observability/logger'
import { reputationReplyScopeEffects } from './reply-scope-effects'
import { buildReplyDelivery } from './reply-delivery.server'
import { createAiRuntimeProviders } from './provider-runtime'
import type { buildIdentityContext } from '#/contexts/identity/build'
import type { buildPropertyContext } from '#/contexts/property/build'
import type { buildPortalContext } from '#/contexts/portal/build'
import type { ReviewContextApi } from '#/contexts/reputation/build-review'
import type { CompositionRuntime, ContextWiringInput } from './runtime'

export function buildAiRuntime(
  runtime: CompositionRuntime,
  identity: ReturnType<typeof buildIdentityContext>,
) {
  const { options, env, enableJobs, pool, clock } = runtime
  const aiRuntime = createAiRuntimeProviders({
    runtimePolicy: runtime.replyBeta.policyFor,
    env,
    // ARC-03-T14: injectable so a process fixture boots deterministically; the
    // composition boundary is the ONE place allowed to fall back to ambient state.
    runtimeEnvironment: options?.runtimeEnvironment ?? process.env,
    enableJobs,
    pool,
    clock,
  })
  const approval = runtime.replyBeta.enabled ? privateReplyCapacity() : undefined
  return {
    ...aiRuntime,
    delivery: buildReplyDelivery(runtime, identity, aiRuntime, approval),
  }
}

export function wireAi(
  { db, outboxRepo, redis, clock, infra, replyBeta }: ContextWiringInput,
  identity: ReturnType<typeof buildIdentityContext>,
  property: ReturnType<typeof buildPropertyContext>,
  portal: ReturnType<typeof buildPortalContext>,
  review: ReviewContextApi,
  aiRuntime: ReturnType<typeof buildAiRuntime>,
) {
  const ai = buildAiContext({
    replyBeta,
    db,
    replyEffects: reputationReplyScopeEffects,
    outboxRepo,
    redis,
    logger: getLogger(),
    idGen: randomUUID,
    nowEpochMillis: () => clock().getTime(),
    reviewSources: review.publicApi.aiReviewSource,
    propertyAccess: (orgId, uid, orgWide) =>
      identity.publicApi.people.getAccessiblePropertyIds(orgId, uid, orgWide),
    propertyReplyLanguages: {
      readDefaultReplyLanguage: ({ organizationId: orgId, propertyId: pid }) =>
        property.publicApi.getPropertyReplyLanguage(orgId, pid),
    },
    replyBrandProfiles: portal.publicApi.portal,
    replyVoices: review.publicApi.aiReplyVoice,
    inference: aiRuntime.inference,
    admissionApproval: aiRuntime.delivery?.approval,
    delivery:
      aiRuntime.delivery && review.draftingInputs
        ? { ...aiRuntime.delivery.ai, inputs: review.draftingInputs }
        : undefined,
    subjectHmac: aiRuntime.subjectHmac,
    enqueueReviewAnalysisNow: infra.jobQueue
      ? createAnalyzeReviewNowEnqueue(infra.jobQueue)
      : undefined,
    // The review event consumer is ungated at the dispatcher, so that a review
    // arriving during a stop is queued instead of lost. It asks the backlog
    // drain's own policy question before analysing a review on delivery.
    authorizeReviewAnalysisScope: createScheduledScopeAuthorizer(
      'system:ai.review_analysis_backlog_drain',
    ),
  })

  return ai
}
