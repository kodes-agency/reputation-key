// Independent database evidence for the fixed Phase D histories of the reply
// workflow model (reply-workflow-publication.test-fixtures.ts). Plain SQL on
// the held connection: no production mapper, repository or projection decides
// what a history sees. Authorship, the submitted guest input and each
// authorised guest input are read as separate columns, never inferred from one
// another.

import type { Client } from 'pg'
import { expect } from 'vitest'
import { isReviewError } from '../domain/review-errors'

export type ReplyRowEvidence = Readonly<{
  id: string
  status: string
  text: string
  stateRevision: number
  replyLanguageTag: string | null
  originKind: string | null
  authorship: string | null
  aiGenerated: boolean
  rejectedBy: string | null
  rejectionReason: string | null
  submittedInputVersion: string | null
  publicationState: string | null
  publicationCycle: number
  publicationAttempts: number
  detailStates: readonly string[]
}>

export type AuthorizationEvidence = Readonly<{
  publicationCycle: number
  reviewedInputVersion: string | null
  replyStateRevision: number
  expectedReplyDigest: string
}>

export type AttemptEvidence = Readonly<{
  publicationCycle: number
  attemptNumber: number
  outcome: string | null
}>

export type WorkflowEvidence = Readonly<{
  reply: ReplyRowEvidence | null
  liveInputVersion: string
  authorizations: readonly AuthorizationEvidence[]
  attempts: readonly AttemptEvidence[]
  /** review.reply.* facts in the outbox, by event type. */
  facts: Readonly<Record<string, number>>
}>

export type EvidenceScope = Readonly<{
  client: Client
  organizationId: string
  reviewId: string
}>

const REPLY_SQL = `
  SELECT id, status, text, state_revision::int AS "stateRevision",
         reply_language_tag AS "replyLanguageTag", origin_kind AS "originKind",
         authorship::text AS authorship, ai_generated AS "aiGenerated",
         rejected_by AS "rejectedBy", rejection_reason AS "rejectionReason",
         submitted_input_version::text AS "submittedInputVersion",
         publication_state AS "publicationState",
         publication_cycle::int AS "publicationCycle",
         publication_attempts::int AS "publicationAttempts",
         COALESCE(
           (SELECT array_agg(block->>'state' ORDER BY ordinality)
              FROM jsonb_array_elements(detail_blocks) WITH ORDINALITY AS t(block, ordinality)),
           '{}'::text[]
         ) AS "detailStates"
    FROM replies
   WHERE review_id = $1 AND organization_id = $2 AND source = 'internal'`

const INPUT_SQL = `
  SELECT reply_input_version::text AS version
    FROM review_source_contents WHERE review_id = $1`

const AUTHORIZATION_SQL = `
  SELECT publication_cycle::int AS "publicationCycle",
         reviewed_input_version::text AS "reviewedInputVersion",
         reply_state_revision::int AS "replyStateRevision",
         expected_reply_digest AS "expectedReplyDigest"
    FROM reply_publication_authorizations
   WHERE review_id = $1 AND organization_id = $2
   ORDER BY publication_cycle`

const ATTEMPT_SQL = `
  SELECT publication_cycle::int AS "publicationCycle",
         attempt_number::int AS "attemptNumber", outcome
    FROM reply_publication_attempts
   WHERE review_id = $1 AND organization_id = $2
   ORDER BY publication_cycle, attempt_number`

const FACT_SQL = `
  SELECT event_type AS type, count(*)::int AS n
    FROM outbox_events
   WHERE organization_id = $1 AND event_type LIKE 'review.reply.%'
   GROUP BY event_type`

export async function readEvidence(scope: EvidenceScope): Promise<WorkflowEvidence> {
  const { client, organizationId, reviewId } = scope
  const byReview = [reviewId, organizationId]
  const replies = await client.query<ReplyRowEvidence>(REPLY_SQL, byReview)
  if (replies.rows.length > 1) throw Error('More than one manager reply for the review')
  const input = await client.query<{ version: string }>(INPUT_SQL, [reviewId])
  const liveInputVersion = input.rows[0]?.version
  if (!liveInputVersion) throw Error('The review has no reply input version')
  const authorizations = await client.query<AuthorizationEvidence>(
    AUTHORIZATION_SQL,
    byReview,
  )
  const attempts = await client.query<AttemptEvidence>(ATTEMPT_SQL, byReview)
  const facts = await client.query<{ type: string; n: number }>(FACT_SQL, [
    organizationId,
  ])
  return {
    reply: replies.rows[0] ?? null,
    liveInputVersion,
    authorizations: authorizations.rows,
    attempts: attempts.rows,
    facts: Object.fromEntries(facts.rows.map((row) => [row.type, row.n])),
  }
}

/** The fact counts a step added, by event type, zero counts left out. */
export function factsAdded(
  before: WorkflowEvidence,
  after: WorkflowEvidence,
): Record<string, number> {
  const added: Record<string, number> = {}
  for (const [type, n] of Object.entries(after.facts)) {
    const delta = n - (before.facts[type] ?? 0)
    if (delta !== 0) added[type] = delta
  }
  return added
}

/** How a refused command answered: a store guard's null, or a tagged
 * ReviewError code. Anything else (acceptance, a database error) fails. */
export type Refusal = 'missed_guard' | string

/**
 * Runs a command the history expects to be refused and requires that it
 * changed nothing at all: not the reply, not an authorisation, attempt or
 * fact, and not the guest input.
 */
export async function expectRefused(
  scope: EvidenceScope,
  label: string,
  attempt: () => Promise<unknown>,
): Promise<Refusal> {
  const before = await readEvidence(scope)
  let refusal: Refusal
  try {
    const result = await attempt()
    expect(result, `${label}: expected a refusal`).toBeNull()
    refusal = 'missed_guard'
  } catch (error) {
    expect(isReviewError(error), `${label}: ${String(error)}`).toBe(true)
    refusal = (error as { code: string }).code
  }
  expect(await readEvidence(scope), `${label}: a refusal changed state`).toEqual(before)
  return refusal
}
