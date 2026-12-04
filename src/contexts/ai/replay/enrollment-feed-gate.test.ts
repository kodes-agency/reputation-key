import { describe, expect, it, vi } from 'vitest'
import type { AiMerchantAuthorizationSnapshot } from '../consent/ai-authorization.port.server'
import type { AiControlHead, AiControlPort } from '../application/ports/ai-control.port'
import type {
  ReviewAnalysisEnrollmentEvidence,
  ReviewAnalysisEnrollmentFence,
} from './contracts'
import {
  isFeedableEnrollment,
  resolveEnrollmentFeedGate,
} from './enrollment-feed-gate.server'

const PROVIDER_PROFILE = 'private-beta-global-v2'

const FENCE: ReviewAnalysisEnrollmentFence = {
  authorizationLineageId: 'c16545a0-5915-4f9f-a31b-b00754464f52',
  authorizationStateVersion: 4,
  sourceEpoch: 2,
  reviewAnalysisEpoch: 3,
  analysisStartSequence: 40,
}

function authorization(
  overrides: Readonly<Record<string, unknown>> = {},
): AiMerchantAuthorizationSnapshot {
  return {
    state: 'enabled',
    stateVersion: FENCE.authorizationStateVersion,
    authorizationLineageId: FENCE.authorizationLineageId,
    authorizedSourceEpoch: FENCE.sourceEpoch,
    capabilities: ['review_analysis'],
    capabilityEpochs: { review_analysis: { epoch: FENCE.reviewAnalysisEpoch } },
    reviewAnalysisStartSequence: FENCE.analysisStartSequence,
    ...overrides,
  } as unknown as AiMerchantAuthorizationSnapshot
}

function heads(stopped = false): AiControlHead[] {
  const head = (scope: AiControlHead['scope']): AiControlHead => ({
    scope,
    controlId: `control-${scope.kind}`,
    generation: 1,
    executionState: stopped && scope.kind === 'global' ? 'killed' : 'enabled',
    admissionState: stopped && scope.kind === 'global' ? 'draining' : 'accepting',
    updatedAtEpochMillis: 0,
  })
  return [
    head({ kind: 'global' }),
    head({
      kind: 'provider_deployment_profile',
      providerDeploymentProfileVersion: PROVIDER_PROFILE,
    }),
    head({ kind: 'capability', capability: 'review_analysis' }),
  ]
}

function control(stopped = false) {
  const readHeads = vi.fn(async () => heads(stopped))
  return { port: { readHeads } as unknown as AiControlPort, readHeads }
}

describe('resolveEnrollmentFeedGate', () => {
  it('is open when the authorization matches the fence and the controls accept work', async () => {
    await expect(
      resolveEnrollmentFeedGate(control().port, authorization(), FENCE),
    ).resolves.toEqual({ status: 'open' })
  })

  it('is runtime_blocked while a control is stopped', async () => {
    await expect(
      resolveEnrollmentFeedGate(control(true).port, authorization(), FENCE),
    ).resolves.toEqual({ status: 'runtime_blocked' })
  })

  it('reports fence_moved with authorization_changed when there is no authorization', async () => {
    const { port, readHeads } = control()
    await expect(resolveEnrollmentFeedGate(port, null, FENCE)).resolves.toEqual({
      status: 'fence_moved',
      reason: 'authorization_changed',
    })
    expect(readHeads).not.toHaveBeenCalled()
  })

  it('reports fence_moved with source_epoch_changed when the source epoch moved', async () => {
    await expect(
      resolveEnrollmentFeedGate(
        control().port,
        authorization({ authorizedSourceEpoch: FENCE.sourceEpoch + 1 }),
        FENCE,
      ),
    ).resolves.toEqual({ status: 'fence_moved', reason: 'source_epoch_changed' })
  })

  it('reports fence_moved with authorization_changed when another field moved', async () => {
    await expect(
      resolveEnrollmentFeedGate(
        control().port,
        authorization({ reviewAnalysisStartSequence: 99 }),
        FENCE,
      ),
    ).resolves.toEqual({ status: 'fence_moved', reason: 'authorization_changed' })
  })

  it('answers runtime_blocked, not fence_moved, when only the state version moved ahead', async () => {
    // The lifecycle event carries the enrollment forward; until then nothing
    // may be retired, and advance() relies on this exact answer.
    const { port, readHeads } = control()
    await expect(
      resolveEnrollmentFeedGate(
        port,
        authorization({ stateVersion: FENCE.authorizationStateVersion + 1 }),
        FENCE,
      ),
    ).resolves.toEqual({ status: 'runtime_blocked' })
    expect(readHeads).not.toHaveBeenCalled()
  })

  it('reports fence_moved when the state version moved ahead together with another field', async () => {
    await expect(
      resolveEnrollmentFeedGate(
        control().port,
        authorization({
          stateVersion: FENCE.authorizationStateVersion + 1,
          capabilityEpochs: { review_analysis: { epoch: 9 } },
        }),
        FENCE,
      ),
    ).resolves.toEqual({ status: 'fence_moved', reason: 'authorization_changed' })
  })
})

describe('isFeedableEnrollment', () => {
  it.each([
    ['queued', true],
    ['running', true],
    ['caught_up', false],
    ['superseded', false],
    ['stalled', false],
    ['awaiting_assisted_approval', false],
  ] as const)('for a %s enrollment answers %s', (state, expected) => {
    const current = { fence: FENCE, state } as ReviewAnalysisEnrollmentEvidence
    expect(isFeedableEnrollment(current)).toBe(expected)
  })

  it('answers false when there is no enrollment', () => {
    expect(isFeedableEnrollment(null)).toBe(false)
  })
})
