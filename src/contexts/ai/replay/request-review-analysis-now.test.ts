import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type { AiAuthorizationPort } from '../consent/ai-authorization.port.server'
import type { PropertyProcessingProfilePort } from '../analysis/property-processing-profile.port.server'
import type { AiControlHead, AiControlPort } from '../application/ports/ai-control.port'
import type {
  ReviewAnalysisEnrollmentEvidence,
  ReviewAnalysisEnrollmentFence,
} from './contracts'
import { createRequestReviewAnalysisNow } from './request-review-analysis-now.server'

const INPUT = {
  organizationId: organizationId('request-now-org'),
  propertyId: propertyId('7d000000-0000-4000-8000-000000000001'),
}
const REQUEST = { ...INPUT, reviewId: reviewId('7e000000-0000-4000-8000-000000000001') }
const NOW_EPOCH_MILLIS = Date.parse('2026-12-04T10:00:00.000Z')
const PROVIDER_PROFILE = 'private-beta-global-v2'

const FENCE: ReviewAnalysisEnrollmentFence = {
  authorizationLineageId: 'c16545a0-5915-4f9f-a31b-b00754464f52',
  authorizationStateVersion: 4,
  sourceEpoch: 2,
  reviewAnalysisEpoch: 3,
  analysisStartSequence: 40,
}

/** The authorization that matches `FENCE`, with a field or two moved on request. */
function authorization(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    state: 'enabled',
    stateVersion: FENCE.authorizationStateVersion,
    authorizationLineageId: FENCE.authorizationLineageId,
    authorizedSourceEpoch: FENCE.sourceEpoch,
    capabilities: ['review_analysis'],
    capabilityEpochs: { review_analysis: { epoch: FENCE.reviewAnalysisEpoch } },
    reviewAnalysisStartSequence: FENCE.analysisStartSequence,
    ...overrides,
  }
}

function controlHeads(
  stopped?: 'global' | 'provider_deployment_profile' | 'capability',
): AiControlHead[] {
  const head = (scope: AiControlHead['scope']): AiControlHead => {
    const isStopped = scope.kind === stopped
    return {
      scope,
      controlId: `control-${scope.kind}`,
      generation: 1,
      executionState: isStopped ? 'killed' : 'enabled',
      admissionState: isStopped ? 'draining' : 'accepting',
      updatedAtEpochMillis: NOW_EPOCH_MILLIS,
    }
  }
  return [
    head({ kind: 'global' }),
    head({
      kind: 'provider_deployment_profile',
      providerDeploymentProfileVersion: PROVIDER_PROFILE,
    }),
    head({ kind: 'capability', capability: 'review_analysis' }),
  ]
}

function request(
  options: Readonly<{
    authorization?: Readonly<Record<string, unknown>> | null
    heads?: AiControlHead[]
    enrollmentState?: ReviewAnalysisEnrollmentEvidence['state'] | null
    pending?: boolean
    pinned?: 'pinned' | 'not_eligible'
    profileAvailable?: boolean
  }> = {},
) {
  const hasPendingForReview = vi.fn(async () => options.pending ?? false)
  const pinRequestedReview = vi.fn(async () => ({
    status: options.pinned ?? ('pinned' as const),
  }))
  const readCurrent = vi.fn(async () =>
    options.enrollmentState === null
      ? null
      : ({
          fence: FENCE,
          state: options.enrollmentState ?? 'queued',
        } as ReviewAnalysisEnrollmentEvidence),
  )
  const readHeads = vi.fn(async () => options.heads ?? controlHeads())
  const enqueueReviewAnalysisNow = vi.fn(async () => {})
  const run = createRequestReviewAnalysisNow({
    authorization: {
      readMerchantAuthorization: vi.fn(async () =>
        options.authorization === undefined ? authorization() : options.authorization,
      ),
    } as unknown as AiAuthorizationPort,
    processingProfiles: {
      readForAi: vi.fn(async () =>
        options.profileAvailable === false
          ? { status: 'unavailable' }
          : { status: 'available', profile: {} },
      ),
    } as unknown as PropertyProcessingProfilePort,
    control: { readHeads } as unknown as AiControlPort,
    backlog: { hasPendingForReview },
    enrollments: { pinRequestedReview, readCurrent },
    enqueueReviewAnalysisNow,
    nowEpochMillis: () => NOW_EPOCH_MILLIS,
  })
  return {
    run,
    hasPendingForReview,
    pinRequestedReview,
    readCurrent,
    readHeads,
    enqueueReviewAnalysisNow,
  }
}

describe('requestReviewAnalysisNow', () => {
  it('hands a waiting review to the worker without pinning it again or judging the enrollment', async () => {
    const test = request({ pending: true })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'queued' })
    expect(test.enqueueReviewAnalysisNow).toHaveBeenCalledWith(REQUEST)
    expect(test.pinRequestedReview).not.toHaveBeenCalled()
    expect(test.readCurrent).not.toHaveBeenCalled()
  })

  it.each([
    ['global', 'global'],
    ['provider deployment profile', 'provider_deployment_profile'],
    ['capability', 'capability'],
  ] as const)(
    'answers not_pending for a waiting review while the %s control is stopped',
    async (_label, scope) => {
      const test = request({ pending: true, heads: controlHeads(scope) })

      await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
      expect(test.enqueueReviewAnalysisNow).not.toHaveBeenCalled()
      expect(test.pinRequestedReview).not.toHaveBeenCalled()
    },
  )

  it('pins a review the enrollment has not reached yet under the fence it judged, then hands it to the worker', async () => {
    const test = request({ pinned: 'pinned' })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'queued' })
    expect(test.pinRequestedReview).toHaveBeenCalledWith({
      ...REQUEST,
      expectedFence: FENCE,
      occurredAt: new Date(NOW_EPOCH_MILLIS),
    })
    expect(test.enqueueReviewAnalysisNow).toHaveBeenCalledWith(REQUEST)
    expect(test.pinRequestedReview.mock.invocationCallOrder[0]).toBeLessThan(
      test.enqueueReviewAnalysisNow.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('also pins for an enrollment that is already running', async () => {
    const test = request({ enrollmentState: 'running' })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'queued' })
    expect(test.pinRequestedReview).toHaveBeenCalledOnce()
  })

  it('does nothing for a review with no waiting analysis that no enrollment would pin', async () => {
    const test = request({ pinned: 'not_eligible' })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
    expect(test.pinRequestedReview).toHaveBeenCalledOnce()
    expect(test.enqueueReviewAnalysisNow).not.toHaveBeenCalled()
  })

  it('refuses quietly when review analysis is not enabled', async () => {
    const test = request({ authorization: null, pending: true })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'disabled' })
    expect(test.hasPendingForReview).not.toHaveBeenCalled()
    expect(test.pinRequestedReview).not.toHaveBeenCalled()
  })

  it('refuses quietly when the processing profile is unavailable', async () => {
    const test = request({ profileAvailable: false })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'disabled' })
    expect(test.pinRequestedReview).not.toHaveBeenCalled()
  })
})

describe('requestReviewAnalysisNow where the feed would not pin', () => {
  function expectNothingWritten(test: ReturnType<typeof request>) {
    expect(test.pinRequestedReview).not.toHaveBeenCalled()
    expect(test.enqueueReviewAnalysisNow).not.toHaveBeenCalled()
  }

  it.each([
    ['global', 'global'],
    ['provider deployment profile', 'provider_deployment_profile'],
    ['capability', 'capability'],
  ] as const)('writes nothing while the %s control is stopped', async (_label, scope) => {
    const test = request({ heads: controlHeads(scope) })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
    expectNothingWritten(test)
  })

  it('writes nothing when the control heads are incomplete', async () => {
    const test = request({ heads: controlHeads().slice(0, 2) })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
    expectNothingWritten(test)
  })

  it.each([
    ['the analysis epoch moved', { capabilityEpochs: { review_analysis: { epoch: 9 } } }],
    ['the source epoch moved', { authorizedSourceEpoch: FENCE.sourceEpoch + 1 }],
    ['the authorization lineage changed', { authorizationLineageId: 'another-lineage' }],
    ['the analysis start sequence moved', { reviewAnalysisStartSequence: 99 }],
    [
      'the authorization moved on with its state version',
      {
        stateVersion: FENCE.authorizationStateVersion + 1,
        capabilityEpochs: { review_analysis: { epoch: 9 } },
      },
    ],
  ] as const)(
    'writes nothing once the enrollment authorization is superseded: %s',
    async (_label, moved) => {
      const test = request({ authorization: authorization(moved) })

      await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
      expectNothingWritten(test)
    },
  )

  it('writes nothing while the authorization is ahead of the enrollment fence', async () => {
    const test = request({
      authorization: authorization({
        stateVersion: FENCE.authorizationStateVersion + 1,
      }),
    })

    await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
    expectNothingWritten(test)
  })

  it.each([
    ['there is no enrollment', null],
    ['it has caught up', 'caught_up'],
    ['it was superseded', 'superseded'],
    ['it stalled', 'stalled'],
    ['it awaits assisted approval', 'awaiting_assisted_approval'],
  ] as const)(
    'does not even read the controls when %s',
    async (_label, enrollmentState) => {
      const test = request({ enrollmentState })

      await expect(test.run(REQUEST)).resolves.toEqual({ status: 'not_pending' })
      expectNothingWritten(test)
      expect(test.readHeads).not.toHaveBeenCalled()
    },
  )
})
