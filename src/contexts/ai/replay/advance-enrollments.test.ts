import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import type { AiAuthorizationPort } from '../consent/ai-authorization.port.server'
import type { AiControlPort } from '../application/ports/ai-control.port'
import type {
  ReviewAnalysisEnrollmentEvidence,
  ReviewAnalysisEnrollmentHead,
  ReviewAnalysisEnrollmentReconcileResult,
  ReviewAnalysisEnrollmentStorePort,
} from './contracts'
import {
  AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE,
  AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
  EMPTY_REVIEW_ANALYSIS_REVISION_SET_DIGEST,
} from './contracts'
import type { AiReviewAnalysisReopenPort } from './contracts'
import {
  AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE,
  createAdvanceReviewAnalysisEnrollments,
} from './advance-enrollments.server'

const ORGANIZATION_ID = organizationId('ai-enrollment-test')
const PROPERTY_ID = propertyId('8f5508e5-2030-4f11-84aa-529e6bc7f93d')
const ENROLLMENT_ID = 'ee5d7ed4-e676-4f59-8dc8-bf966f584540'
const LINEAGE_ID = 'c16545a0-5915-4f9f-a31b-b00754464f52'
const NOW = new Date('2026-08-27T08:00:00.000Z')

const HEAD: ReviewAnalysisEnrollmentHead = {
  id: ENROLLMENT_ID,
  organizationId: ORGANIZATION_ID,
  propertyId: PROPERTY_ID,
  fence: {
    authorizationLineageId: LINEAGE_ID,
    authorizationStateVersion: 4,
    sourceEpoch: 2,
    reviewAnalysisEpoch: 3,
    analysisStartSequence: 40,
  },
  providerDeploymentProfileVersion: 'private-beta-global-v2',
  state: 'queued',
}

function authorization(
  overrides: Partial<
    Awaited<ReturnType<AiAuthorizationPort['readMerchantAuthorization']>> & object
  > = {},
): NonNullable<Awaited<ReturnType<AiAuthorizationPort['readMerchantAuthorization']>>> {
  return {
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    state: 'enabled',
    stateVersion: 4,
    authorizationLineageId: LINEAGE_ID,
    authorizedSourceEpoch: 2,
    capabilities: ['review_analysis'],
    capabilityRuntimeProfileVersions: {
      review_analysis: 'review-analysis-runtime-v2',
    },
    capabilityEpochs: {
      review_analysis: { epoch: 3, changedAtEpochMillis: NOW.getTime() },
      reply_drafting: { epoch: 1, changedAtEpochMillis: NOW.getTime() },
      property_trends: { epoch: 1, changedAtEpochMillis: NOW.getTime() },
    },
    reviewAnalysisStartSequence: 40,
    noticeVersion: 'merchant-ai-notice-v2',
    noticeDigest: 'a'.repeat(64),
    sourcePolicyId: 'review-ai-source-v1',
    sourceCanonicalizerDigest: 'b'.repeat(64),
    redactionProfileFamily: 'review-redaction-v1',
    providerDeploymentProfileVersion: 'private-beta-global-v2',
    ...overrides,
  }
}

function evidence(
  overrides: Partial<ReviewAnalysisEnrollmentEvidence> = {},
): ReviewAnalysisEnrollmentEvidence {
  return {
    id: ENROLLMENT_ID,
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    fence: HEAD.fence,
    state: 'queued',
    triggerEventEnvelopeId: '5c2a4d8e-8c8e-4d5f-9a8b-1f2e3d4c5b6a',
    snapshotRevisionCount: 17,
    snapshotRevisionSetDigest: 'c'.repeat(64),
    snapshotCapturedAtEpochMillis: NOW.getTime(),
    safetyCeiling: 10_000,
    assistedApprovalRequired: false,
    assistedApproval: null,
    enrolledRevisionCount: 0,
    caughtUpEligibleRevisionCount: null,
    caughtUpAnalysisSequence: null,
    caughtUpRevisionSetDigest: null,
    caughtUpAtEpochMillis: null,
    terminalReason: null,
    ...overrides,
  }
}

type ReconcileInput = Parameters<ReviewAnalysisEnrollmentStorePort['reconcile']>[0]

function harness(
  options: Readonly<{
    currentAuthorization?: ReturnType<typeof authorization> | null
    controlsEnabled?: boolean
    reconcileStatus?: Awaited<ReturnType<ReviewAnalysisEnrollmentStorePort['reconcile']>>
    currentEnrollment?: ReviewAnalysisEnrollmentEvidence | null
    reopened?: Awaited<ReturnType<AiReviewAnalysisReopenPort['reopenAbandoned']>>
    rebuildProfiles?: () => Promise<void>
    heads?: readonly ReviewAnalysisEnrollmentHead[]
    reconcileOutcomes?: ReadonlyArray<Error | ReviewAnalysisEnrollmentReconcileResult>
  }> = {},
) {
  const readMerchantAuthorization = vi.fn(async () =>
    options.currentAuthorization === undefined
      ? authorization()
      : options.currentAuthorization,
  )
  const readHeads = vi.fn(async () =>
    options.controlsEnabled === false
      ? []
      : [
          {
            scope: { kind: 'global' as const },
            controlId: '1b9202aa-451e-4fc0-90e7-ae4c74902c77',
            generation: 1,
            executionState: 'enabled' as const,
            admissionState: 'accepting' as const,
            updatedAtEpochMillis: NOW.getTime(),
          },
          {
            scope: {
              kind: 'provider_deployment_profile' as const,
              providerDeploymentProfileVersion: 'private-beta-global-v2',
            },
            controlId: '174c47b0-e9e8-4f90-97c2-fcb8b7a55f71',
            generation: 1,
            executionState: 'enabled' as const,
            admissionState: 'accepting' as const,
            updatedAtEpochMillis: NOW.getTime(),
          },
          {
            scope: {
              kind: 'capability' as const,
              capability: 'review_analysis' as const,
            },
            controlId: 'da3b485b-39aa-4c70-896f-2b66c19e82d1',
            generation: 1,
            executionState: 'enabled' as const,
            admissionState: 'accepting' as const,
            updatedAtEpochMillis: NOW.getTime(),
          },
        ],
  )
  const reconcileOutcomes = [...(options.reconcileOutcomes ?? [])]
  const reconcile = vi.fn(async (_input: ReconcileInput) => {
    const outcome = reconcileOutcomes.shift()
    if (outcome instanceof Error) throw outcome
    if (outcome !== undefined) return outcome
    return options.reconcileStatus === undefined
      ? ({
          status: 'replay_started' as const,
          runId: '43f914cd-f05d-4434-a377-031840236e67',
          pinnedRevisionCount: 17,
        } as const)
      : options.reconcileStatus
  })
  const markSuperseded = vi.fn(async () => true)
  const reopenAbandoned = vi.fn(
    async () => options.reopened ?? { reopened: 0, leftUnanalysed: 0 },
  )
  const store: ReviewAnalysisEnrollmentStorePort = {
    applyAuthorizationLifecycle: async () => {
      throw new Error('not used')
    },
    listActionable: async (limit, after = null) => {
      const all = options.heads ?? [HEAD]
      const start = after === null ? 0 : all.findIndex((head) => head.id === after) + 1
      return start === 0 && after !== null ? [] : all.slice(start, start + limit)
    },
    reconcile,
    pinRequestedReview: async () => {
      throw new Error('not used')
    },
    approveAssistedReplay: async () => {
      throw new Error('not used')
    },
    markSuperseded,
    readCurrent: async () => options.currentEnrollment ?? null,
  }
  const warn = vi.fn()
  return {
    advance: createAdvanceReviewAnalysisEnrollments({
      authorization: { readMerchantAuthorization } as AiAuthorizationPort,
      control: { readHeads, transition: async () => null } as AiControlPort,
      enrollments: store,
      reopen: { reopenAbandoned },
      nowEpochMillis: () => NOW.getTime(),
      logger: { warn },
      rebuildProfiles: options.rebuildProfiles,
    }),
    warn,
    readMerchantAuthorization,
    readHeads,
    reconcile,
    markSuperseded,
    reopenAbandoned,
  }
}

describe('advance Review Analysis first-enablement enrollment', () => {
  it('visits every actionable enrollment within ceil(n / batch) sweeps, however long the first ones stay actionable', async () => {
    const total = AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE * 2 + 20
    const heads = Array.from({ length: total }, (_, index) => ({
      ...HEAD,
      id: `enrollment-${String(index).padStart(4, '0')}`,
    }))
    const test = harness({ heads, reconcileStatus: { status: 'waiting_for_replay' } })
    const sweeps = Math.ceil(total / AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE)

    for (let sweep = 0; sweep < sweeps; sweep += 1) await test.advance.sweep()

    const visited = new Set(
      test.reconcile.mock.calls.map(([input]) => input.enrollmentId),
    )
    expect(visited).toEqual(new Set(heads.map((head) => head.id)))
  })

  it('keeps rotating when the oldest enrollment fails every time', async () => {
    const total = AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE + 5
    const heads = Array.from({ length: total }, (_, index) => ({
      ...HEAD,
      id: `enrollment-${String(index).padStart(4, '0')}`,
    }))
    const test = harness({ heads, reconcileStatus: { status: 'waiting_for_replay' } })
    test.reconcile.mockImplementation(async (input) => {
      if (input.enrollmentId === heads[0]?.id) throw new Error('advance failed')
      return { status: 'waiting_for_replay' }
    })

    await test.advance.sweep()
    await test.advance.sweep()

    const visited = new Set(
      test.reconcile.mock.calls.map(([input]) => input.enrollmentId),
    )
    expect(visited.has(heads[total - 1]?.id ?? '')).toBe(true)
  })

  it('runs pending profile rebuilds from the recurring sweep even without enrollment work', async () => {
    const rebuildProfiles = vi.fn(async () => {})
    const test = harness({ heads: [], rebuildProfiles })
    await test.advance.sweep()
    expect(rebuildProfiles).toHaveBeenCalledOnce()
    expect(test.reconcile).not.toHaveBeenCalled()
  })

  it('advances enrollments and reopens abandoned analyses when the profile rebuild throws', async () => {
    const rebuildProfiles = vi.fn(async () => {
      throw new Error('rebuild failed')
    })
    const test = harness({
      rebuildProfiles,
      reopened: { reopened: 2, leftUnanalysed: 1 },
    })

    await expect(test.advance.sweep()).resolves.toMatchObject({
      enrollmentsVisited: 1,
      replaysStarted: 1,
      analysesReopened: 2,
      analysesLeftUnanalysed: 1,
    })
    expect(rebuildProfiles).toHaveBeenCalledOnce()
    expect(test.reconcile).toHaveBeenCalledOnce()
    expect(test.reopenAbandoned).toHaveBeenCalledOnce()
    expect(test.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      'AI profile rebuild failed',
    )
  })

  it('keeps enrollment queued while live provider execution is dark', async () => {
    const test = harness({ controlsEnabled: false })

    await expect(test.advance.sweep()).resolves.toEqual({
      enrollmentsVisited: 1,
      runtimeBlocked: 1,
      replaysStarted: 0,
      revisionsPinned: 0,
      waitingForReplay: 0,
      enrollmentsCaughtUp: 0,
      enrollmentsSuperseded: 0,
      enrollmentsStalled: 0,
      enrollmentsFailed: 0,
      batchFull: false,
      analysesReopened: 0,
      analysesLeftUnanalysed: 0,
    })
    expect(test.reconcile).not.toHaveBeenCalled()
    expect(test.markSuperseded).not.toHaveBeenCalled()
    // Reopening would queue work that a dark runtime settles as disabled.
    expect(test.reopenAbandoned).not.toHaveBeenCalled()
  })

  // Closed beta, 2026-09-29: reviews settled without an analysis after their
  // operations gave up on a transient failure, and nothing looked at them again.
  it('reopens analyses abandoned by a transient failure and reports what it could not', async () => {
    const test = harness({ reopened: { reopened: 3, leftUnanalysed: 1 } })

    const result = await test.advance.sweep()

    expect(test.reopenAbandoned).toHaveBeenCalledWith({ limit: 50, occurredAt: NOW })
    expect(result).toMatchObject({ analysesReopened: 3, analysesLeftUnanalysed: 1 })
    // Enrollments advance first, so a failing reopen pass cannot hold them back.
    expect(test.reconcile.mock.invocationCallOrder[0]).toBeLessThan(
      test.reopenAbandoned.mock.invocationCallOrder[0]!,
    )
  })

  it('goes on to the next enrollment and to the reopen pass when one enrollment cannot be advanced', async () => {
    const lockTimeout = new Error('canceling statement due to lock timeout')
    const otherEnrollment: ReviewAnalysisEnrollmentHead = {
      ...HEAD,
      id: 'b6f1d0a2-3c47-4e58-9d21-7a8e0c5f4b13',
      organizationId: organizationId('ai-enrollment-other-tenant'),
      propertyId: propertyId('3d7c6a1e-52b0-4f8a-a6d4-90e1b2c3d4f5'),
    }
    const test = harness({
      heads: [HEAD, otherEnrollment],
      reconcileOutcomes: [lockTimeout],
      reopened: { reopened: 2, leftUnanalysed: 0 },
    })

    const result = await test.advance.sweep()

    expect(result).toMatchObject({
      enrollmentsVisited: 2,
      replaysStarted: 1,
      enrollmentsFailed: 1,
      analysesReopened: 2,
    })
    expect(test.reconcile).toHaveBeenCalledTimes(2)
    expect(test.reconcile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enrollmentId: otherEnrollment.id,
        organizationId: otherEnrollment.organizationId,
      }),
    )
    expect(test.warn).toHaveBeenCalledOnce()
    expect(test.warn).toHaveBeenCalledWith(
      {
        err: lockTimeout,
        enrollmentId: ENROLLMENT_ID,
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_ID,
      },
      'AI review analysis enrollment advance failed',
    )
  })

  it('starts one set-based revision-pinned replay for the exact authorization fence', async () => {
    const test = harness()

    const result = await test.advance.sweep()

    expect(result.replaysStarted).toBe(1)
    expect(result.revisionsPinned).toBe(17)
    expect(test.reconcile).toHaveBeenCalledWith({
      enrollmentId: ENROLLMENT_ID,
      organizationId: ORGANIZATION_ID,
      expectedFence: HEAD.fence,
      correlationId: ENROLLMENT_ID,
      occurredAt: NOW,
      alreadyPinnedRevisionCount: 0,
    })
  })

  it('keeps an unchanged analysis enrollment pending while the consent event refreshes its exact state-version fence', async () => {
    const test = harness({
      currentEnrollment: evidence(),
      currentAuthorization: authorization({ stateVersion: 5 }),
    })
    await expect(
      test.advance.advanceProperty({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_ID,
      }),
    ).resolves.toEqual({ status: 'runtime_blocked' })
    expect(test.markSuperseded).not.toHaveBeenCalled()
    expect(test.reconcile).not.toHaveBeenCalled()
  })

  it('supersedes a queued enrollment whose authorization generation moved', async () => {
    const test = harness({
      currentAuthorization: authorization({
        stateVersion: 5,
        capabilityEpochs: {
          ...authorization().capabilityEpochs,
          review_analysis: { epoch: 4, changedAtEpochMillis: NOW.getTime() },
        },
      }),
    })

    const result = await test.advance.sweep()

    expect(result.enrollmentsSuperseded).toBe(1)
    expect(test.markSuperseded).toHaveBeenCalledWith({
      enrollmentId: ENROLLMENT_ID,
      organizationId: ORGANIZATION_ID,
      expectedFence: HEAD.fence,
      reason: 'authorization_changed',
      occurredAt: NOW,
    })
    // Controls are read once, by the reopen pass; never for the retired enrollment.
    expect(test.readHeads).toHaveBeenCalledTimes(1)
    expect(test.reconcile).not.toHaveBeenCalled()
  })

  it('reports zero-review caught-up evidence without opening a replay run', async () => {
    const test = harness({
      reconcileStatus: {
        status: 'caught_up',
        eligibleRevisionCount: 0,
        caughtUpAnalysisSequence: 40,
        revisionSetDigest: EMPTY_REVIEW_ANALYSIS_REVISION_SET_DIGEST,
      },
    })

    const result = await test.advance.sweep()

    expect(result.enrollmentsCaughtUp).toBe(1)
    expect(result.replaysStarted).toBe(0)
    expect(result.revisionsPinned).toBe(0)
  })
})

describe('advance one Property enrollment now', () => {
  const scope = { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_ID }

  it('opens a queued enrollment with the checks the sweep makes', async () => {
    const test = harness({ currentEnrollment: evidence() })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual({
      status: 'replay_started',
      runId: '43f914cd-f05d-4434-a377-031840236e67',
      pinnedRevisionCount: 17,
    })
    expect(test.readMerchantAuthorization).toHaveBeenCalledWith(scope)
    expect(test.readHeads).toHaveBeenCalled()
    expect(test.reconcile).toHaveBeenCalledWith({
      enrollmentId: ENROLLMENT_ID,
      organizationId: ORGANIZATION_ID,
      expectedFence: HEAD.fence,
      correlationId: ENROLLMENT_ID,
      occurredAt: NOW,
      alreadyPinnedRevisionCount: 0,
    })
  })

  it('records a running enrollment caught up once its replay has settled', async () => {
    const test = harness({
      currentEnrollment: evidence({ state: 'running', enrolledRevisionCount: 17 }),
      reconcileStatus: {
        status: 'caught_up',
        eligibleRevisionCount: 17,
        caughtUpAnalysisSequence: 57,
        revisionSetDigest: 'c'.repeat(64),
      },
    })

    await expect(test.advance.advanceProperty(scope)).resolves.toMatchObject({
      status: 'caught_up',
    })
  })

  it.each([
    ['no enrollment', null],
    ['a caught-up enrollment', evidence({ state: 'caught_up' })],
    ['a superseded enrollment', evidence({ state: 'superseded' })],
    ['a stalled enrollment', evidence({ state: 'stalled' })],
    [
      'an enrollment awaiting assisted approval',
      evidence({ state: 'awaiting_assisted_approval', assistedApprovalRequired: true }),
    ],
  ] as const)('leaves a Property with %s alone', async (_case, currentEnrollment) => {
    const test = harness({ currentEnrollment })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual({
      status: 'not_actionable',
    })
    expect(test.readMerchantAuthorization).not.toHaveBeenCalled()
    expect(test.reconcile).not.toHaveBeenCalled()
  })

  it('keeps a queued enrollment queued while provider execution is dark', async () => {
    const test = harness({ currentEnrollment: evidence(), controlsEnabled: false })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual({
      status: 'runtime_blocked',
    })
    expect(test.reconcile).not.toHaveBeenCalled()
  })

  it('retires an enrollment whose authorization moved on', async () => {
    const test = harness({
      currentEnrollment: evidence(),
      currentAuthorization: authorization({
        stateVersion: 5,
        capabilityEpochs: {
          ...authorization().capabilityEpochs,
          review_analysis: { epoch: 4, changedAtEpochMillis: NOW.getTime() },
        },
      }),
    })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual({
      status: 'fence_moved',
      marked: true,
    })
    expect(test.markSuperseded).toHaveBeenCalledWith(
      expect.objectContaining({
        enrollmentId: ENROLLMENT_ID,
        reason: 'authorization_changed',
      }),
    )
    expect(test.reconcile).not.toHaveBeenCalled()
  })
})

describe('feed one enrollment in pages', () => {
  const scope = { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_ID }
  const page = (
    pinnedRevisionCount: number,
  ): ReviewAnalysisEnrollmentReconcileResult => ({
    status: 'replay_started',
    runId: ENROLLMENT_ID,
    pinnedRevisionCount,
  })
  const fullPage = page(AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE)

  it('pins page after page while each page is full, up to the per-advance cap', async () => {
    const test = harness({
      currentEnrollment: evidence(),
      reconcileOutcomes: Array.from(
        { length: AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE + 1 },
        () => fullPage,
      ),
    })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual(
      page(
        AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE *
          AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
      ),
    )
    expect(test.reconcile).toHaveBeenCalledTimes(
      AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE,
    )
    // Each page tells the store what the earlier pages pinned: the queue
    // cannot show them before the outbox relay delivers them.
    expect(
      test.reconcile.mock.calls.map(([input]) => input.alreadyPinnedRevisionCount),
    ).toEqual(
      Array.from(
        { length: AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE },
        (_, index) => index * AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
      ),
    )
    // Authorization and controls are checked once for the whole advance.
    expect(test.readMerchantAuthorization).toHaveBeenCalledOnce()
  })

  it('stops after a short page, which pinned the last of the history', async () => {
    const test = harness({
      currentEnrollment: evidence(),
      reconcileOutcomes: [fullPage, page(3), fullPage],
    })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual(
      page(AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE + 3),
    )
    expect(test.reconcile).toHaveBeenCalledTimes(2)
  })

  it('stops when the store waits at the low-water mark and reports what it pinned', async () => {
    const test = harness({
      currentEnrollment: evidence(),
      reconcileOutcomes: [fullPage, { status: 'waiting_for_replay' }, fullPage],
    })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual(fullPage)
    expect(test.reconcile).toHaveBeenCalledTimes(2)
  })

  it('answers the first step itself when it pins nothing', async () => {
    const test = harness({
      currentEnrollment: evidence({ state: 'running', enrolledRevisionCount: 17 }),
      reconcileOutcomes: [{ status: 'waiting_for_replay' }, fullPage],
    })

    await expect(test.advance.advanceProperty(scope)).resolves.toEqual({
      status: 'waiting_for_replay',
    })
    expect(test.reconcile).toHaveBeenCalledOnce()
  })

  it('counts every page a sweep pinned as one replay step', async () => {
    const test = harness({ reconcileOutcomes: [fullPage, fullPage, page(3)] })

    await expect(test.advance.sweep()).resolves.toMatchObject({
      replaysStarted: 1,
      revisionsPinned: 2 * AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE + 3,
    })
    expect(test.reconcile).toHaveBeenCalledTimes(3)
  })
})

describe('stopping when the worker closes', () => {
  const scope = { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_ID }
  const second = { ...HEAD, id: '2f0d9c1e-6a53-4f0b-9d3a-0c1f6b7a8e21' }
  const fullPage: ReviewAnalysisEnrollmentReconcileResult = {
    status: 'replay_started',
    runId: ENROLLMENT_ID,
    pinnedRevisionCount: AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
  }

  it('visits no enrollment and skips the rebuild and reopen passes when already closing', async () => {
    const rebuildProfiles = vi.fn(async () => undefined)
    const test = harness({ heads: [HEAD, second], rebuildProfiles })

    await expect(test.advance.sweep({ isClosing: () => true })).resolves.toMatchObject({
      enrollmentsVisited: 0,
    })
    expect(test.reconcile).not.toHaveBeenCalled()
    expect(rebuildProfiles).not.toHaveBeenCalled()
    expect(test.reopenAbandoned).not.toHaveBeenCalled()
  })

  it('finishes the enrollment in progress and starts no further one once closing begins', async () => {
    let closing = false
    const test = harness({ heads: [HEAD, second] })
    test.reconcile.mockImplementationOnce(async () => {
      closing = true
      return { status: 'waiting_for_replay' }
    })

    await expect(test.advance.sweep({ isClosing: () => closing })).resolves.toMatchObject(
      {
        enrollmentsVisited: 1,
        waitingForReplay: 1,
      },
    )
    expect(test.reconcile).toHaveBeenCalledOnce()
  })

  it('stops when the abort signal fires between enrollments', async () => {
    const controller = new AbortController()
    const test = harness({ heads: [HEAD, second] })
    test.reconcile.mockImplementationOnce(async () => {
      controller.abort()
      return { status: 'waiting_for_replay' }
    })

    await test.advance.sweep({ signal: controller.signal })
    expect(test.reconcile).toHaveBeenCalledOnce()
  })

  it('visits the unvisited tail of a page next tick when a stop cut the page short', async () => {
    const total = AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE * 2
    const heads = Array.from({ length: total }, (_, index) => ({
      ...HEAD,
      id: `enrollment-${String(index).padStart(4, '0')}`,
    }))
    const controller = new AbortController()
    const test = harness({ heads, reconcileStatus: { status: 'waiting_for_replay' } })
    test.reconcile.mockImplementationOnce(async () => {
      controller.abort()
      return { status: 'waiting_for_replay' }
    })

    await test.advance.sweep({ signal: controller.signal })
    expect(test.reconcile).toHaveBeenCalledOnce()
    await test.advance.sweep()

    const second = test.reconcile.mock.calls[1]?.[0].enrollmentId
    expect(second).toBe(heads[1]?.id)
  })

  it('commits the page in progress and starts no new page once closing begins', async () => {
    let closing = false
    const test = harness({
      currentEnrollment: evidence(),
      reconcileOutcomes: [fullPage, fullPage, fullPage],
    })
    test.reconcile.mockImplementationOnce(async () => {
      closing = true
      return fullPage
    })

    await expect(
      test.advance.advanceProperty(scope, { isClosing: () => closing }),
    ).resolves.toEqual({
      status: 'replay_started',
      runId: ENROLLMENT_ID,
      pinnedRevisionCount: AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
    })
    expect(test.reconcile).toHaveBeenCalledOnce()
  })

  it('opens no page when closing before the first one', async () => {
    const test = harness({ currentEnrollment: evidence() })

    await expect(
      test.advance.advanceProperty(scope, { isClosing: () => true }),
    ).resolves.toEqual({ status: 'stopped' })
    expect(test.reconcile).not.toHaveBeenCalled()
  })

  it('does not count an enrollment the stop reached before any work, and visits it next tick', async () => {
    let closing = false
    const test = harness({ heads: [HEAD, second] })
    // The stop lands while the first enrollment is being checked, before its first page.
    test.readMerchantAuthorization.mockImplementationOnce(async () => {
      closing = true
      return authorization()
    })

    const result = await test.advance.sweep({ isClosing: () => closing })
    expect(result).toMatchObject({ enrollmentsVisited: 0, waitingForReplay: 0 })
    expect(test.reconcile).not.toHaveBeenCalled()

    await test.advance.sweep()
    expect(test.reconcile.mock.calls[0]?.[0].enrollmentId).toBe(HEAD.id)
  })
})
