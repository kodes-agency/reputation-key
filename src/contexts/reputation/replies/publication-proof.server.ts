import { and, desc, eq } from 'drizzle-orm'
import {
  replyPublicationAttempts as attempts,
  replyPublicationAuthorizations as cycles,
} from '#/shared/db/schema/review.schema'
import type { Tx } from '#/shared/outbox/commit'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import type { ReplyWriterAuthority } from '#/contexts/ai/public-api'
import { googleReplyTextDigest } from '../domain/google-reply-observation'
import {
  decisionForReply,
  reviewablePublication,
  timedAdoptionMatches,
} from '../domain/reviewed-publication'
import { isReviewError, reviewError } from '../domain/review-errors'
import type { Reply } from '../domain/review-types'
import { replyFromRow } from './reply-mapper.server'
import { replyContentAllowed } from './reply-content-policy.server'
import {
  lockDeliverySnapshot,
  deliveryTime as publicationTime,
  type DeliveryFacts,
  type DeliveryScope,
  type InternalReply,
  type ReplyChecks,
} from './reply-delivery-snapshot.server'
import { detailsCurrent, savedLocalChoice } from './reply-origin-check.server'
import { savedWriter } from './writer-frame-check.server'
import type { ReviewedInput } from './reply-command-store.port.server'
import { requireReplyManager } from './reply-access.server'

export type PublicationChecks = ReplyChecks &
  Readonly<{ writerAuthority?: ReplyWriterAuthority }>
type Authorization = typeof cycles.$inferSelect
export type LockedPublication = { facts: DeliveryFacts; reply: InternalReply }
type Current = LockedPublication

export { publicationTime }

export async function deliveryForPublication(
  tx: Tx,
  checks: PublicationChecks,
  scope: DeliveryScope,
  reply: Reply,
  manager?: ReviewedInput,
): Promise<Current | null> {
  if (manager) {
    requireReplyManager(manager.actor)
    if (
      !manager.expectedReply ||
      !manager.expectedInputVersion ||
      !matchesExpectedReply(reply, manager.expectedReply)
    )
      return null
  }
  try {
    const current = await lockDeliverySnapshot(
      tx,
      checks,
      scope,
      manager?.actor,
      manager?.expectedInputVersion,
    )
    const row = current.reply
    if (
      !row ||
      !matchesExpectedReply(row, reply) ||
      row.status !== reply.status ||
      row.publicationCycle !== reply.publicationCycle ||
      row.publicationState !== reply.publicationState ||
      row.publicationAttempts !== reply.publicationAttempts ||
      row.publicationLastErrorClass !== reply.publicationLastErrorClass ||
      row.text !== reply.text
    )
      return null
    return { facts: current.facts, reply: row }
  } catch (error) {
    // Definitive source absence differs from a failed lookup. The claim
    // caller may cancel only the very cycle its own snapshot still matches.
    if (isReviewError(error) && error.code === 'invalid_transition') return null
    throw error
  }
}

function sameCycle(row: InternalReply, auth: Authorization, facts: DeliveryFacts) {
  return (
    auth.replyId === row.id &&
    auth.publicationCycle === row.publicationCycle &&
    auth.reviewId === row.reviewId &&
    auth.organizationId === row.organizationId &&
    auth.propertyId === facts.propertyId &&
    auth.sourceEpoch === facts.sourceEpoch &&
    auth.materialReviewRevision === facts.sourceRevision &&
    auth.normalizationVersion === 'google-reply-v1' &&
    auth.expectedReplyDigest === googleReplyTextDigest(row.text)
  )
}

function sameAdoption(row: InternalReply, auth: Authorization) {
  return (
    row.adoptionId === auth.adoptionId &&
    row.aiDraftExpiresAt?.getTime() === auth.adoptionExpiresAt?.getTime()
  )
}

/** Bring the attempt's exact original authority along. Its composite foreign
 * key also pins the source, normalization, authorized revision and digest.
 * A later ambiguous or successful send must obscure any earlier failure. */
async function latestAttempt(tx: Tx, { facts, reply }: Current) {
  const [last] = await tx
    .select({ attempt: attempts, auth: cycles })
    .from(attempts)
    .innerJoin(
      cycles,
      and(
        eq(cycles.replyId, attempts.replyId),
        eq(cycles.publicationCycle, attempts.publicationCycle),
        eq(cycles.organizationId, attempts.organizationId),
        eq(cycles.propertyId, attempts.propertyId),
        eq(cycles.reviewId, attempts.reviewId),
        eq(cycles.replyStateRevision, attempts.replyStateRevision),
      ),
    )
    .where(
      and(
        eq(attempts.organizationId, facts.organizationId),
        eq(attempts.propertyId, facts.propertyId),
        eq(attempts.reviewId, facts.reviewId),
        eq(attempts.replyId, reply.id),
      ),
    )
    .orderBy(desc(attempts.publicationCycle), desc(attempts.attemptNumber))
    .limit(1)
    .for('share')
  return last
}

async function reviewedCycle(tx: Tx, { facts, reply }: Current) {
  const [auth] = await tx
    .select()
    .from(cycles)
    .where(
      and(
        eq(cycles.organizationId, facts.organizationId),
        eq(cycles.propertyId, facts.propertyId),
        eq(cycles.reviewId, facts.reviewId),
        eq(cycles.replyId, reply.id),
        eq(cycles.publicationCycle, reply.publicationCycle),
      ),
    )
    .for('share')
  return auth ?? null
}

async function onceClaimed(tx: Tx, current: Current, auth: Authorization) {
  const { reply, facts } = current
  if (!sameCycle(reply, auth, facts) || !sameAdoption(reply, auth)) return false
  const last = await latestAttempt(tx, current)
  if (
    !last ||
    last.attempt.publicationCycle > reply.publicationCycle ||
    (last.attempt.publicationCycle === reply.publicationCycle
      ? last.attempt.attemptNumber !== reply.publicationAttempts
      : reply.publicationAttempts !== 0)
  )
    return false
  return timedAdoptionMatches(
    { ...auth, end: auth.adoptionExpiresAt?.getTime() ?? null },
    {
      ...last.auth,
      end: last.auth.adoptionExpiresAt?.getTime() ?? null,
      claimedAt: last.attempt.createdAt.getTime(),
      outcome: last.attempt.outcome,
    },
  )
}

async function writerHealth(
  tx: Tx,
  checks: PublicationChecks,
  current: Current,
  cycle?: Authorization | null,
) {
  const { facts, reply } = current

  if (reply.originKind === 'provider' && !checks.writerAuthority)
    throw reviewError('build_config_error', 'Writer checks are unavailable.')
  const timely =
    !!cycle &&
    sameAdoption(reply, cycle) &&
    !!reply.aiDraftExpiresAt &&
    reply.aiDraftExpiresAt <= (await publicationTime(tx, checks)) &&
    (await onceClaimed(tx, current, cycle))
  if (
    (cycle !== undefined && (!cycle || !sameAdoption(reply, cycle))) ||
    !(await savedWriter(
      tx,
      checks.writerAuthority,
      facts,
      reply,
      await publicationTime(tx, checks),
      timely,
    ))
  )
    return { valid: false, expiresAt: null }
  return {
    valid: true,
    expiresAt: timely ? null : (reply.aiDraftExpiresAt?.getTime() ?? 0),
  }
}

export function isAiWording(reply: InternalReply) {
  return reply.aiGenerated || reply.originKind === 'provider'
}

export async function replyHealth(
  tx: Tx,
  checks: PublicationChecks,
  current: Current,
  cycle?: Authorization | null,
) {
  const { facts, reply } = current
  const details = detailsCurrent(facts, reply)
  const content = replyContentAllowed(facts, reply)
  const ai = isAiWording(reply)
  let origin: 'valid' | 'writer' | 'wording' = 'valid'
  let expiresAt: number | null = null
  if (ai) {
    const writer = await writerHealth(tx, checks, current, cycle)
    if (!writer.valid) origin = 'writer'
    expiresAt = writer.expiresAt
  } else if (reply.originKind === 'local') {
    const saved = await savedLocalChoice(
      tx,
      facts,
      reply,
      await publicationTime(tx, checks),
    )
    expiresAt = saved?.expiresAt ?? 0
  } else if (
    reply.templateLayer ||
    reply.templateRef ||
    reply.templateRevision ||
    reply.templateWordingKey
  ) {
    // No implicit promotion of an older unpublished library selection.
    origin = 'wording'
  }
  // This is the claim instant too. A successful claim must record the very
  // instant at which the last locked dependency was still valid.
  const checkedAt = await publicationTime(tx, checks)
  if (expiresAt !== null && checkedAt.getTime() >= expiresAt)
    origin = ai ? 'writer' : 'wording'
  return { details, content, ai, origin, checkedAt }
}

function guest(reviewed: string | null, current: string) {
  return !reviewed
    ? ('missing' as const)
    : reviewed === current
      ? ('same' as const)
      : ('changed' as const)
}

/** The one decision used by detail, approval, explicit return and retry.
 * Caller has already checked manager access, predecessor and current input. */
export async function reviewedDecision(
  tx: Tx,
  checks: PublicationChecks,
  current: Current,
) {
  const { facts, reply } = current
  const failed = reply.status === 'publish_failed'
  const previous = failed ? await reviewedCycle(tx, current) : undefined
  let outcome: string | null = null
  if (failed) {
    const latest = await latestAttempt(tx, current)
    if (reply.publicationAttempts > 0) {
      if (
        !previous ||
        !latest ||
        latest.attempt.publicationCycle !== reply.publicationCycle ||
        latest.attempt.attemptNumber !== reply.publicationAttempts
      )
        return null
      outcome = latest.attempt.outcome
    } else if (latest && latest.attempt.publicationCycle >= reply.publicationCycle)
      return null
    if (
      previous &&
      (previous.expectedReplyDigest !== googleReplyTextDigest(reply.text) ||
        previous.replyStateRevision > reply.stateRevision ||
        previous.normalizationVersion !== 'google-reply-v1')
    )
      return null
  }
  const action = reviewablePublication(replyFromRow(reply), outcome)
  if (!action) return null
  const proof = failed
    ? (previous?.reviewedInputVersion ?? null)
    : reply.submittedInputVersion
  const health = await replyHealth(tx, checks, current, previous)
  const input =
    previous && !sameCycle(reply, previous, facts)
      ? 'changed'
      : guest(proof, facts.replyInputVersion)
  return decisionForReply(action, { ...health, guest: input })
}

export async function canSubmit(tx: Tx, checks: PublicationChecks, current: Current) {
  const health = await replyHealth(tx, checks, current)
  return (
    health.origin === 'valid' &&
    health.details &&
    health.content &&
    current.facts.contentExpiresAt > health.checkedAt
  )
}

export async function claimProblem(
  tx: Tx,
  checks: PublicationChecks,
  current: Current,
  auth: Authorization,
) {
  const { facts, reply } = current
  const health = await replyHealth(tx, checks, current, auth)
  const sourceChanged =
    !sameCycle(reply, auth, facts) ||
    auth.reviewedInputVersion !== facts.replyInputVersion ||
    facts.contentExpiresAt <= health.checkedAt
  if (
    sourceChanged ||
    health.origin !== 'valid' ||
    !health.details ||
    !health.content ||
    auth.replyStateRevision !== reply.stateRevision ||
    auth.adoptionId !== reply.adoptionId
  ) {
    return {
      at: health.checkedAt,
      cause: health.ai
        ? ('ai_draft_withdrawn' as const)
        : sourceChanged && auth.reviewedInputVersion
          ? ('source_changed' as const)
          : ('policy' as const),
    }
  }
  return { at: health.checkedAt, cause: null }
}
