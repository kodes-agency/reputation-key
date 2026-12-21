// Reads for the one-time retirement of legacy reply library links. Both only
// read; the Reply writer alone clears a link (ReplyLibraryRetirementEffects).
//
// The candidate page is the walk: replies joined to their Review for the
// Property, ordered by Organization, Property, Review and Reply, at most one
// page per call, resuming strictly after the last visited key. It takes no
// locks; the writer locks and rechecks each scope in its own transaction.
//
// The inspection is the independent proof: one statement over every reply, with
// no join, cursor, page bound or skipped lock, so it also counts a row the walk
// cannot reach (an orphan or a malformed tuple). A row is linked when any member
// of the four-column template tuple is non-null, complete or not. A voice digest
// or choice set with no tuple is reported apart and never treated as ownership.

import { sql, type SQL } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import type { ReplyLibraryRetirementScope } from '#/shared/db/reply-scope-effects'
import {
  REPLY_LIBRARY_RETIREMENT_PAGE_SIZE,
  type ReplyLibraryRetirementPassScope,
} from './reply-library-retirement-approval'

/** The walk's key, in order. */
export const REPLY_LIBRARY_RETIREMENT_ORDER = Object.freeze([
  'organization_id',
  'property_id',
  'review_id',
  'reply_id',
] as const)

export type ReplyLibraryRetirementCursor = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  replyId: string
}>

export type ReplyLibraryRetirementPageInput = Readonly<{
  scope: ReplyLibraryRetirementPassScope
  after: ReplyLibraryRetirementCursor | null
  limit: number
}>

export type ReplyLibraryRetirementInspection = Readonly<{
  /** Replies with any non-null member of the template tuple. Zero certifies. */
  remaining: number
  /** Of those, a tuple that is incomplete or outside the known layers. */
  malformed: number
  /** Of those, under an active Organization legal hold. */
  held: number
  /** Of those, with no Review of the same Organization: unresolved ownership. */
  orphaned: number
  /** Of those, pending approval or with a publication in flight or uncertain. */
  activeDependencies: number
  /** Replies with a library voice digest or choices but no tuple. Reported only. */
  voiceOnly: number
}>

const LINKED = sql.raw(
  'num_nonnulls(reply.template_layer, reply.template_ref, reply.template_revision, reply.template_wording_key) > 0',
)

const COMPLETE = sql.raw(`(
  reply.template_layer IN ('builtin', 'account', 'property')
  AND reply.template_ref IS NOT NULL
  AND reply.template_revision >= 1
  AND reply.template_wording_key IS NOT NULL
) IS TRUE`)

/** Organization legal hold over the row aliased `reply`. Static text only. */
const ACTIVE_HOLD = sql.raw(`EXISTS (
  SELECT 1 FROM operational_action_history_legal_holds AS hold
  WHERE hold.organization_id = reply.organization_id
    AND hold.released_at IS NULL
)`)

const OWNED = sql.raw(`EXISTS (
  SELECT 1 FROM reviews AS owner
  WHERE owner.id = reply.review_id
    AND owner.organization_id = reply.organization_id
)`)

const DEPENDENT = sql.raw(`(
  reply.status::text IN ('pending_approval', 'approved')
  OR reply.publication_state IN ('requested', 'authorized', 'sending', 'pending_observation', 'ambiguous')
  OR (reply.publication_state = 'terminal' AND reply.publication_last_error_class = 'ambiguous')
) IS TRUE`)

const ORDER = sql.raw(
  'reply.organization_id, review.property_id, reply.review_id, reply.id',
)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function inspectionError(detail: string): Error {
  return new Error(`reply library retirement: ${detail}`)
}

function count(value: unknown): number {
  const n = typeof value === 'string' && value !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
    throw inspectionError('unreadable count')
  return n
}

function integer(value: unknown, min: number): number | null {
  const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min ? n : null
}

function uuid(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null
}

function readCandidate(row: Record<string, unknown>): ReplyLibraryRetirementScope {
  const organizationId = row.organization_id
  const propertyId = uuid(row.property_id)
  const reviewId = uuid(row.review_id)
  const replyId = uuid(row.reply_id)
  const stateRevision = integer(row.state_revision, 1)
  const publicationCycle = integer(row.publication_cycle, 0)
  if (
    typeof organizationId !== 'string' ||
    organizationId.length === 0 ||
    !propertyId ||
    !reviewId ||
    !replyId ||
    stateRevision === null ||
    publicationCycle === null
  )
    throw inspectionError('unreadable candidate')
  return Object.freeze({
    organizationId,
    propertyId,
    reviewId,
    replyId,
    stateRevision,
    publicationCycle,
  })
}

function scopeFilter(scope: ReplyLibraryRetirementPassScope): SQL {
  if (scope.kind === 'all') return sql``
  const ids = scope.organizationIds.map((id) => sql`${id}`)
  return sql`AND reply.organization_id IN (${sql.join(ids, sql`, `)})`
}

function resumeFilter(after: ReplyLibraryRetirementCursor | null): SQL {
  if (!after) return sql``
  return sql`AND (reply.organization_id, review.property_id, reply.review_id, reply.id) > (${after.organizationId}, ${after.propertyId}::uuid, ${after.reviewId}::uuid, ${after.replyId}::uuid)`
}

/** One page of linked replies, read-only and unlocked, in walk order. */
export async function listReplyLibraryRetirementCandidates(
  tx: Tx,
  input: ReplyLibraryRetirementPageInput,
): Promise<ReadonlyArray<ReplyLibraryRetirementScope>> {
  const { limit } = input
  if (!Number.isInteger(limit) || limit < 1 || limit > REPLY_LIBRARY_RETIREMENT_PAGE_SIZE)
    throw inspectionError('invalid page size')
  const result = await tx.execute(sql`
    SELECT
      reply.organization_id,
      review.property_id::text AS property_id,
      reply.review_id::text AS review_id,
      reply.id::text AS reply_id,
      reply.state_revision::text AS state_revision,
      reply.publication_cycle::text AS publication_cycle
    FROM replies AS reply
    JOIN reviews AS review
      ON review.id = reply.review_id
     AND review.organization_id = reply.organization_id
    WHERE ${LINKED} ${scopeFilter(input.scope)} ${resumeFilter(input.after)}
    ORDER BY ${ORDER}
    LIMIT ${limit}
  `)
  const rows = result.rows as ReadonlyArray<Record<string, unknown>>
  if (rows.length > limit) throw inspectionError('page overflow')
  return Object.freeze(rows.map(readCandidate))
}

/** Every linked reply on the primary, counted independently of the walk. */
export async function inspectReplyLibraryRetirement(
  tx: Tx,
): Promise<ReplyLibraryRetirementInspection> {
  const result = await tx.execute(sql`
    SELECT
      count(*) FILTER (WHERE linked_reply.linked)::int AS remaining,
      count(*) FILTER (WHERE linked_reply.linked AND NOT linked_reply.complete)::int AS malformed,
      count(*) FILTER (WHERE linked_reply.linked AND linked_reply.held)::int AS held,
      count(*) FILTER (WHERE linked_reply.linked AND NOT linked_reply.owned)::int AS orphaned,
      count(*) FILTER (WHERE linked_reply.linked AND linked_reply.dependent)::int AS active_dependencies,
      count(*) FILTER (WHERE NOT linked_reply.linked)::int AS voice_only
    FROM (
      SELECT
        ${LINKED} AS linked,
        ${COMPLETE} AS complete,
        ${ACTIVE_HOLD} AS held,
        ${OWNED} AS owned,
        ${DEPENDENT} AS dependent
      FROM replies AS reply
      WHERE ${LINKED}
         OR reply.voice_digest IS NOT NULL
         OR reply.voice_choices IS NOT NULL
    ) AS linked_reply
  `)
  const row = result.rows[0] as Record<string, unknown> | undefined
  if (!row) throw inspectionError('no inspection result')
  return Object.freeze({
    remaining: count(row.remaining),
    malformed: count(row.malformed),
    held: count(row.held),
    orphaned: count(row.orphaned),
    activeDependencies: count(row.active_dependencies),
    voiceOnly: count(row.voice_only),
  })
}
