import { describe, expect, it, vi } from 'vitest'
import {
  GOOGLE_LOCATION_PRIMARY_RESOURCE,
  GOOGLE_REVIEW_PRIMARY_RESOURCE,
  GOOGLE_REVIEW_PRIMARY_SEGMENTS,
} from '#/shared/testing/google-provider-identifiers-v1'
import type {
  GoogleConnectionId,
  OrganizationId,
  PropertyId,
  ReviewId,
} from '#/shared/domain/ids'
import type { GoogleReview } from '../domain/review-types'
import type { GoogleReviewApiPort } from './google-review-api.port.server'
import type { ReviewProviderObservationWriter } from './sync-reviews.port.server'
import type { ReviewProviderSubjectSightings } from './review-provider-subject-link.port.server'
import type { ReviewProviderSubjectKeyService } from './provider-subject-keyring.server'
import type { TargetedGoogleReviewReferenceResolver } from './targeted-google-review-reference.port.server'
import { runTargetedGoogleReviewFetch } from './run-targeted-google-review-fetch.server'

/** What the integration adapter throws for a call Google answered or refused. */
const providerFailure = (
  fields: Readonly<{ code: string; providerStatus?: number; retryAfterMs?: number }>,
) =>
  Object.assign(new Error('provider call failed'), {
    _tag: 'GbpApiError',
    dispatch: 'answered',
    providerStatus: 429,
    ...fields,
  })

const organizationId = 'org-targeted-review' as OrganizationId
const propertyId = '00000000-0000-4000-8000-000000000011' as PropertyId
const connectionId = '00000000-0000-4000-8000-000000000012' as GoogleConnectionId
const reviewId = '00000000-0000-4000-8000-000000000013' as ReviewId
const deliveryId = '00000000-0000-4000-8000-000000000014'
const acceptedAt = new Date('2026-08-27T07:59:30.000Z')

const review: GoogleReview = {
  reviewName: GOOGLE_REVIEW_PRIMARY_RESOURCE,
  externalId: GOOGLE_REVIEW_PRIMARY_SEGMENTS.reviewId,
  externalLocationId: GOOGLE_LOCATION_PRIMARY_RESOURCE,
  reviewerName: 'Synthetic Reviewer',
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  rating: 4,
  text: 'Synthetic review body',
  translatedText: null,
  languageCode: 'en',
  reviewedAt: new Date('2026-08-27T07:00:00.000Z'),
  sourceUpdatedAt: new Date('2026-08-27T07:30:00.000Z'),
  replyText: null,
  replyUpdatedAt: null,
}

function setup(
  input: Readonly<{
    resolution?:
      | Readonly<{
          status: 'found'
          locationName: string
          reviewName: string
        }>
      | Readonly<{
          status: 'reconcile'
          locationName: string
          reason: 'reference_expired'
        }>
      | Readonly<{ status: 'obsolete' }>
    getResult?: Awaited<ReturnType<GoogleReviewApiPort['getReview']>>
    /** What the governed read rejects with instead of answering. */
    getError?: unknown
    epochs?: readonly (Readonly<{
      sourceEpoch: number
    }> | null)[]
    isNew?: boolean
  }> = {},
) {
  const epochs = [...(input.epochs ?? [{ sourceEpoch: 6 }, { sourceEpoch: 6 }])]
  const getReview = vi.fn(async () => {
    if (input.getError !== undefined) throw input.getError
    return input.getResult ?? ({ status: 'found', review } as const)
  })
  const googleReviewApi: GoogleReviewApiPort = {
    getReview,
    listReviewsPage: vi.fn(),
    readReviewsHead: vi.fn(),
    discardReviewCursors: vi.fn(),
    replyToReview: vi.fn(),
  }
  const persist = vi.fn(async () => ({
    reviewId,
    sourceRevision: 3,
    isNew: input.isNew ?? true,
  }))
  const observationWriter: ReviewProviderObservationWriter = {
    allocateReplyReadGeneration: vi.fn(async () => 19),
    persist,
  }
  const subjectKeyService: ReviewProviderSubjectKeyService = {
    acquireDeriver: vi.fn(async () => ({
      activeVersion: 'v1',
      retiringVersion: null,
      inventoryGeneration: 1,
      deriveCandidates: () =>
        [
          {
            contractVersion: 'review-provider-subject-v1' as const,
            keyVersion: 'v1',
            locatorHmac: new Uint8Array(32),
            verifierHmac: new Uint8Array(32),
          },
        ] as const,
    })),
    stageTrustedNext: vi.fn(),
    activateTrustedNext: vi.fn(),
    removeRetiring: vi.fn(),
  }
  const syncActivity = {
    recordNewReviewObserved: vi.fn(async () => undefined),
    recordPushObserved: vi.fn(async () => undefined),
  }
  const markPushArrived = vi.fn(async () => undefined)
  const recordSighting = vi.fn<ReviewProviderSubjectSightings['record']>(
    async () => 'linked',
  )
  const useCase = runTargetedGoogleReviewFetch({
    references: {
      resolve: vi.fn<TargetedGoogleReviewReferenceResolver['resolve']>(async () =>
        Promise.resolve(
          input.resolution ?? {
            status: 'found' as const,
            locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
            reviewName: GOOGLE_REVIEW_PRIMARY_RESOURCE,
          },
        ),
      ),
    },
    googleReviewApi,
    propertySourceEpoch: {
      getSourceEpoch: vi.fn(async () => epochs.shift() ?? null),
    },
    observationWriter,
    subjectKeyService,
    subjectSightings: { record: recordSighting },
    syncActivity,
    firstSightings: { markPushArrived },
    clock: () => new Date('2026-08-27T08:00:00.000Z'),
  })
  return {
    useCase,
    getReview,
    observationWriter,
    persist,
    syncActivity,
    markPushArrived,
    recordSighting,
  }
}

const request = {
  organizationId,
  propertyId,
  connectionId,
  sourceEpoch: 6,
  referenceRef: `v1.${Buffer.alloc(32, 6).toString('base64url')}`,
  deliveryId,
  acceptedAt,
  notificationKind: 'NEW_REVIEW' as const,
}

describe('runTargetedGoogleReviewFetch', () => {
  it('re-enters the governed getReview adapter then persists one revision-aware observation', async () => {
    const { useCase, getReview, observationWriter, persist, syncActivity } = setup()

    await expect(useCase(request)).resolves.toEqual({
      status: 'persisted',
      reviewId,
      sourceRevision: 3,
      isNew: true,
    })
    expect(getReview).toHaveBeenCalledWith({
      organizationId,
      propertyId,
      connectionId,
      sourceEpoch: 6,
      locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
      reviewName: GOOGLE_REVIEW_PRIMARY_RESOURCE,
      lane: 'priority',
    })
    expect(getReview.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(observationWriter.allocateReplyReadGeneration).mock
        .invocationCallOrder[0]!,
    )
    expect(observationWriter.allocateReplyReadGeneration).toHaveBeenCalledOnce()
    expect(persist).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        propertyId,
        connectionId,
        sourceEpoch: 6,
        observationOrigin: 'ongoing',
        replyReadGeneration: 19,
        review,
      }),
    )
    expect(syncActivity.recordNewReviewObserved).toHaveBeenCalledTimes(1)
  })

  it('requests a full property reconciliation when the opaque target expired', async () => {
    const { useCase, getReview, persist } = setup({
      resolution: {
        status: 'reconcile',
        locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
        reason: 'reference_expired',
      },
    })
    await expect(useCase(request)).resolves.toEqual({
      status: 'reconcile',
      locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
      reason: 'reference_expired',
    })
    expect(getReview).not.toHaveBeenCalled()
    expect(persist).not.toHaveBeenCalled()
  })

  it('uses full reconciliation instead of declaring deletion from a targeted 404', async () => {
    const { useCase, persist } = setup({ getResult: { status: 'not_found' } })
    await expect(useCase(request)).resolves.toEqual({
      status: 'reconcile',
      locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
      reason: 'target_not_found',
    })
    expect(persist).not.toHaveBeenCalled()
  })

  it('drops an obsolete event before provider I/O', async () => {
    const { useCase, getReview } = setup({ resolution: { status: 'obsolete' } })
    await expect(useCase(request)).resolves.toEqual({ status: 'obsolete' })
    expect(getReview).not.toHaveBeenCalled()
  })

  it('allocates the push read generation before checking the source again', async () => {
    const { useCase, persist, observationWriter } = setup({
      epochs: [{ sourceEpoch: 6 }, { sourceEpoch: 7 }],
    })
    await expect(useCase(request)).resolves.toEqual({ status: 'obsolete' })
    expect(observationWriter.allocateReplyReadGeneration).toHaveBeenCalledOnce()
    expect(persist).not.toHaveBeenCalled()
  })

  it('tells the writer the Review was first seen by a push, with the time Pub/Sub accepted it', async () => {
    const { useCase, persist } = setup()

    await useCase(request)

    expect(persist).toHaveBeenCalledWith(
      expect.objectContaining({ firstSeenVia: 'push', pushAcceptedAt: acceptedAt }),
    )
  })

  it('leaves a Review the push itself created to the writer, which records the push on it', async () => {
    const { useCase, markPushArrived } = setup({ isNew: true })

    await useCase(request)

    expect(markPushArrived).not.toHaveBeenCalled()
  })

  it('pairs the push with a Review polling saw first', async () => {
    const { useCase, markPushArrived } = setup({ isNew: false })

    await useCase(request)

    expect(markPushArrived).toHaveBeenCalledWith({
      organizationId,
      propertyId,
      reviewId,
      acceptedAt,
    })
  })

  it.each(['NEW_REVIEW', 'REVIEW_CHANGED'] as const)(
    'counts a %s push as the arrival of a Review already stored',
    async (notificationKind) => {
      const { useCase, markPushArrived } = setup({ isNew: false })

      await useCase({ ...request, notificationKind })

      expect(markPushArrived).toHaveBeenCalledTimes(1)
    },
  )

  it('does not count an UPDATED_REVIEW push as the arrival of a Review already stored', async () => {
    const { useCase, markPushArrived } = setup({ isNew: false })

    await useCase({ ...request, notificationKind: 'UPDATED_REVIEW' })

    expect(markPushArrived).not.toHaveBeenCalled()
  })

  it('maps the stored review to the provider subject it was written with, after the write', async () => {
    const { useCase, observationWriter, persist, recordSighting } = setup()

    await useCase(request)

    const written = vi.mocked(observationWriter.persist).mock.calls[0]?.[0]
    expect(written?.subjects).toHaveLength(1)
    expect(recordSighting).toHaveBeenCalledWith({
      organizationId,
      propertyId,
      sourceEpoch: 6,
      reviewId,
      sourceRevision: 3,
      subjects: written?.subjects,
    })
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan(
      recordSighting.mock.invocationCallOrder[0]!,
    )
  })

  it('maps nothing when Google no longer has the review, or the write failed', async () => {
    const gone = setup({ getResult: { status: 'not_found' } })
    await gone.useCase(request)
    expect(gone.recordSighting).not.toHaveBeenCalled()

    const failed = setup()
    failed.persist.mockRejectedValueOnce(new Error('write failed'))
    await expect(failed.useCase(request)).rejects.toThrow('write failed')
    expect(failed.recordSighting).not.toHaveBeenCalled()
  })

  it('pairs nothing when the push falls back to a full reconciliation', async () => {
    const { useCase, markPushArrived } = setup({ getResult: { status: 'not_found' } })

    await useCase(request)

    expect(markPushArrived).not.toHaveBeenCalled()
  })

  describe('when the read is refused before it reaches Google', () => {
    const refusal = (code: string) => Object.assign(new Error(code), { code })

    it('skips quietly while the Google connection cannot be used, and persists nothing', async () => {
      const { useCase, persist, syncActivity, markPushArrived } = setup({
        getError: refusal('connection_unusable'),
      })

      await expect(useCase(request)).resolves.toEqual({
        status: 'skipped',
        code: 'connection_unusable',
      })
      expect(persist).not.toHaveBeenCalled()
      expect(syncActivity.recordNewReviewObserved).not.toHaveBeenCalled()
      expect(markPushArrived).not.toHaveBeenCalled()
    })

    it.each([
      'authorization_denied',
      'authorization_changed',
      'runtime_unavailable',
      'stale_source',
    ])(
      'still fails loudly with %s, the refusal of a connection that is usable',
      async (code) => {
        const { useCase, persist } = setup({ getError: refusal(code) })

        await expect(useCase(request)).rejects.toMatchObject({ code })
        expect(persist).not.toHaveBeenCalled()
      },
    )

    it('still fails loudly for an error that carries no code', async () => {
      const { useCase } = setup({ getError: new Error('socket hang up') })

      await expect(useCase(request)).rejects.toThrow('socket hang up')
    })
  })

  describe('provider failures on the governed read', () => {
    it.each([
      [{ code: 'rate_limited', retryAfterMs: 7_000 }, 'provider_rate_limited', true],
      [{ code: 'auth_failed', providerStatus: 401 }, 'authorization_changed', false],
      [{ code: 'upstream_error', providerStatus: 404 }, 'provider_rejected', false],
    ] as const)('translates %j into %s', async (fields, code, recoverable) => {
      const { useCase, persist } = setup({ getError: providerFailure(fields) })

      await expect(useCase(request)).rejects.toMatchObject({
        _tag: 'GoogleReviewApiError',
        code,
        recoverable,
      })
      expect(persist).not.toHaveBeenCalled()
    })

    it('carries the provider backoff hint', async () => {
      const { useCase } = setup({
        getError: providerFailure({ code: 'rate_limited', retryAfterMs: 7_000 }),
      })

      await expect(useCase(request)).rejects.toMatchObject({ retryAfterMs: 7_000 })
    })
  })
})
