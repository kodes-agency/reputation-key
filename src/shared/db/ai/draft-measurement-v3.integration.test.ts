// v3 draft measurement over PostgreSQL inside one held transaction per test:
// the generation recorder, request-key events and assignment intervals.
// Nothing is committed; the v3 contract check is installed in-transaction.

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import {
  measurementDatabase,
  SETTLED,
  type DraftRequest,
} from '#/contexts/ai/execution/draft-measurement-v3.test-fixtures'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import type { Tx } from '#/shared/outbox/commit'
import {
  recordDraftGeneration,
  recordDraftWriterGeneration,
} from './draft-generation-measurement'
import { recordDraftMeasurementEvent } from './draft-measurement-events'
import {
  adoptDraftWriterMeasurement,
  endDraftMeasurementAssignment,
  publishDraftMeasurementAssignment,
  readDraftMeasurementAssignment,
  restoreDraftMeasurementAssignment,
  submitDraftMeasurementAssignment,
  type ReplyChange,
} from './draft-measurement-assignment'
import { carryDraftMeasurement } from './draft-measurement-lineage'
import { readDraftMeasurementReport } from './draft-measurement-report'

let held: HeldTransaction
let env: Awaited<ReturnType<typeof measurementDatabase>>
const tx = () => held.db as unknown as Tx

beforeEach(async () => {
  held = await holdTransaction()
  env = await measurementDatabase(held.db, 'v3')
})
afterEach(async () => {
  await held?.rollBack()
})

type Row = Readonly<{
  id: string
  contract: string
  rating_band: string
  case: string | null
  request_key: string
  base_reply_revision: string
  provider_attempts: number
  outcome: string
  intent: string
  trigger: string
  draft_pressed: boolean
  try_again_pressed: boolean
  undone_at: Date | null
  shown_at: Date | null
  adopted_at: Date | null
  adopted_reply_id: string | null
  submitted_at: Date | null
  submitted_revision: string | null
  edit_distance: number | null
  edited_before_submit: boolean | null
  published_at: Date | null
}>

async function rows(): Promise<Row[]> {
  const result = await held.client.query<Row>(
    'SELECT * FROM ai_draft_measurements WHERE organization_id = $1 ORDER BY created_at, id',
    [env.org],
  )
  return result.rows
}
async function row(id: string): Promise<Row> {
  const result = await held.client.query<Row>(
    'SELECT * FROM ai_draft_measurements WHERE id = $1',
    [id],
  )
  return result.rows[0]!
}
async function links(replyId: string) {
  const result = await held.client.query<{
    reply_revision: string
    generation_id: string | null
    ends_before_revision: string | null
  }>(
    `SELECT reply_revision, generation_id, ends_before_revision
       FROM ai_draft_measurement_links WHERE reply_id = $1 ORDER BY reply_revision`,
    [replyId],
  )
  return result.rows.map((l) => ({
    revision: Number(l.reply_revision),
    generationId: l.generation_id,
    endsBefore: l.ends_before_revision === null ? null : Number(l.ends_before_revision),
  }))
}

async function record(
  request: DraftRequest,
  change: Partial<Parameters<typeof recordDraftWriterGeneration>[1]> = {},
): Promise<string | null> {
  const id = await recordDraftWriterGeneration(held.db, {
    ...env.scope,
    writerOperationId: request.writer.id,
    action: { intent: 'explicit', trigger: 'draft' },
    outcome: 'ready',
    refusalCode: null,
    latencyMs: 900,
    ...change,
  })
  await env.clearTimeouts()
  return id
}

const adoption = (request: DraftRequest, operationId = request.writer.id) => ({
  ...env.scope,
  operationId,
  requestKey: request.requestKey,
})
const change = (id: string, before: number, after: number): ReplyChange => ({
  before: { id, stateRevision: before },
  after: { id, stateRevision: after },
})
const at = (id: string, stateRevision: number) =>
  readDraftMeasurementAssignment(tx(), { id, stateRevision })

describe('recordDraftWriterGeneration', () => {
  it('records one generation from the writer operation, never the rating', async () => {
    const request = await env.draftRequest()

    const id = await record(request)

    expect(id).toEqual(expect.any(String))
    expect(await rows()).toMatchObject([
      {
        id,
        contract: 'v3',
        rating_band: 'unrecorded',
        case: null,
        request_key: request.requestKey,
        base_reply_revision: '6',
        provider_attempts: 1,
        outcome: 'ready',
        intent: 'explicit',
        trigger: 'draft',
        draft_pressed: true,
        try_again_pressed: false,
        undone_at: null,
      },
    ])
  })

  it('counts a repair as the writer’s second attempt of one generation', async () => {
    const request = await env.draftRequest({ repair: true })

    const id = await record(request)

    expect(await rows()).toMatchObject([{ id, provider_attempts: 2, outcome: 'ready' }])
  })

  it('refuses a repair that names the writer but belongs to another request', async () => {
    const request = await env.draftRequest({ repair: true })
    await held.db.execute(
      sql`UPDATE ai_operations SET draft_request_key = gen_random_uuid() WHERE id=${request.repair!.id}::uuid`,
    )
    expect(await record(request)).toBeNull()
    expect(await rows()).toHaveLength(0)
  })

  it('does not count the release of an unsent writer permit as a generation', async () => {
    const request = await env.draftRequest()
    await held.db.execute(
      sql`UPDATE ai_operations SET state='failed', failure_code='admission_error', draft_settlement='released',${SETTLED} WHERE id=${request.writer.id}::uuid`,
    )
    expect(await record(request, { outcome: 'refused' })).toBeNull()
    expect(await rows()).toHaveLength(0)
  })

  it('replays to the same generation and keeps ready over a late failure', async () => {
    const request = await env.draftRequest()
    const id = await record(request)

    expect(await record(request)).toBe(id)
    expect(
      await record(request, { outcome: 'refused', refusalCode: 'output_invalid' }),
    ).toBe(id)
    expect(await rows()).toMatchObject([
      { id, outcome: 'ready', rating_band: 'unrecorded' },
    ])
  })

  it('keeps a failed writer as a refused generation', async () => {
    const request = await env.draftRequest()

    const id = await record(request, {
      outcome: 'refused',
      refusalCode: 'output_invalid',
    })

    expect(await rows()).toMatchObject([
      { id, outcome: 'refused', rating_band: 'unrecorded' },
    ])
  })

  it.each([
    ['the classifier', (r: DraftRequest) => ({ writerOperationId: r.classifier.id })],
    ['the repair', (r: DraftRequest) => ({ writerOperationId: r.repair!.id })],
    ['another review', (_r: DraftRequest) => ({ reviewId: randomUUID() })],
    ['another actor', (_r: DraftRequest) => ({ actorUserId: 'someone-else' })],
    ['another property', (_r: DraftRequest) => ({ propertyId: randomUUID() })],
  ])('records nothing for %s', async (_name, mismatch) => {
    const request = await env.draftRequest({ repair: true })

    expect(await record(request, mismatch(request))).toBeNull()
    expect(await rows()).toEqual([])
  })

  it('never lets the legacy recorder relabel a v3 attempt', async () => {
    const request = await env.draftRequest()

    const id = await recordDraftGeneration(held.db, {
      ...env.scope,
      requestKey: request.writer.idempotencyKey,
      intent: 'explicit',
      trigger: 'draft',
      contract: 'v2',
      outcome: 'ready',
      refusalCode: null,
      case: null,
      latencyMs: 1,
    })
    await env.clearTimeouts()

    expect(id).toBeNull()
    expect(await rows()).toEqual([])
  })
})

describe('v3 request-key events', () => {
  it.each([
    [
      'expired writer',
      sql`expires_at=created_at + interval '1 millisecond', draft_deadline_epoch_millis=extract(epoch from created_at)*1000`,
    ],
    ['another request', sql`draft_request_key=gen_random_uuid()`],
    ['different base', sql`base_reply_state_revision=base_reply_state_revision+1`],
    ['ambiguous receipt', sql`draft_settlement='ambiguous'`],
  ] as const)('rejects events and adoption links with %s', async (_label, mismatch) => {
    const request = await env.draftRequest()
    const id = (await record(request))!
    const replyId = await env.seedReply()
    await held.db.execute(
      sql`UPDATE ai_operations SET ${mismatch} WHERE id=${request.writer.id}::uuid`,
    )
    for (const event of ['shown', 'undo'] as const) {
      await recordDraftMeasurementEvent(held.db, env.scope, {
        version: 'v3',
        requestKey: request.requestKey,
        event,
      })
    }
    expect(await row(id)).toMatchObject({ shown_at: null, undone_at: null })
    expect(
      await adoptDraftWriterMeasurement(tx(), change(replyId, 6, 7), adoption(request)),
    ).toBeNull()
    expect(await at(replyId, 7)).toBeNull()
  })
  it('does not count an ambiguous repair as ready', async () => {
    const request = await env.draftRequest({ repair: true })
    await held.db.execute(
      sql`UPDATE ai_operations SET draft_settlement='ambiguous' WHERE id=${request.repair!.id}::uuid`,
    )
    expect(await record(request)).toBeNull()
    expect(await rows()).toEqual([])
  })

  it('stamps Undo once, at the database’s first receipt', async () => {
    const request = await env.draftRequest()
    const id = (await record(request))!
    const undo = { version: 'v3', requestKey: request.requestKey, event: 'undo' } as const

    await recordDraftMeasurementEvent(held.db, env.scope, undo)
    const first = (await row(id)).undone_at
    await recordDraftMeasurementEvent(held.db, env.scope, undo)

    expect(first).toBeInstanceOf(Date)
    expect((await row(id)).undone_at).toEqual(first)
  })

  it('ignores a foreign actor, another review, a refused generation and the legacy ID', async () => {
    const ready = await env.draftRequest()
    const readyId = (await record(ready))!
    const refused = await env.draftRequest()
    const refusedId = (await record(refused, { outcome: 'refused', refusalCode: 'x' }))!

    await recordDraftMeasurementEvent(
      held.db,
      { ...env.scope, actorUserId: 'someone-else' },
      { version: 'v3', requestKey: ready.requestKey, event: 'shown' },
    )
    await recordDraftMeasurementEvent(
      held.db,
      { ...env.scope, reviewId: randomUUID() },
      { version: 'v3', requestKey: ready.requestKey, event: 'shown' },
    )
    await recordDraftMeasurementEvent(held.db, env.scope, {
      version: 'v3',
      requestKey: refused.requestKey,
      event: 'undo',
    })
    await recordDraftMeasurementEvent(held.db, env.scope, {
      generationId: readyId,
      baseReplyRevision: 6,
      event: 'shown',
    })

    expect(await row(readyId)).toMatchObject({ shown_at: null, undone_at: null })
    expect(await row(refusedId)).toMatchObject({ undone_at: null })
  })

  it('reports Undo only for ready v3 generations', async () => {
    const request = await env.draftRequest()
    await record(request)
    await recordDraftMeasurementEvent(held.db, env.scope, {
      version: 'v3',
      requestKey: request.requestKey,
      event: 'undo',
    })

    const report = (await readDraftMeasurementReport(held.db, {
      propertyId: env.scope.propertyId,
    })) as { undo: Record<string, unknown> }

    expect(report.undo).toMatchObject({ readyV3: 1, undone: 1, unobserved: 0 })
    expect(JSON.stringify(report)).not.toContain('unrecorded')
  })
})

describe('assignment intervals', () => {
  async function adopted() {
    const request = await env.draftRequest()
    const id = (await record(request))!
    const replyId = await env.seedReply()
    const assigned = await adoptDraftWriterMeasurement(
      tx(),
      change(replyId, 6, 7),
      adoption(request),
    )
    return { request, id, replyId, assigned }
  }

  it('assigns an adopted generation from the new revision on', async () => {
    const { id, replyId, assigned } = await adopted()

    expect(assigned).toBe(id)
    expect(await at(replyId, 6)).toBeNull()
    expect(await at(replyId, 7)).toBe(id)
    expect(await at(replyId, 9)).toBe(id)
    expect(await row(id)).toMatchObject({ adopted_reply_id: replyId })
    expect(await links(replyId)).toEqual([
      { revision: 7, generationId: id, endsBefore: null },
    ])
  })

  it('resolves a repaired answer through its original writer', async () => {
    const request = await env.draftRequest({ repair: true })
    const id = (await record(request))!
    const replyId = await env.seedReply()

    expect(
      await adoptDraftWriterMeasurement(
        tx(),
        change(replyId, 6, 7),
        adoption(request, request.repair!.id),
      ),
    ).toBe(id)
  })

  it('never adopts through a classifier, a refused writer or the wrong request', async () => {
    const request = await env.draftRequest()
    await record(request)
    const refused = await env.draftRequest()
    await record(refused, { outcome: 'refused', refusalCode: 'output_invalid' })
    const replyId = await env.seedReply()

    expect(
      await adoptDraftWriterMeasurement(
        tx(),
        change(replyId, 1, 2),
        adoption(request, request.classifier.id),
      ),
    ).toBeNull()
    expect(
      await adoptDraftWriterMeasurement(tx(), change(replyId, 2, 3), adoption(refused)),
    ).toBeNull()
    expect(
      await adoptDraftWriterMeasurement(tx(), change(replyId, 3, 4), {
        ...adoption(request),
        requestKey: refused.requestKey,
      }),
    ).toBeNull()
    expect(await links(replyId)).toEqual([])
  })

  it('writes nothing on a no-op or exact retry and rereads the assignment', async () => {
    const { id, replyId } = await adopted()
    const again = await env.draftRequest()
    await record(again)

    expect(
      await adoptDraftWriterMeasurement(tx(), change(replyId, 7, 7), adoption(again)),
    ).toBe(id)
    expect(await links(replyId)).toHaveLength(1)
  })

  it('ends the assignment once on a local choice and never reopens it', async () => {
    const { id, replyId } = await adopted()

    await endDraftMeasurementAssignment(tx(), change(replyId, 9, 10))
    await endDraftMeasurementAssignment(tx(), change(replyId, 10, 11))

    expect(await at(replyId, 9)).toBe(id)
    expect(await at(replyId, 10)).toBeNull()
    expect(await at(replyId, 12)).toBeNull()
    expect(await links(replyId)).toEqual([
      { revision: 7, generationId: id, endsBefore: 10 },
    ])
  })

  it('ends the earlier assignment when another provider draft has no generation', async () => {
    const { id, replyId } = await adopted()
    const refused = await env.draftRequest()
    await record(refused, { outcome: 'refused', refusalCode: 'output_invalid' })

    expect(
      await adoptDraftWriterMeasurement(tx(), change(replyId, 8, 9), adoption(refused)),
    ).toBeNull()

    expect(await at(replyId, 8)).toBe(id)
    expect(await at(replyId, 9)).toBeNull()
  })

  it('replaces with a newer generation, and its erasure leaves the earlier end in force', async () => {
    const { id, replyId } = await adopted()
    const next = await env.draftRequest()
    const nextId = (await record(next))!

    await adoptDraftWriterMeasurement(tx(), change(replyId, 8, 9), adoption(next))
    expect(await at(replyId, 9)).toBe(nextId)

    await held.client.query('DELETE FROM ai_draft_measurements WHERE id = $1', [nextId])
    expect(await at(replyId, 9)).toBeNull()
    expect(await at(replyId, 8)).toBe(id)
  })

  it('restores the predecessor’s assignment only on a verified restoration', async () => {
    const { id, replyId } = await adopted()
    await endDraftMeasurementAssignment(tx(), change(replyId, 9, 10))

    expect(
      await restoreDraftMeasurementAssignment(tx(), change(replyId, 10, 11), 9),
    ).toBe(id)
    expect(await at(replyId, 11)).toBe(id)
    expect(await links(replyId)).toEqual([
      { revision: 7, generationId: id, endsBefore: 10 },
      { revision: 11, generationId: id, endsBefore: null },
    ])
  })

  it('a restoration to an unmeasured predecessor ends the assignment', async () => {
    const { id, replyId } = await adopted()

    expect(
      await restoreDraftMeasurementAssignment(tx(), change(replyId, 8, 9), 6),
    ).toBeNull()
    expect(await at(replyId, 8)).toBe(id)
    expect(await at(replyId, 9)).toBeNull()
  })

  it('refuses an invalid predecessor and changes nothing', async () => {
    const { id, replyId } = await adopted()

    expect(await restoreDraftMeasurementAssignment(tx(), change(replyId, 8, 9), 9)).toBe(
      id,
    )
    expect(await restoreDraftMeasurementAssignment(tx(), change(replyId, 9, 9), 6)).toBe(
      id,
    )
    expect(await links(replyId)).toHaveLength(1)
  })

  it('never restores a generation adopted into another Reply', async () => {
    const { id: foreign, replyId: original } = await adopted()
    await submitDraftMeasurementAssignment(tx(), change(original, 7, 8))
    const replyId = await env.seedReply('google_sync')
    // A forged link to another Reply's generation is not an adoption here.
    await held.client.query(
      'INSERT INTO ai_draft_measurement_links (reply_id, reply_revision, generation_id) VALUES ($1, 2, $2)',
      [replyId, foreign],
    )

    await publishDraftMeasurementAssignment(tx(), { id: replyId, stateRevision: 9 })
    expect((await row(foreign)).published_at).toBeNull()
    expect(
      await restoreDraftMeasurementAssignment(tx(), change(replyId, 9, 10), 8),
    ).toBeNull()
  })

  it('rejects a link that predates the first adoption into this Reply', async () => {
    const { id, replyId } = await adopted()
    await held.client.query(
      'INSERT INTO ai_draft_measurement_links (reply_id, reply_revision, generation_id) VALUES ($1, 2, $2)',
      [replyId, id],
    )
    expect(await at(replyId, 6)).toBeNull()
    expect(await at(replyId, 7)).toBe(id)
  })

  it('a legacy browser identity can neither detach nor switch a v3 assignment', async () => {
    const { id, replyId } = await adopted()

    await carryDraftMeasurement(
      tx(),
      { id: replyId, stateRevision: 8 },
      { id: replyId, stateRevision: 9 },
      null,
    )
    await carryDraftMeasurement(
      tx(),
      { id: replyId, stateRevision: 9 },
      { id: replyId, stateRevision: 10 },
      id,
    )

    expect(await at(replyId, 10)).toBe(id)
  })

  it('records the first submission, the distance only for the exact pair, then publication once', async () => {
    const { id, replyId } = await adopted()

    await publishDraftMeasurementAssignment(tx(), { id: replyId, stateRevision: 7 })
    expect((await row(id)).published_at).toBeNull()

    await submitDraftMeasurementAssignment(tx(), change(replyId, 6, 7), {
      generationId: id,
      replyId,
      replyRevision: 5,
      distance: 0.5,
    })
    expect(await row(id)).toMatchObject({
      submitted_revision: '7',
      edit_distance: null,
      edited_before_submit: null,
    })

    await submitDraftMeasurementAssignment(tx(), change(replyId, 7, 8), {
      generationId: id,
      replyId,
      replyRevision: 7,
      distance: 0.01,
    })
    expect(await row(id)).toMatchObject({ submitted_revision: '7', edit_distance: null })

    await publishDraftMeasurementAssignment(tx(), { id: replyId, stateRevision: 7 })
    const published = (await row(id)).published_at
    await publishDraftMeasurementAssignment(tx(), { id: replyId, stateRevision: 7 })
    expect(published).toBeInstanceOf(Date)
    expect((await row(id)).published_at).toEqual(published)
  })

  it('accepts a finite distance for the live generation and the submitted predecessor', async () => {
    const { id, replyId } = await adopted()

    await submitDraftMeasurementAssignment(tx(), change(replyId, 7, 8), {
      generationId: id,
      replyId,
      replyRevision: 7,
      distance: 0.01,
    })

    expect(await row(id)).toMatchObject({
      edit_distance: 0.01,
      edited_before_submit: true,
    })
  })

  it('a submission after the assignment ended records nothing', async () => {
    const { id, replyId } = await adopted()
    await endDraftMeasurementAssignment(tx(), change(replyId, 7, 8))

    await submitDraftMeasurementAssignment(tx(), change(replyId, 8, 9))

    expect((await row(id)).submitted_at).toBeNull()
  })

  it('reads a legacy NULL change as no assignment and never searches farther back', async () => {
    const { id, replyId } = await adopted()
    await held.db.execute(
      sql`INSERT INTO ai_draft_measurement_links (reply_id, reply_revision, generation_id)
          VALUES (${replyId}::uuid, 8, NULL)`,
    )

    expect(await at(replyId, 7)).toBe(id)
    expect(await at(replyId, 8)).toBeNull()
  })
})
