import { replyScopeEffects } from '#/contexts/reputation/public-api'
// Test-only: the read of Google that precedes a publish claim, as production
// builds it, on PostgreSQL.
//
// The use case, the sync observation writer, the Review repository, the Review
// command store and the Google reply observation store are the real ones. Only
// the parts that need the worker's secrets or another context are stand-ins:
// the provider-subject keyring (no stable identity is ever matched, a Review is
// found by its external id) and the Property's source epoch.

import type { Database } from '#/shared/db'
import type { ReviewId } from '#/shared/domain/ids'
import type {
  GoogleConnectionStatusPort,
  GoogleReviewApiPort,
} from '../sync/google-review-api.port.server'
import {
  readReviewBeforePublish,
  type ReadReviewBeforePublish,
} from './read-review-before-publish.server'
import { createReviewProviderObservationWriter } from '../sync/sync-reviews.server'
import { createGoogleReplyObservationStore } from './google-reply-observation-store.server'
import { createReviewRepository } from '../reviews/review-repository.server'
import { createAtomicReviewCommandStore } from '../reviews/review-command-store.server'

export function createReplyReadFixture(
  input: Readonly<{
    db: Database
    googleReviewApi: GoogleReviewApiPort
    clock: () => Date
    /** Identifies a Review the read meets for the first time. The suites that
     * use this fixture seed their Review, so it is only a required argument. */
    newReviewId: () => ReviewId
    /** The Property's current source epoch. */
    sourceEpoch: () => number | Promise<number>
    /**
     * Tells apart two runs of a suite that share a database and replay the same
     * reply ids, cycles and attempts. A read is keyed by those, and a key may be
     * replayed only with the same review content, which a later run of the suite
     * may no longer have.
     */
    runSalt?: () => string
    /** Where the Google connection stands; absent, no connection waits for a reconnect. */
    connectionStatus?: GoogleConnectionStatusPort
  }>,
) {
  const { db, clock } = input
  const reviewRepo = {
    ...createReviewRepository(db, clock, undefined, replyScopeEffects),
    findStableIdentityByProviderSubjects: async () => null,
  }
  const observationWriter = createReviewProviderObservationWriter({
    reviewRepo,
    clock,
    idGen: input.newReviewId,
    commandStore: createAtomicReviewCommandStore(
      db,
      clock,
      undefined,
      undefined,
      replyScopeEffects,
    ),
    googleReplyObservationStore: createGoogleReplyObservationStore(db),
    historyCutoffs: { readHistoryCutoff: async () => null },
  })
  const deps = {
    googleReviewApi: input.googleReviewApi,
    connectionStatus: input.connectionStatus ?? { findStatus: async () => null },
    logger: { warn: () => {} },
    propertySourceEpoch: {
      getSourceEpoch: async () => ({ sourceEpoch: await input.sourceEpoch() }),
    },
    observationWriter,
    subjectKeyService: {
      acquireDeriver: async () => ({
        activeVersion: 'test-v1',
        retiringVersion: null,
        inventoryGeneration: 1,
        deriveCandidates: () =>
          [
            {
              contractVersion: 'review-provider-subject-v1' as const,
              keyVersion: 'test-v1',
              locatorHmac: new Uint8Array(32),
              verifierHmac: new Uint8Array(32),
            },
          ] as const,
      }),
      stageTrustedNext: async () => {},
      activateTrustedNext: async () => {},
      removeRetiring: async () => {},
    },
    // Provider subject mapping is not what these reads exercise.
    subjectSightings: { record: async () => 'already_mapped' as const },
  }
  const read = readReviewBeforePublish(deps)
  const readBeforePublish: ReadReviewBeforePublish = (request) =>
    read(
      input.runSalt === undefined
        ? request
        : { ...request, readKey: `${request.readKey}:${input.runSalt()}` },
    )
  return { ...deps, clock, reviewRepo, readBeforePublish }
}

export function createReplyPreReadForTests(
  input: Parameters<typeof createReplyReadFixture>[0],
) {
  return createReplyReadFixture(input).readBeforePublish
}
