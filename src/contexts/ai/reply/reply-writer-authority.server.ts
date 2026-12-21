import { isDeepStrictEqual } from 'node:util'
import { and, eq, inArray, gt, isNull } from 'drizzle-orm'
import {
  aiOperations as operations,
  aiPropertyProcessingProfiles,
  reviewSourceContents as contents,
  reviews,
} from '#/shared/db/schema'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import type {
  ReplyWriterProof,
  ReplyWriterOrigin,
} from '#/shared/reply/reply-drafting-v3-binding'
import {
  replyWriterOriginSchema,
  writerOrigin,
} from '#/shared/reply/reply-drafting-v3-binding'
import {
  isServedAiExecution,
  type AiRuntimePolicy,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { mapOperation, sameLineage } from '../execution/ai-operation-row.server'
import {
  replyStageKeys,
  REPLY_STAGE_PROVIDER,
} from '../execution/reply-stage-claims.server'
import { isCurrentAuthorizedEffect } from '../execution/ai-authorized-effect.server'
import {
  readCurrentReviewSource,
  sourceHoldsOperation,
} from '../execution/ai-review-source-fence.server'
import { draftReviewScope } from './draft-review-scope.server'
import type { ReplyUrgentConflictCheck } from '../analysis/reply-urgent-conflict.server'

type Operation = typeof operations.$inferSelect
type Scope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
  replyInputVersion: string
  sourceEpoch: number
  sourceRevision: number
  googleConnectionId: string | null
}>
type Binding = Scope &
  Readonly<{
    baseReplyStateRevision: number
    propertyProfileVersion: number
    replyDraftingEpoch: number
    origin: ReplyWriterOrigin
  }>
type Acceptance = Readonly<{
  actor: AuthContext
  proof: ReplyWriterProof
  boundary: 'delivery' | 'acceptance'
}>
type Receipt = Readonly<{ stateRevision: number; replyStateRevision: number }>
type Check = Binding &
  Readonly<{
    /** The credential is checked only before acceptance. A saved reply relies
     * on the settled operation and its adoption disposition, never a token. */
    incoming?: Acceptance
    adopted?: Receipt | 'retained'
  }>
export type AuthorizeDraftActor = (
  tx: Tx,
  input: Pick<Scope, 'organizationId' | 'propertyId' | 'sourceEpoch'> & {
    actor: AuthContext
  },
  at: Date,
) => Promise<boolean>
type Dependencies = Readonly<{
  policy: AiRuntimePolicy
  now: () => Date
  authorize: AuthorizeDraftActor
  urgent: ReplyUrgentConflictCheck
}>
export type ReplyWriterAuthority = Readonly<{
  current: (tx: Tx, input: Check) => Promise<boolean>
  adopt: (tx: Tx, input: Acceptance & Receipt) => Promise<boolean>
}>

function received(row: Operation) {
  return (
    row.executionPermitId !== null &&
    row.executionAttempt === 1 &&
    row.budgetSettledAt !== null &&
    row.actualMicros !== null &&
    row.draftDeadlineEpochMillis !== null &&
    row.budgetSettledAt.getTime() < row.draftDeadlineEpochMillis
  )
}
function succeeded(row: Operation) {
  return (
    received(row) &&
    row.state === 'succeeded' &&
    row.draftSettlement === 'known_success' &&
    row.failureCode === null
  )
}
function matchesAdoption(row: Operation, check: Check) {
  const { incoming, adopted } = check
  if (!adopted && !incoming) return false
  if (adopted) {
    if (
      row.replyAdoptionDisposition !== 'adopted' ||
      !row.adoptedReplyRevision ||
      !row.adoptedReviewReplyStateRevision
    )
      return false
    if (
      adopted !== 'retained' &&
      (row.adoptedReplyRevision !== adopted.stateRevision ||
        row.adoptedReviewReplyStateRevision !== adopted.replyStateRevision)
    )
      return false
  } else if (
    row.replyAdoptionDisposition !== 'none' ||
    row.adoptedReplyRevision !== null ||
    row.adoptedReviewReplyStateRevision !== null
  )
    return false
  return true
}
function matchesProof(row: Operation, check: Check) {
  if (!matchesAdoption(row, check)) return false
  const { incoming } = check
  if (!incoming) return true
  const { proof, actor } = incoming
  return (
    actor.organizationId === check.organizationId &&
    row.actorUserId === actor.userId &&
    proof.actorId === actor.userId &&
    proof.organizationId === check.organizationId &&
    proof.reviewId === check.reviewId &&
    proof.propertyId === check.propertyId &&
    proof.replyInputVersion === check.replyInputVersion &&
    proof.sourceEpoch === check.sourceEpoch &&
    proof.sourceRevision === check.sourceRevision &&
    proof.propertyProfileVersion === check.propertyProfileVersion &&
    proof.baseReplyStateRevision === check.baseReplyStateRevision &&
    proof.replyDraftingEpoch === check.replyDraftingEpoch &&
    proof.requestKey === row.draftRequestKey &&
    proof.intentDigest === row.draftIntentDigest &&
    proof.draftExpiresAtEpochMillis <= row.expiresAt.getTime() &&
    proof.issuedAtEpochMillis >= row.createdAt.getTime() &&
    proof.issuedAtEpochMillis < row.draftDeadlineEpochMillis! &&
    isDeepStrictEqual(writerOrigin(proof), check.origin)
  )
}

function provenRepair(rows: Operation[], writer: Operation, final: Operation) {
  return (
    rows.length === 3 &&
    final.draftStage === 'repair' &&
    final.repairParentOperationId === writer.id &&
    received(writer) &&
    writer.draftStyleDigest === final.draftStyleDigest &&
    writer.state === 'failed' &&
    writer.failureCode === 'output_invalid' &&
    writer.draftSettlement === 'known_output_invalid' &&
    writer.replyAdoptionDisposition === 'none' &&
    !!writer.draftEligibleFaults?.length &&
    isDeepStrictEqual(writer.draftEligibleFaults, final.draftRepairFaults)
  )
}

function provenChain(rows: Operation[], check: Check) {
  const { origin } = check
  const classifier = rows.find((row) => row.id === origin.classificationId)
  const writer = rows.find((row) => row.id === origin.writerOperationId)
  const final = rows.find((row) => row.id === origin.operationId)
  if (
    !classifier ||
    !writer ||
    !final ||
    classifier.draftStage !== 'classify' ||
    !classifier.draftIsFirst ||
    classifier.replyAdoptionDisposition !== 'none' ||
    !succeeded(classifier) ||
    !succeeded(final) ||
    writer.draftStage !== 'write' ||
    writer.draftClassifierOperationId !== classifier.id ||
    final.draftClassifierOperationId !== classifier.id ||
    final.executionPermitId !== origin.executionPermitId ||
    !matchesProof(final, check)
  )
    return false
  if (final === writer) return rows.length === 2 && final.repairParentOperationId === null
  return provenRepair(rows, writer, final)
}

function matchesRequest(row: Operation, first: Operation, fingerprint: string) {
  return (
    row.requestFingerprint === first.requestFingerprint &&
    row.requestFingerprint === fingerprint &&
    row.actorUserId === first.actorUserId &&
    row.draftRequestKey === first.draftRequestKey &&
    row.draftIntentDigest === first.draftIntentDigest &&
    row.draftDeadlineEpochMillis === first.draftDeadlineEpochMillis &&
    row.expiresAt.getTime() === first.expiresAt.getTime()
  )
}

function matchesOrigin(row: Operation, check: Check) {
  const { origin } = check
  return (
    row.propertyProfileVersion === check.propertyProfileVersion &&
    row.authorizationLineageId === origin.authorizationLineageId &&
    row.noticeVersion === origin.noticeVersion &&
    row.noticeDigest === origin.noticeDigest &&
    row.baseReplyStateRevision === check.baseReplyStateRevision &&
    row.concreteReplyLanguageTag === origin.concreteLanguageTag &&
    row.concreteReplyTemplateGroup === origin.templateGroup &&
    row.replyBrandProfileVersion === origin.replyBrandProfileVersion &&
    row.replyBrandDisplayNameDigest === origin.replyBrandDisplayNameDigest
  )
}

async function currentStage(
  tx: Tx,
  deps: Dependencies,
  check: Check,
  row: Operation,
  first: Operation,
  source: NonNullable<Awaited<ReturnType<typeof readCurrentReviewSource>>>,
  stageCountry: string,
) {
  const { origin } = check
  const { binding, identity, providerLineage } = mapOperation(row)
  const { capabilityFence: fence, replyDraftingV3: stage } = binding
  if (
    identity.command !== 'reply' ||
    fence.capability !== 'reply_drafting' ||
    !stage ||
    !sameLineage(providerLineage, REPLY_STAGE_PROVIDER) ||
    !isServedAiExecution(binding, deps.policy) ||
    !matchesRequest(row, first, replyStageKeys(identity, binding).requestFingerprint) ||
    stage.decisionId !== origin.decisionId ||
    stage.replyInputVersion !== check.replyInputVersion ||
    row.sourceEpoch !== check.sourceEpoch ||
    row.sourceRevision !== check.sourceRevision ||
    !sourceHoldsOperation(source, row, check, deps.now()) ||
    !matchesOrigin(row, check) ||
    fence.replyDraftingEpoch !== check.replyDraftingEpoch ||
    fence.baseReplyStateRevision !== check.baseReplyStateRevision ||
    !(await isCurrentAuthorizedEffect(tx, {
      operation: row,
      capability: 'reply_drafting',
      capabilityFence: fence,
      runtimePolicy: deps.policy,
      stageCountry,
    }))
  )
    return false
  return true
}

async function currentFamily(tx: Tx, check: Check, deps: Dependencies) {
  const { organizationId, propertyId, reviewId, origin } = check
  if (
    !check.googleConnectionId ||
    check.googleConnectionId !== origin.googleConnectionId ||
    !replyWriterOriginSchema.safeParse(origin).success
  )
    return false
  const source = await readCurrentReviewSource(tx, {
    organizationId,
    propertyId,
    reviewId,
    lockContents: true,
  })
  if (
    !source ||
    (!check.adopted && source.replyStateRevision !== check.baseReplyStateRevision)
  )
    return false
  const [version] = await tx
    .select({ id: contents.replyInputVersion })
    .from(contents)
    .where(
      and(
        eq(contents.organizationId, organizationId),
        eq(contents.propertyId, propertyId),
        eq(contents.reviewId, reviewId),
        eq(contents.googleConnectionId, check.googleConnectionId),
        eq(contents.sourceEpoch, check.sourceEpoch),
        eq(contents.sourceRevision, check.sourceRevision),
      ),
    )
  if (version?.id !== check.replyInputVersion) return false
  const [profile] = await tx
    .select({ country: aiPropertyProcessingProfiles.countryCode })
    .from(aiPropertyProcessingProfiles)
    .where(
      and(
        eq(aiPropertyProcessingProfiles.organizationId, organizationId),
        eq(aiPropertyProcessingProfiles.propertyId, propertyId),
      ),
    )
    .for('share')
  if (!profile?.country) return false
  const rows = await tx
    .select()
    .from(operations)
    .where(
      and(
        draftReviewScope({ organizationId, propertyId, reviewId }),
        inArray(operations.id, [
          origin.classificationId,
          origin.writerOperationId,
          origin.operationId,
        ]),
      ),
    )
    .orderBy(operations.id)
    .for('update')
  if (!provenChain(rows, check)) return false
  const first = rows[0]!
  for (const row of rows) {
    if (!(await currentStage(tx, deps, check, row, first, source, profile.country)))
      return false
  }
  // No advisory Urgent read after the manager has accepted an independent answer.
  if (check.incoming && !check.adopted) {
    const { actor, boundary } = check.incoming
    if (
      (
        await deps.urgent.checkAttested(
          tx,
          {
            organizationId,
            propertyId,
            reviewId,
            actor,
            actorUserId: actor.userId,
            googleConnectionId: check.googleConnectionId,
            replyInputVersion: check.replyInputVersion,
            boundary,
          },
          origin.frame.scenario === 'serious',
        )
      ).status !== 'clear'
    )
      return false
  }
  const now = deps.now()
  return (
    source.contentExpiresAt > now &&
    (!check.incoming || check.incoming.proof.tokenExpiresAtEpochMillis > now.getTime())
  )
}

export function createReplyWriterAuthority(deps: Dependencies): ReplyWriterAuthority {
  return {
    async current(tx, check) {
      if (
        check.incoming &&
        !(await deps.authorize(
          tx,
          {
            organizationId: check.organizationId,
            propertyId: check.propertyId,
            actor: check.incoming.actor,
            sourceEpoch: check.sourceEpoch,
          },
          deps.now(),
        ))
      )
        return false
      return currentFamily(tx, check, deps)
    },
    async adopt(tx, { proof, actor, boundary, stateRevision, replyStateRevision }) {
      const now = deps.now()
      if (
        boundary !== 'acceptance' ||
        proof.tokenExpiresAtEpochMillis <= now.getTime() ||
        actor.userId !== proof.actorId ||
        actor.organizationId !== proof.organizationId ||
        stateRevision !== (proof.baseReply?.stateRevision ?? 0) + 1 ||
        replyStateRevision !== proof.baseReplyStateRevision + 1
      )
        return false
      const [parent] = await tx
        .select({ revision: reviews.replyStateRevision })
        .from(reviews)
        .where(
          and(
            eq(reviews.id, proof.reviewId),
            eq(reviews.organizationId, proof.organizationId),
            eq(reviews.propertyId, proof.propertyId),
          ),
        )
      if (parent?.revision !== replyStateRevision) return false
      const receipt = await tx
        .update(operations)
        .set({
          replyAdoptionDisposition: 'adopted',
          adoptedReplyRevision: stateRevision,
          adoptedReviewReplyStateRevision: replyStateRevision,
          updatedAt: now,
        })
        .where(
          and(
            eq(operations.id, proof.operationId),
            eq(operations.actorUserId, actor.userId),
            eq(operations.organizationId, actor.organizationId),
            eq(operations.propertyId, proof.propertyId),
            eq(operations.reviewId, proof.reviewId),
            eq(operations.executionPermitId, proof.executionPermitId),
            eq(operations.executionAttempt, 1),
            eq(operations.draftRequestKey, proof.requestKey),
            eq(operations.draftDecisionId, proof.decisionId),
            eq(operations.state, 'succeeded'),
            eq(operations.draftSettlement, 'known_success'),
            gt(operations.expiresAt, now),
            inArray(operations.draftStage, ['write', 'repair']),
            eq(operations.replyAdoptionDisposition, 'none'),
            isNull(operations.adoptedReplyRevision),
            isNull(operations.adoptedReviewReplyStateRevision),
          ),
        )
        .returning({ id: operations.id })
      return receipt.length === 1
    },
  }
}
