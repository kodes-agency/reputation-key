// AI's narrow Urgent-conflict check for a live reply suggestion (design "Which guest
// facts can stop a suggestion", Phase D). Reply drafting asks it at writer start,
// delivery and acceptance; it answers clear, conflict or indeterminate and never returns
// what the analysis found. The rule itself is `reply-urgent-conflict-rule.server.ts`.
//
// Order of work: the binding's shape, then the actor's own access to the Property for
// both Review Analysis and the boundary's drafting permission, and only then any read.
// The facts are read together in one transaction:
//  - `checkLocked(tx, …)` revalidates inside the caller's write transaction and share-
//    locks every row it reads, in the order the analysis delivery read takes them
//    (authorization, profile, review, analysis). The caller already holds the
//    Property fence and the review lock, as Reputation's adoption and send paths do.
//  - `checkSnapshot(tx, …)` takes no row lock, so it runs in a caller's read-only
//    transaction; `read(…)` opens one of its own at repeatable read.
// A failed access lookup or database read throws: a throw is never a clear.
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { reviewContentJoin } from '#/shared/db/review-content-join'
import {
  aiOperations,
  aiPropertyProcessingProfiles,
  aiReviewAnalyses,
  merchantAiEnablement,
  reviews,
  reviewSourceContents,
} from '#/shared/db/schema'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId, ReviewId, UserId } from '#/shared/domain/ids'
import type { Permission } from '#/shared/domain/permissions'
import { mayUsePermissionsOnProperties } from '#/shared/domain/property-access'
import type { AiPropertyAccess } from '../consent/ai-property-read-access.server'
import { analysisMatchesProcessingProfile } from './ai-current-analysis-review-ids.server'
import {
  decideCurrentConflict,
  decideReplyUrgentConflict,
  isVerifiedReplyScenario,
  type ReplyUrgentConflict,
  type UrgentConflictAnalysis,
  type UrgentConflictBinding,
  type UrgentConflictFacts,
  type VerifiedReplyScenario,
} from './reply-urgent-conflict-rule.server'

export type {
  ReplyUrgentConflict,
  ReplyUrgentConflictReason,
  VerifiedReplyScenario,
} from './reply-urgent-conflict-rule.server'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** The drafting step being guarded, and the permission it already requires. */
export type ReplyUrgentConflictBoundary = 'writer_start' | 'delivery' | 'acceptance'

const BOUNDARY_PERMISSION: Readonly<Record<ReplyUrgentConflictBoundary, Permission>> = {
  writer_start: 'ai.reply.generate',
  delivery: 'ai.reply.generate',
  acceptance: 'reply.manage',
}

export type ReplyUrgentConflictInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
  /** The Google connection the displayed source was bound to. */
  googleConnectionId: string
  actorUserId: UserId
  /** The actor's resolved session; its user and Organization must be the bound ones. */
  actor: AuthContext
  /** The opaque version the suggestion was drafted against. */
  replyInputVersion: string
  boundary: ReplyUrgentConflictBoundary
  /** The classifier's answer as `verifyReplyScenario` accepted it. */
  verification: VerifiedReplyScenario
}>

export type ReplyUrgentConflictDependencies = Readonly<{
  db: Database
  propertyAccessFor(connection: Pick<Database, 'execute'>): AiPropertyAccess
  nowEpochMillis: () => number
}>

type CheckedScope = Omit<ReplyUrgentConflictInput, 'verification'>
export type ReplyUrgentConflictCheck = Readonly<{
  checkAttested(
    tx: Transaction,
    input: CheckedScope,
    independentlySerious: boolean,
  ): Promise<ReplyUrgentConflict>
  read(input: ReplyUrgentConflictInput): Promise<ReplyUrgentConflict>
  checkSnapshot(
    tx: Transaction,
    input: ReplyUrgentConflictInput,
  ): Promise<ReplyUrgentConflict>
  checkLocked(
    tx: Transaction,
    input: ReplyUrgentConflictInput,
  ): Promise<ReplyUrgentConflict>
}>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const MAX_ID_LENGTH = 255

const isUuid = (value: unknown): boolean => typeof value === 'string' && UUID.test(value)
const isId = (value: unknown): boolean =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH

function validScope(input: CheckedScope): boolean {
  return (
    isId(input.organizationId) &&
    isId(input.actorUserId) &&
    isUuid(input.propertyId) &&
    isUuid(input.reviewId) &&
    isUuid(input.googleConnectionId) &&
    isUuid(input.replyInputVersion) &&
    Object.hasOwn(BOUNDARY_PERMISSION, input.boundary)
  )
}

/** The actor is the bound one and may read Review Analysis and draft at the Property. */
async function actorMayCheck(
  propertyAccess: AiPropertyAccess,
  input: CheckedScope,
): Promise<boolean> {
  const { actor } = input
  if (
    actor.userId !== input.actorUserId ||
    actor.organizationId !== input.organizationId
  ) {
    return false
  }
  return mayUsePermissionsOnProperties(
    propertyAccess,
    actor,
    ['inbox.read', BOUNDARY_PERMISSION[input.boundary]],
    { organizationId: input.organizationId, propertyIds: [input.propertyId] },
  )
}

function bindingOf(input: ReplyUrgentConflictInput): UrgentConflictBinding {
  return {
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    reviewId: input.reviewId,
    googleConnectionId: input.googleConnectionId,
    replyInputVersion: input.replyInputVersion,
    verification: input.verification,
  }
}

type Scope = Readonly<{ organizationId: string; propertyId: string; reviewId: string }>

async function readAuthorization(tx: Transaction, scope: Scope, lock: boolean) {
  const query = tx
    .select({
      state: merchantAiEnablement.state,
      authorizationLineageId: merchantAiEnablement.authorizationLineageId,
      capabilities: merchantAiEnablement.capabilities,
      reviewAnalysisEpoch: merchantAiEnablement.reviewAnalysisEpoch,
      authorizedSourceEpoch: merchantAiEnablement.authorizedSourceEpoch,
      analysisStartSequence: merchantAiEnablement.analysisStartSequence,
      noticeVersion: merchantAiEnablement.noticeVersion,
      noticeDigest: merchantAiEnablement.noticeDigest,
      sourcePolicyId: merchantAiEnablement.sourcePolicyId,
      redactionProfileFamily: merchantAiEnablement.redactionProfileFamily,
    })
    .from(merchantAiEnablement)
    .where(
      and(
        eq(merchantAiEnablement.organizationId, scope.organizationId),
        eq(merchantAiEnablement.propertyId, scope.propertyId),
      ),
    )
    .limit(1)
  const [row] = lock ? await query.for('share') : await query
  return row ?? null
}

async function readProfile(tx: Transaction, scope: Scope, lock: boolean) {
  const query = tx
    .select({
      lifecycleState: aiPropertyProcessingProfiles.lifecycleState,
      sourceEpoch: aiPropertyProcessingProfiles.sourceEpoch,
      profileVersion: aiPropertyProcessingProfiles.profileVersion,
    })
    .from(aiPropertyProcessingProfiles)
    .where(
      and(
        eq(aiPropertyProcessingProfiles.organizationId, scope.organizationId),
        eq(aiPropertyProcessingProfiles.propertyId, scope.propertyId),
      ),
    )
    .limit(1)
  const [row] = lock ? await query.for('share') : await query
  return row ?? null
}

/** Binding metadata and fences only: no words, rating or reviewer. */
async function readSource(tx: Transaction, scope: Scope, lock: boolean) {
  const query = tx
    .select({
      sourceEpoch: reviews.sourceEpoch,
      sourceRevision: reviews.sourceRevision,
      analysisSequence: reviews.analysisSequence,
      replyStateRevision: reviews.replyStateRevision,
      contentSourceEpoch: reviewSourceContents.sourceEpoch,
      contentSourceRevision: reviewSourceContents.sourceRevision,
      sourceDigest: reviewSourceContents.aiSourceDigest,
      sourceByteCount: reviewSourceContents.aiSourceByteLength,
      contentExpiresAt: reviewSourceContents.contentExpiresAt,
      googleConnectionId: reviewSourceContents.googleConnectionId,
      replyInputVersion: reviewSourceContents.replyInputVersion,
    })
    .from(reviews)
    .innerJoin(reviewSourceContents, reviewContentJoin)
    .where(
      and(
        eq(reviews.organizationId, scope.organizationId),
        eq(reviews.propertyId, scope.propertyId),
        eq(reviews.id, scope.reviewId),
      ),
    )
    .limit(1)
  const [row] = lock
    ? await query.for('share', { of: [reviews, reviewSourceContents] })
    : await query
  return row ?? null
}

/** The analysis stored at the review's current key, whatever grant wrote it. */
async function readCurrentAnalysis(
  tx: Transaction,
  scope: Scope,
  key: Readonly<{
    sourceEpoch: number
    sourceRevision: number
    analysisSequence: number
  }>,
  profileVersion: number | null,
  lock: boolean,
): Promise<UrgentConflictAnalysis | null> {
  const matchesProfile =
    profileVersion === null
      ? sql<boolean>`false`
      : sql<boolean>`${analysisMatchesProcessingProfile(scope.organizationId, profileVersion)}`
  const query = tx
    .select({
      sourceEpoch: aiReviewAnalyses.sourceEpoch,
      sourceRevision: aiReviewAnalyses.sourceRevision,
      analysisSequence: aiReviewAnalyses.analysisSequence,
      status: aiReviewAnalyses.status,
      urgentReason: aiReviewAnalyses.urgentReason,
      authorizationLineageId: aiReviewAnalyses.authorizationLineageId,
      reviewAnalysisEpoch: aiReviewAnalyses.reviewAnalysisEpoch,
      matchesProfile,
      expiresAt: aiReviewAnalyses.expiresAt,
      operation: {
        state: aiOperations.state,
        command: aiOperations.command,
        capability: aiOperations.capability,
        organizationId: aiOperations.organizationId,
        propertyId: aiOperations.propertyId,
        reviewId: aiOperations.reviewId,
        sourceEpoch: aiOperations.sourceEpoch,
        sourceRevision: aiOperations.sourceRevision,
        analysisSequence: aiOperations.analysisSequence,
        authorizationLineageId: aiOperations.authorizationLineageId,
        noticeVersion: aiOperations.noticeVersion,
        noticeDigest: aiOperations.noticeDigest,
        sourcePolicyId: aiOperations.sourcePolicyId,
        redactionProfileVersion: aiOperations.redactionProfileVersion,
        capabilityFences: aiOperations.capabilityFences,
        sourceDigest: aiOperations.sourceDigest,
        sourceByteCount: aiOperations.sourceByteCount,
      },
    })
    .from(aiReviewAnalyses)
    .innerJoin(aiOperations, eq(aiOperations.id, aiReviewAnalyses.operationId))
    .where(
      and(
        eq(aiReviewAnalyses.organizationId, scope.organizationId),
        eq(aiReviewAnalyses.propertyId, scope.propertyId),
        eq(aiReviewAnalyses.reviewId, scope.reviewId),
        eq(aiReviewAnalyses.sourceEpoch, key.sourceEpoch),
        eq(aiReviewAnalyses.sourceRevision, key.sourceRevision),
        eq(aiReviewAnalyses.analysisSequence, key.analysisSequence),
      ),
    )
    .limit(1)
  const [row] = lock ? await query.for('share') : await query
  return row ?? null
}

async function readFacts(
  tx: Transaction,
  scope: Scope,
  lock: boolean,
): Promise<UrgentConflictFacts> {
  const authorization = await readAuthorization(tx, scope, lock)
  const profile = await readProfile(tx, scope, lock)
  const source = await readSource(tx, scope, lock)
  const analysis =
    source === null
      ? null
      : await readCurrentAnalysis(
          tx,
          scope,
          source,
          profile?.profileVersion ?? null,
          lock,
        )
  return { source, authorization, profile, analysis }
}

export function createReplyUrgentConflictCheck(
  dependencies: ReplyUrgentConflictDependencies,
): ReplyUrgentConflictCheck {
  async function check(
    input: ReplyUrgentConflictInput,
    connection: Pick<Database, 'execute'>,
    run: (scope: Scope) => Promise<UrgentConflictFacts>,
  ): Promise<ReplyUrgentConflict> {
    if (!validScope(input) || !isVerifiedReplyScenario(input.verification))
      return { status: 'indeterminate', reason: 'invalid_input' }
    if (!(await actorMayCheck(dependencies.propertyAccessFor(connection), input))) {
      return { status: 'indeterminate', reason: 'access' }
    }
    const facts = await run(input)
    return decideReplyUrgentConflict(
      bindingOf(input),
      facts,
      new Date(dependencies.nowEpochMillis()),
    )
  }

  return {
    read: (input) =>
      check(input, dependencies.db, (scope) =>
        dependencies.db.transaction((tx) => readFacts(tx, scope, false), {
          isolationLevel: 'repeatable read',
          accessMode: 'read only',
        }),
      ),
    checkSnapshot: (tx, input) =>
      check(input, tx, (scope) => readFacts(tx, scope, false)),
    async checkAttested(tx, input, independentlySerious) {
      if (!validScope(input) || typeof independentlySerious !== 'boolean')
        return { status: 'indeterminate', reason: 'invalid_input' }
      if (!(await actorMayCheck(dependencies.propertyAccessFor(tx), input)))
        return { status: 'indeterminate', reason: 'access' }
      return decideCurrentConflict(
        input,
        await readFacts(tx, input, true),
        new Date(dependencies.nowEpochMillis()),
        independentlySerious,
      )
    },
    checkLocked: (tx, input) => check(input, tx, (scope) => readFacts(tx, scope, true)),
  }
}
