import { getAiRuntimeCapability } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { AiMerchantAuthorizationSnapshot } from '../consent/ai-authorization.port.server'
import type { AiControlPort } from '../application/ports/ai-control.port'
import { resolveAiExecutionStopFence } from '../application/ai-workflow-support'
import type {
  ReviewAnalysisEnrollmentEvidence,
  ReviewAnalysisEnrollmentFence,
} from './contracts'

/** Why an enrollment's authorization no longer holds. */
export type EnrollmentSupersessionReason =
  | 'authorization_changed'
  | 'source_epoch_changed'

/**
 * Whether history may be pinned for an enrollment right now: the verdict of
 * the checks the feed makes before it pins a page, shared by every caller
 * that pins so none keeps its own copy of the rules.
 */
export type EnrollmentFeedGate =
  /** The authorization still matches the fence and provider execution accepts work. */
  | Readonly<{ status: 'open' }>
  /** The authorization moved past the enrollment's fence. */
  | Readonly<{ status: 'fence_moved'; reason: EnrollmentSupersessionReason }>
  /** Provider execution is dark, or the lifecycle event has yet to carry the fence forward. */
  | Readonly<{ status: 'runtime_blocked' }>

type Authorization = AiMerchantAuthorizationSnapshot | null

function matchesFence(
  authorization: AiMerchantAuthorizationSnapshot,
  fence: ReviewAnalysisEnrollmentFence,
): boolean {
  return (
    authorization.state === 'enabled' &&
    authorization.capabilities.includes('review_analysis') &&
    authorization.authorizationLineageId === fence.authorizationLineageId &&
    authorization.stateVersion === fence.authorizationStateVersion &&
    authorization.authorizedSourceEpoch === fence.sourceEpoch &&
    authorization.capabilityEpochs.review_analysis.epoch === fence.reviewAnalysisEpoch &&
    authorization.reviewAnalysisStartSequence === fence.analysisStartSequence
  )
}

function supersessionReason(
  authorization: Authorization,
  fence: ReviewAnalysisEnrollmentFence,
): EnrollmentSupersessionReason | null {
  if (authorization === null) return 'authorization_changed'
  if (authorization.authorizedSourceEpoch !== fence.sourceEpoch) {
    return 'source_epoch_changed'
  }
  return matchesFence(authorization, fence) ? null : 'authorization_changed'
}

/** Whether the enrollment is still queued or running, so the feed may pin for it. */
export function isFeedableEnrollment(
  current: Pick<ReviewAnalysisEnrollmentEvidence, 'state'> | null,
): boolean {
  return current !== null && (current.state === 'queued' || current.state === 'running')
}

/** Whether the AI execution controls accept review analysis work right now. */
export async function acceptsReviewAnalysisWork(
  control: AiControlPort,
): Promise<boolean> {
  const stopFence = await resolveAiExecutionStopFence(control, {
    providerDeploymentProfileVersion:
      getAiRuntimeCapability('review_analysis').providerDeploymentProfileVersion,
    capability: 'review_analysis',
  })
  return stopFence !== null
}

/**
 * Judge one enrollment against the live merchant authorization and the AI
 * execution controls. Reads only: retiring a superseded enrollment is the
 * caller's decision, so a request that merely asks never changes it.
 */
export async function resolveEnrollmentFeedGate(
  control: AiControlPort,
  authorization: Authorization,
  fence: ReviewAnalysisEnrollmentFence,
): Promise<EnrollmentFeedGate> {
  // The lifecycle event will carry an unchanged analysis epoch's enrollment
  // forward to the new state-version fence. Until then, refuse replay without
  // retiring its progress; a sweep can race that event after re-consent.
  if (
    authorization !== null &&
    authorization.stateVersion > fence.authorizationStateVersion &&
    matchesFence(authorization, {
      ...fence,
      authorizationStateVersion: authorization.stateVersion,
    })
  ) {
    return { status: 'runtime_blocked' }
  }
  const moved = supersessionReason(authorization, fence)
  if (moved !== null) return { status: 'fence_moved', reason: moved }

  return (await acceptsReviewAnalysisWork(control))
    ? { status: 'open' }
    : { status: 'runtime_blocked' }
}
