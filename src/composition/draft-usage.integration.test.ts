import {
  faultyOutput,
  scenario,
  type DraftScenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { replica } from '#/contexts/ai/reply/draft-handoff.test-fixtures'
import { describe, it, expect } from 'vitest'
import { eq } from 'drizzle-orm'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { exhaustedWriter } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import {
  aiDraftMeasurements,
  reviewSourceContents,
  aiOperations,
} from '#/shared/db/schema'
import { readDraftMeasurementExport } from '#/contexts/ai/rights/ai-draft-measurement-export.server'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { readDraftMeasurementReport } from '#/shared/db/ai/draft-measurement-report'

type Replica = Awaited<ReturnType<typeof replica>>
async function settled(t: DraftScenario) {
  const operations = await t.rows()
  const counts = { classify: 0, write: 0, repair: 0 }
  let amount = 0
  for (const row of operations) {
    if (!row.draftStage) throw Error('Missing stage')
    expect(row.executionAttempt).toBe(1)
    expect(row.budgetSettledAt).toBeInstanceOf(Date)
    expect(row.actualMicros).toBeGreaterThan(0)
    counts[row.draftStage]++
    amount += row.actualMicros!
  }
  expect(counts).toEqual({ classify: 3, write: 3, repair: 1 })
  return amount
}
async function inspect(t: DraftScenario, b: Replica) {
  const kept = await b.db
    .select()
    .from(aiDraftMeasurements)
    .where(eq(aiDraftMeasurements.reviewId, t.f.review))
  const rows = t.measure.mock.calls.map(([m]) =>
    kept.find((r) => r.operationId === m.writerOperationId),
  )
  expect(rows).toMatchObject([
    {
      contract: 'v3',
      outcome: 'ready',
      ratingBand: 'unrecorded',
      case: null,
      providerAttempts: 1,
    },
    {
      contract: 'v3',
      outcome: 'refused',
      ratingBand: 'unrecorded',
      case: null,
      providerAttempts: 1,
    },
    {
      contract: 'v3',
      outcome: 'ready',
      ratingBand: 'unrecorded',
      case: null,
      providerAttempts: 2,
    },
  ])
  expect(kept).toHaveLength(3)
  const { generations, links } = await readDraftMeasurementExport(b.db, t.f.org)
  expect(generations).toHaveLength(3)
  expect(links).toEqual([])
  for (const row of generations) {
    expect(row.rating_band).toBe('unrecorded')
    expect(row).not.toHaveProperty('case')
    expect(row).not.toHaveProperty('rating')
    expect(row).not.toHaveProperty('request_key')
    expect(row).not.toHaveProperty('operation_id')
  }
  const report = await readDraftMeasurementReport(b.db, { propertyId: t.f.property })
  const spend = await settled(t)
  expect(report).toMatchObject({
    totals: 3,
    v3Operations: {
      requests: 3,
      classifierOnly: 0,
      knownCharges: 7,
      knownMicros: spend,
      spendMicros: spend,
      unresolved: 0,
      released: 0,
      zeroSpendRefusals: 0,
      byStage: {
        classify: { knownCharges: 3 },
        write: { knownCharges: 3 },
        repair: { knownCharges: 1 },
      },
    },
  })
  expect(JSON.stringify(report)).not.toMatch(
    /unrecorded|rating|request_key|operation_id|[0-9a-f]{8}-[0-9a-f]{4}-/iu,
  )
  return rows
}

describe.sequential('writer usage independent of the review rating', () => {
  it('retains a classifier-only charge when no writer or telemetry exists', async () => {
    const t = await scenario([{ ...moneyDecision, case: 'praise' }])
    try {
      expect(await t.api.ordinary(t.typed, t.actor)).toMatchObject({
        status: 'unavailable',
      })
      expect(t.measure).not.toHaveBeenCalled()
      const [row] = await t.rows()
      if (!row?.actualMicros) throw Error('Missing known charge')
      const report = () => readDraftMeasurementReport(t.db, { propertyId: t.f.property })
      expect(await report()).toMatchObject({
        totals: 0,
        v3Operations: {
          requests: 1,
          classifierOnly: 1,
          knownCharges: 1,
          spendMicros: row.actualMicros,
          byStage: {
            classify: { knownMicros: row.actualMicros },
            write: { knownCharges: 0 },
            repair: { knownCharges: 0 },
          },
        },
      })
      for (const filter of [
        { propertyId: t.f.review },
        { propertyId: t.f.property, since: new Date(t.f.start + 3600_000).toISOString() },
      ]) {
        expect(await readDraftMeasurementReport(t.db, filter)).toMatchObject({
          v3Operations: { requests: 0, spendMicros: null },
        })
      }
      // Unknown usage can still reserve the full allowance against the budget.
      // It must never become either a known charge or zero in the report.
      await t.db
        .update(aiOperations)
        .set({ draftSettlement: 'ambiguous', actualMicros: row.reservedMicros })
        .where(eq(aiOperations.id, row.id))
      expect(await report()).toMatchObject({
        v3Operations: {
          unresolved: 1,
          knownCharges: 0,
          spendMicros: null,
          byStage: { classify: { unresolved: 1, spendMicros: null } },
        },
      })
      await t.db
        .update(aiOperations)
        .set({ draftSettlement: 'released', actualMicros: 0 })
        .where(eq(aiOperations.id, row.id))
      expect(await report()).toMatchObject({
        v3Operations: { released: 1, knownCharges: 0, unresolved: 0, spendMicros: 0 },
      })
    } finally {
      await t.close()
    }
  })
  it.each([1, 2, 3, 4, 5])(
    'records no hint of %i stars, even after a retry, then follows operation erasure',
    async (rating) => {
      const t = await scenario(undefined, { rating })
      try {
        const answer = await t.api.ordinary(t.typed, t.actor)
        expect(answer).toMatchObject({ status: 'writer_preview', scenario: 'money' })
        const first = t.measure.mock.calls[0]![0]
        const b = await replica(t)
        try {
          const id = await recordDraftWriterGeneration(b.db, first)
          expect(id).toBeTruthy()
          expect(
            await recordDraftWriterGeneration(b.db, {
              ...first,
              outcome: 'refused',
              refusalCode: 'late',
            }),
          ).toBe(id)
          expect(
            await b.db
              .select()
              .from(aiDraftMeasurements)
              .where(eq(aiDraftMeasurements.reviewId, t.f.review)),
          ).toMatchObject([
            {
              id,
              contract: 'v3',
              outcome: 'ready',
              ratingBand: 'unrecorded',
              case: null,
            },
          ])
          await b.db
            .delete(aiOperations)
            .where(eq(aiOperations.id, first.writerOperationId))
          expect((await readDraftMeasurementExport(b.db, t.f.org)).generations).toEqual(
            [],
          )
          expect(await recordDraftWriterGeneration(b.db, first)).toBeNull()
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )
  it('keeps three generations for four writer attempts, with seven settled calls and one local fallback', async () => {
    const t = await scenario(
      [
        moneyDecision,
        moneyOutput,
        moneyDecision,
        exhaustedWriter,
        moneyDecision,
        faultyOutput,
        moneyOutput,
      ],
      { rating: 3 },
    )
    try {
      const first = await t.api.ordinary(t.typed, t.actor)
      expect(first.status).toBe('writer_preview')
      const second = await t.read()
      expect(await t.api.ordinary(second, t.actor)).toMatchObject({
        status: 'control',
        state: 'template_available',
      })
      expect(t.sent).toHaveLength(4)
      expect(
        await t.api.ordinary(
          { ...second, kind: 'choose_template', position: 0 },
          t.actor,
        ),
      ).toMatchObject({ status: 'local_preview', reason: 'explicit_template' })
      expect(t.sent).toHaveLength(4)
      const third = await t.read()
      expect((await t.api.ordinary(third, t.actor)).status).toBe('writer_preview')
      expect(t.sent).toHaveLength(7)
      expect(t.measure).toHaveBeenCalledTimes(3)
      expect(t.outcome.mock.calls.map(([r]) => r.endState)).toEqual([
        'delivered_writer',
        'delivered_local',
        'delivered_writer',
      ])
      const total = await settled(t)
      const b = await replica(t)
      try {
        for (const [m] of t.measure.mock.calls) {
          const id = await recordDraftWriterGeneration(b.db, m)
          expect(id).toBeTruthy()
          expect(await recordDraftWriterGeneration(b.db, m)).toBe(id)
        }
        const before = await inspect(t, b)
        await b.db
          .update(reviewSourceContents)
          .set({ contentExpiresAt: new Date(t.f.start - 1) })
          .where(eq(reviewSourceContents.reviewId, t.f.review))
        expect(await inspect(t, b)).toEqual(before)
        expect(await settled(t)).toBe(total)
      } finally {
        await b.close()
      }
    } finally {
      await t.close()
    }
  })
})
