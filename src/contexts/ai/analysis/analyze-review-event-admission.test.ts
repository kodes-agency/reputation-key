import { describe, expect, it } from 'vitest'
import { reviewAnalysisAdmissionStage } from './analyze-review-event.server'
import { REVIEW_ANALYSIS_OPERATION_PROFILE } from './review-analysis-steps.server'

// Review Analysis v3 is a legacy sender on the provider account. Account token
// capacity counts it from the exact profile it is sent under and the last
// instant its send may start: the provider request's own deadline, at or after
// which the gateway sends nothing.

const NOW = 1_786_000_000_000

describe('review analysis admission stage', () => {
  it('names the binding’s registered profile and its request deadline', () => {
    const stage = reviewAnalysisAdmissionStage(
      {
        operationProfileVersion: 'review-analysis-v3',
        providerDeploymentProfileVersion: 'private-beta-global-v2',
      },
      NOW,
    )

    expect(stage).toEqual({
      operationProfileVersion: 'review-analysis-v3',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
      latestDispatchEpochMillis: NOW + 70_000,
    })
    expect(stage.latestDispatchEpochMillis).toBe(
      NOW + REVIEW_ANALYSIS_OPERATION_PROFILE.requestDeadlineMs,
    )
  })

  it('carries whatever deployment the binding is sent under, never a default', () => {
    expect(
      reviewAnalysisAdmissionStage(
        {
          operationProfileVersion: 'review-analysis-v3',
          providerDeploymentProfileVersion: 'another-deployment-v9',
        },
        NOW,
      ).providerDeploymentProfileVersion,
    ).toBe('another-deployment-v9')
  })
})
