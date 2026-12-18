// Review context — the bounded, text-free check that expected Review sources
// are still current. A foreign reader (Guest Voice) holds a population row it
// read earlier; before it releases that row's date, rating or Inbox link it asks
// Review, once, which of at most 100 such rows are still exactly that source.
//
// The rules are Review's own: an active Review of a Property still on the
// asked source epoch, whose content row is on the same source epoch and
// revision, whose content clock has not passed at the time of the check, and
// whose Property-local day comes from the same `ai_property_local_date_v1` the
// population read uses. The statement selects
// Review ids only: no words, names, lengths or digests. Analysis size limits do
// not apply here — an oversized current Review is still a current source.

import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type { LoggerPort } from '#/shared/domain/logger.port'
import { reviewId, type ReviewId } from '#/shared/domain/ids'
import { trace } from '#/shared/observability/trace'
import {
  MAX_CURRENT_SOURCE_MEMBER_CANDIDATES,
  type CurrentSourceMemberCandidate,
  type CurrentSourceMembersRequest,
  type CurrentSourceMembersResult,
} from './ai-review-source.port.server'

/** The same budget as the population read these candidates came from. */
const CURRENT_SOURCE_MEMBERS_BUDGET_MS = 5_000
const MAX_SOURCE_EPOCH = 2_147_483_647
const MAX_ORGANIZATION_ID_LENGTH = 255
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const LOCAL_DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/u
// The timezone shape `ai_property_local_date_v1` accepts (`UTC`, or an area
// and one or more locations); anything else is NULL there.
const TIMEZONE_AREA = /^[A-Za-z_]+$/u
const TIMEZONE_LOCATION = /^[A-Za-z0-9_+-]+$/u
const MAX_TIMEZONE_LENGTH = 64
const MIN_LOCAL_YEAR = 1970
const MAX_LOCAL_YEAR = 2100

export const CURRENT_SOURCE_MEMBERS_READ_FAILED =
  'review_current_source_members_read_failed'
const MAX_CAUSE_DEPTH = 3
const MAX_NAME_LENGTH = 64
const CODE_SHAPE = /^[A-Za-z0-9_.:-]{1,64}$/u

type CheckedCandidate = Readonly<{
  reviewId: string
  sourceRevision: number
  analysisSequence: number
  localDate: string
  rating: number
}>

const INVALID = Object.freeze({ status: 'invalid_request' as const })
const READ_FAILED = Object.freeze({ status: 'read_failed' as const })

function isTimezoneShape(timezone: string): boolean {
  if (timezone === 'UTC') return true
  const [area, ...locations] = timezone.split('/')
  return (
    area !== undefined &&
    TIMEZONE_AREA.test(area) &&
    locations.length > 0 &&
    locations.every((location) => TIMEZONE_LOCATION.test(location))
  )
}

function isSafeNonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** A real calendar day the local-date function can produce. */
function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = LOCAL_DATE_SHAPE.exec(value)
  if (match === null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (year < MIN_LOCAL_YEAR || year > MAX_LOCAL_YEAR) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function checkCandidate(
  candidate: CurrentSourceMemberCandidate,
): CheckedCandidate | null {
  if (typeof candidate !== 'object' || candidate === null) return null
  const { reviewId: id, sourceRevision, analysisSequence, localDate, rating } = candidate
  if (
    typeof id !== 'string' ||
    !UUID_SHAPE.test(id) ||
    !isSafeNonnegativeInteger(sourceRevision) ||
    !isSafeNonnegativeInteger(analysisSequence) ||
    !isLocalDate(localDate) ||
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5
  ) {
    return null
  }
  return {
    reviewId: id.toLowerCase(),
    sourceRevision,
    analysisSequence,
    localDate,
    rating,
  }
}

/**
 * The distinct expectations, or null for a request that cannot be answered as
 * asked: too many candidates, a malformed one, or one Review expected at two
 * different versions (answering by id would let either expectation pass).
 */
export function checkCurrentSourceMembersRequest(
  input: CurrentSourceMembersRequest,
): readonly CheckedCandidate[] | null {
  if (
    typeof input.organizationId !== 'string' ||
    input.organizationId.length === 0 ||
    input.organizationId.length > MAX_ORGANIZATION_ID_LENGTH ||
    typeof input.propertyId !== 'string' ||
    !UUID_SHAPE.test(input.propertyId) ||
    !Number.isSafeInteger(input.sourceEpoch) ||
    input.sourceEpoch < 0 ||
    input.sourceEpoch > MAX_SOURCE_EPOCH ||
    typeof input.timezone !== 'string' ||
    input.timezone.length > MAX_TIMEZONE_LENGTH ||
    !isTimezoneShape(input.timezone) ||
    !Array.isArray(input.candidates) ||
    input.candidates.length > MAX_CURRENT_SOURCE_MEMBER_CANDIDATES
  ) {
    return null
  }
  const byId = new Map<string, CheckedCandidate>()
  for (const raw of input.candidates) {
    const candidate = checkCandidate(raw)
    if (candidate === null) return null
    const earlier = byId.get(candidate.reviewId)
    if (earlier === undefined) {
      byId.set(candidate.reviewId, candidate)
      continue
    }
    if (
      earlier.sourceRevision !== candidate.sourceRevision ||
      earlier.analysisSequence !== candidate.analysisSequence ||
      earlier.localDate !== candidate.localDate ||
      earlier.rating !== candidate.rating
    ) {
      return null
    }
  }
  return [...byId.values()]
}

/**
 * One statement for every candidate. Each candidate row joins at most one
 * Review by primary key inside the tenant, so the statement reads at most 100
 * Reviews whatever the Property's size.
 */
export function currentSourceMembersSql(
  input: Pick<
    CurrentSourceMembersRequest,
    'organizationId' | 'propertyId' | 'sourceEpoch' | 'timezone'
  >,
  candidates: readonly CheckedCandidate[],
) {
  const expected = sql.join(
    candidates.map(
      (candidate) =>
        sql`(${candidate.reviewId}::uuid, ${candidate.sourceRevision}::bigint, ${candidate.analysisSequence}::bigint, ${candidate.localDate}::date, ${candidate.rating}::integer)`,
    ),
    sql`, `,
  )
  return sql`
    WITH captured AS (
      SELECT transaction_timestamp() AS now
    ),
    expected (review_id, source_revision, analysis_sequence, local_date, rating) AS (
      VALUES ${expected}
    )
    SELECT review."id"::text AS "reviewId"
    FROM expected
    INNER JOIN "reviews" AS review
      ON review."id" = expected.review_id
    INNER JOIN "properties" AS property
      ON property."organization_id" = review."organization_id"
     AND property."id" = review."property_id"
    INNER JOIN "review_source_contents" AS source
      ON source."organization_id" = review."organization_id"
     AND source."property_id" = review."property_id"
     AND source."review_id" = review."id"
    CROSS JOIN captured
    WHERE review."organization_id" = ${input.organizationId}
      AND review."property_id" = ${input.propertyId}::uuid
      -- A reader holding an epoch the Property has since left proves nothing.
      AND property."source_epoch" = ${input.sourceEpoch}
      AND review."source_content_state" = 'active'
      AND review."source_epoch" = ${input.sourceEpoch}
      AND source."source_epoch" = ${input.sourceEpoch}
      AND review."source_revision" = expected.source_revision
      AND source."source_revision" = expected.source_revision
      AND review."analysis_sequence" = expected.analysis_sequence
      AND source."rating" = expected.rating
      AND source."content_expires_at" > captured.now
      AND ai_property_local_date_v1(
        source."reviewed_at",
        ${input.timezone}
      ) = expected.local_date
    LIMIT ${candidates.length + 1}
  `
}

function codeOf(error: unknown): string | number | undefined {
  let current = error
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && typeof current === 'object' && current !== null;
    depth += 1
  ) {
    const { code, cause } = current as { code?: unknown; cause?: unknown }
    if (typeof code === 'number' && Number.isSafeInteger(code)) return code
    if (typeof code === 'string' && CODE_SHAPE.test(code)) return code
    current = cause
  }
  return undefined
}

/** Names the failure's error class and SQLSTATE only: never the statement or its values. */
function logReadFailure(logger: Pick<LoggerPort, 'warn'> | undefined, error: unknown) {
  const errorCode = codeOf(error)
  logger?.warn(
    {
      event: CURRENT_SOURCE_MEMBERS_READ_FAILED,
      errorName:
        error instanceof Error ? error.name.slice(0, MAX_NAME_LENGTH) : typeof error,
      ...(errorCode === undefined ? {} : { errorCode }),
    },
    'Current Review sources could not be checked',
  )
}

/** The answered ids, or null when the database answered something it was not asked. */
function membersFrom(
  rows: readonly Readonly<Record<string, unknown>>[],
  requested: ReadonlySet<string>,
): ReadonlySet<ReviewId> | null {
  const members = new Set<ReviewId>()
  for (const row of rows) {
    const id = row.reviewId
    if (typeof id !== 'string') return null
    const normalized = id.toLowerCase()
    if (!requested.has(normalized) || members.has(reviewId(normalized))) return null
    members.add(reviewId(normalized))
  }
  return members
}

export async function readCurrentSourceMembers(
  db: Database,
  logger: Pick<LoggerPort, 'warn'> | undefined,
  input: CurrentSourceMembersRequest,
): Promise<CurrentSourceMembersResult> {
  return await trace('review.readCurrentSourceMembers', async () => {
    const candidates = checkCurrentSourceMembersRequest(input)
    if (candidates === null) return INVALID
    if (candidates.length === 0) {
      return Object.freeze({ status: 'checked' as const, members: new Set<ReviewId>() })
    }
    let rows: readonly Readonly<Record<string, unknown>>[]
    try {
      const result = await db.transaction(async (transaction) => {
        await transaction.execute(
          sql`SELECT set_config('statement_timeout', ${String(CURRENT_SOURCE_MEMBERS_BUDGET_MS)}, true)`,
        )
        return transaction.execute(currentSourceMembersSql(input, candidates))
      })
      rows = result.rows as readonly Readonly<Record<string, unknown>>[]
    } catch (error) {
      logReadFailure(logger, error)
      return READ_FAILED
    }
    const members = membersFrom(
      rows,
      new Set(candidates.map((candidate) => candidate.reviewId)),
    )
    if (members === null) return READ_FAILED
    return Object.freeze({ status: 'checked' as const, members })
  })
}
