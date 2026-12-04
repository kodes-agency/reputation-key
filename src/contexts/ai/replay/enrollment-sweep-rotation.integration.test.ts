// The enrollment sweep must reach every actionable enrollment, not only the
// oldest page of them. A running enrollment stays actionable for hours, so a
// sweep that always listed the oldest 50 never visited a later Organization's
// enrollment once more than 50 were ahead of it (docs/rules.md rule 26).

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { getDb } from '#/shared/db'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import type { AiControlPort } from '../application/ports/ai-control.port'
import type { AiAuthorizationPort } from '../consent/ai-authorization.port.server'
import {
  AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE,
  createAdvanceReviewAnalysisEnrollments,
} from './advance-enrollments.server'
import {
  createOrganizations,
  createProperties,
  enableReviewAnalysis,
  queueEnrollments,
} from './capacity-seed.test-fixtures'
import { createReviewAnalysisEnrollmentAdapter } from './enrollment-store.server'

const BATCH = AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE
const EARLY_ORGANIZATION = 'ai-sweep-rotation-early'
const LATE_ORGANIZATION = 'ai-sweep-rotation-late'
/** Enough early enrollments to fill two batches and spill into a third. */
const EARLY_PROPERTIES = BATCH * 2 + 1
const EARLY_CREATED_AT = '2026-09-01T00:00:00.000Z'
const LATE_CREATED_AT = '2026-09-02T00:00:00.000Z'

describe('enrollment sweep rotation (real PostgreSQL)', () => {
  const db = getDb()
  const enrollments = createReviewAnalysisEnrollmentAdapter(db, randomUUID)
  let lateEnrollmentId = ''
  let total = 0

  const clear = async () => {
    const pattern = 'ai-sweep-rotation-%'
    await db.execute(sql`
      DELETE FROM event_consumer_receipts
      WHERE event_id IN (SELECT id FROM outbox_events WHERE organization_id LIKE ${pattern})
    `)
    await db.execute(sql`DELETE FROM outbox_events WHERE organization_id LIKE ${pattern}`)
    await db.execute(sql`DELETE FROM properties WHERE organization_id LIKE ${pattern}`)
    await deleteTestOrganizations(db, [EARLY_ORGANIZATION, LATE_ORGANIZATION])
  }

  const seed = async (organization: string, count: number) => {
    const ids = await createProperties(db, { organizationId: organization, count })
    const scopes = ids.map((propertyId) => ({ organizationId: organization, propertyId }))
    const lineages = await enableReviewAnalysis(db, scopes)
    await queueEnrollments(db, scopes, lineages)
  }

  beforeAll(async () => {
    await clear()
    await createOrganizations(db, [EARLY_ORGANIZATION, LATE_ORGANIZATION])
    await seed(EARLY_ORGANIZATION, EARLY_PROPERTIES)
    await seed(LATE_ORGANIZATION, 1)
    // Creation order is the sweep's order; make it explicit rather than a race
    // between inserts within the same millisecond.
    await db.execute(sql`
      UPDATE ai_review_analysis_enrollments
      SET created_at = CASE WHEN organization_id = ${LATE_ORGANIZATION}
        THEN ${LATE_CREATED_AT}::timestamptz ELSE ${EARLY_CREATED_AT}::timestamptz END
      WHERE organization_id LIKE 'ai-sweep-rotation-%'
    `)
    const late = await db.execute<{ id: string }>(sql`
      SELECT id FROM ai_review_analysis_enrollments
      WHERE organization_id = ${LATE_ORGANIZATION}
    `)
    lateEnrollmentId = late.rows[0]?.id ?? ''
    total = EARLY_PROPERTIES + 1
  }, 120_000)

  afterAll(clear)

  it('lists the page after a resume point and nothing for an unknown one', async () => {
    const first = await enrollments.listActionable(BATCH)
    const second = await enrollments.listActionable(BATCH, first.at(-1)?.id)
    expect(first).toHaveLength(BATCH)
    expect(second).toHaveLength(BATCH)
    expect(new Set([...first, ...second].map((head) => head.id)).size).toBe(BATCH * 2)
    const rest = await enrollments.listActionable(BATCH, second.at(-1)?.id)
    expect(rest.map((head) => head.id)).toEqual([
      ...rest.map((head) => head.id).filter((id) => id !== lateEnrollmentId),
      lateEnrollmentId,
    ])
    expect(await enrollments.listActionable(BATCH, lateEnrollmentId)).toEqual([])
    expect(
      await enrollments.listActionable(BATCH, '00000000-0000-4000-8000-000000000000'),
    ).toEqual([])
  })

  it('visits a later Organization within ceil(n / batch) sweeps', async () => {
    const visited: string[] = []
    const advance = createAdvanceReviewAnalysisEnrollments({
      // No authorization is the cheapest advance: the enrollment is checked and
      // the supersede is declined, so every enrollment stays actionable.
      authorization: {
        readMerchantAuthorization: async () => null,
      } as AiAuthorizationPort,
      // Dark controls: the reopen pass is skipped.
      control: { readHeads: async () => [] } as unknown as AiControlPort,
      enrollments: {
        ...enrollments,
        markSuperseded: async (input) => {
          visited.push(input.enrollmentId)
          return false
        },
      },
      reopen: {
        reopenAbandoned: vi.fn(async () => ({ reopened: 0, leftUnanalysed: 0 })),
      },
      nowEpochMillis: () => Date.now(),
    })

    const sweeps = Math.ceil(total / BATCH)
    for (let sweep = 0; sweep < sweeps - 1; sweep += 1) await advance.sweep()
    // Two full batches of earlier enrollments come first, so the late one is
    // reached on the last allowed sweep and not before it.
    expect(visited).not.toContain(lateEnrollmentId)
    await advance.sweep()

    expect(visited).toContain(lateEnrollmentId)
    expect(new Set(visited).size).toBe(total)
  })
})
