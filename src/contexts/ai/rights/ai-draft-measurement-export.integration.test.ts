// Reply Drafting measurement in the AI Organization export, against real
// PostgreSQL. Organization A holds Properties P and Q with Reply Drafting
// consent and H with Review Analysis only; Organization B holds R. v1 and v2
// rows go through the rights command; v3 rows exist only inside a rollback
// transaction with the pending contract check installed.

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getEnv } from '#/shared/config/env'
import type { Database } from '#/shared/db'
import { merchantAiConsentEvidence, merchantAiEnablement } from '#/shared/db/schema'
import { executeWithLastOwnerGuardDisabled } from '#/shared/db/disable-guard-triggers'
import { seedEnabledReviewAnalysis } from '#/shared/db/testing/enabled-review-analysis-fixture'
import {
  recordingJournalStore,
  RIGHTS_FIXTURE_AT,
  rightsPlan,
  seedRightsOrganization,
} from '#/shared/db/testing/rights-isolation-fixture'
import { createRightsJournal } from '#/shared/ops/rights/rights-journal'
import { runRightsExecutors } from '#/shared/ops/rights/rights-executor'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import { readAiOrganizationExportWithin } from './ai-organization-export.server'
import { createAiRightsExecutor } from './ai-rights.adapter.server'

const NOW = new Date('2026-09-01T00:00:00.000Z')
const FUTURE = new Date('2027-08-01T00:00:00.000Z')
const UNDONE_AT = '2026-08-02T10:00:00.000000Z'
const MEASUREMENTS = '/export/ai/draft-measurements.json'
const LINKS = '/export/ai/draft-measurement-links.json'
const hex64 = () => randomUUID().replaceAll('-', '').repeat(2)

type Row = Record<string, unknown>
type Query = (text: string, params?: unknown[]) => Promise<{ rows: Row[] }>
type Heads = Readonly<
  Record<'global' | 'provider' | 'capability', readonly [string, number]>
>

type GenerationSeed = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  lineageId: string
  contract: 'v1' | 'v2' | 'v3'
  adoptedReplyId?: string
  epoch?: string
  undoneAt?: string
}>

describe.sequential('AI draft measurement export through the rights command', () => {
  let lease: TestLease
  let db: Database
  let query: Query
  let userId: string
  let heads: Heads
  const organizations: string[] = []

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL, 3)
    db = drizzle(lease.pool) as Database
    query = (text, params) => lease.pool.query(text, params)
    userId = `ai-measure-export-${randomUUID()}`
    await query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, 'Measurement Manager', $2, true, $3, $3)`,
      [userId, `${userId}@example.test`, RIGHTS_FIXTURE_AT],
    )
    const result = await query(
      `SELECT scope_key, control_id, generation FROM ai_execution_control_heads
       WHERE scope_key IN ('global', 'provider:private-beta-global-v2',
                           'capability:reply_drafting')`,
    )
    const head = (scope: string) => {
      const row = result.rows.find((candidate) => candidate.scope_key === scope)!
      return [String(row.control_id), Number(row.generation)] as const
    }
    heads = {
      global: head('global'),
      provider: head('provider:private-beta-global-v2'),
      capability: head('capability:reply_drafting'),
    }
  })

  afterEach(async () => {
    for (const organizationId of organizations) {
      await query('DELETE FROM replies WHERE organization_id = $1', [organizationId])
      await query('DELETE FROM ai_operations WHERE organization_id = $1', [
        organizationId,
      ])
      await query('DELETE FROM properties WHERE organization_id = $1', [organizationId])
      await query('DELETE FROM outbox_events WHERE organization_id = $1', [
        organizationId,
      ])
    }
    await executeWithLastOwnerGuardDisabled(
      db,
      organizations.map((id) => sql`DELETE FROM member WHERE "organizationId" = ${id}`),
    )
    await deleteTestOrganizations(lease.pool, organizations)
    organizations.length = 0
  })

  afterAll(async () => {
    await query('DELETE FROM "user" WHERE id = $1', [userId])
    await lease.release()
  })

  /** Properties with consent; `replyDrafting[i]` adds Reply Drafting to the i-th. */
  async function seedOrganization(replyDrafting: ReadonlyArray<boolean>) {
    const seeded = await seedRightsOrganization(
      query,
      replyDrafting.length,
      async () => {},
    )
    organizations.push(seeded.organizationId)
    const lineages: string[] = []
    for (const [index, propertyId] of seeded.propertyIds.entries()) {
      const lineageId = randomUUID()
      lineages.push(lineageId)
      await query(
        `INSERT INTO review_ai_analysis_heads (organization_id, property_id, source_epoch, head_sequence)
         VALUES ($1, $2, 0, 0)`,
        [seeded.organizationId, propertyId],
      )
      await seedEnabledReviewAnalysis(db, {
        organizationId: seeded.organizationId,
        propertyId,
        authorizationLineageId: lineageId,
        analysisStartSequence: 0,
        replyDrafting: replyDrafting[index],
        occurredAt: RIGHTS_FIXTURE_AT,
      })
    }
    return {
      organizationId: seeded.organizationId,
      propertyIds: seeded.propertyIds,
      lineages,
    }
  }

  async function seedReview(run: Query, organizationId: string, propertyId: string) {
    const reviewId = randomUUID()
    await run(
      `INSERT INTO reviews (id, organization_id, property_id, platform, first_fetched_at,
         source_epoch, source_revision, analysis_sequence)
       VALUES ($1, $2, $3, 'google', $4, 0, 1, 0)`,
      [reviewId, organizationId, propertyId, RIGHTS_FIXTURE_AT],
    )
    return reviewId
  }

  async function seedReply(run: Query, organizationId: string, reviewId: string) {
    const replyId = randomUUID()
    await run(
      `INSERT INTO replies (
         id, review_id, organization_id, text, status, source, created_by, submitted_by,
         approved_by, authorship, publication_state, publication_cycle, created_at, updated_at
       ) VALUES ($1, $2, $3, 'NEVER_EXPORT_REPLY', 'published', 'internal', $4, $4, $4,
                 'human', 'published', 1, $5, $5)`,
      [replyId, reviewId, organizationId, userId, RIGHTS_FIXTURE_AT],
    )
    return replyId
  }

  /** A reply operation and the generation it measured; returns both ids. */
  async function seedGeneration(run: Query, seed: GenerationSeed) {
    const operationId = randomUUID()
    await run(
      `INSERT INTO ai_operations (
         id, idempotency_scope, idempotency_key, request_fingerprint, source_digest,
         source_byte_count, command, capability, organization_id, property_id,
         actor_user_id, review_id, source_epoch, source_revision, tone,
         base_reply_state_revision, authorization_lineage_id, routing_policy_version,
         provider_deployment_profile_version, operation_profile_version,
         capability_runtime_profile_version, global_control_id, global_control_generation,
         provider_control_id, provider_control_generation, capability_control_id,
         capability_control_generation, capability_fences, state, execution_attempt,
         created_at, updated_at, expires_at
       ) VALUES (
         $1::uuid, 'ai-measure-export', $1::uuid::text, $2, $3, 20, 'reply', 'reply_drafting', $4, $5, $6,
         $7, 0, 1, 'professional', 0, $8, 1, 'private-beta-global-v2',
         'reply-suggestion-v1', 'reply-drafting-runtime-v1', $9, $10, $11, $12, $13, $14,
         jsonb_build_object('capability', 'reply_drafting', 'replyDraftingEpoch', $15::text),
         'succeeded', 1, $16, $16, $17
       )`,
      [
        operationId,
        hex64(),
        hex64(),
        seed.organizationId,
        seed.propertyId,
        userId,
        seed.reviewId,
        seed.lineageId,
        ...heads.global,
        ...heads.provider,
        ...heads.capability,
        seed.epoch ?? '1',
        RIGHTS_FIXTURE_AT,
        FUTURE,
      ],
    )
    const generationId = randomUUID()
    const v3 = seed.contract === 'v3'
    await run(
      `INSERT INTO ai_draft_measurements (
         id, operation_id, organization_id, property_id, review_id, actor_user_id,
         request_key, contract, intent, trigger, tone, language, rating_band, "case",
         provider_attempts, outcome, latency_ms, base_reply_revision, created_at,
         draft_pressed, adopted_at, adopted_reply_id, adopted_revision
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'explicit', 'draft', 'professional',
                 'en-Latn-US', $9, $10, 1, 'ready', 150, 0, $11, true, $12, $13, $14)`,
      [
        generationId,
        operationId,
        seed.organizationId,
        seed.propertyId,
        seed.reviewId,
        `NEVER_EXPORT_ACTOR-${userId}`,
        `NEVER_EXPORT_KEY-${generationId}`,
        seed.contract,
        v3 ? 'unrecorded' : 'middle',
        v3 ? null : 'NEVER_EXPORT_CASE',
        RIGHTS_FIXTURE_AT,
        seed.adoptedReplyId ? RIGHTS_FIXTURE_AT : null,
        seed.adoptedReplyId ?? null,
        seed.adoptedReplyId ? 1 : null,
      ],
    )
    if (seed.undoneAt) {
      await run(`UPDATE ai_draft_measurements SET undone_at = $2 WHERE id = $1`, [
        generationId,
        seed.undoneAt,
      ])
    }
    return { operationId, generationId }
  }

  async function link(
    run: Query,
    replyId: string,
    revision: number,
    generationId: string | null,
    endsBefore: number | null = null,
  ) {
    await run(
      `INSERT INTO ai_draft_measurement_links
         (reply_id, reply_revision, generation_id, ends_before_revision)
       VALUES ($1, $2, $3, $4)`,
      [replyId, revision, generationId, endsBefore],
    )
  }

  /** Keeps Review Analysis and drops Reply Drafting, moving its epoch, as a change does. */
  async function withdrawReplyDrafting(organizationId: string, propertyId: string) {
    await db.transaction(async (tx) => {
      const [head] = await tx
        .select()
        .from(merchantAiEnablement)
        .where(
          sql`${merchantAiEnablement.organizationId} = ${organizationId}
            AND ${merchantAiEnablement.propertyId} = ${propertyId}`,
        )
      if (!head) throw new Error('the Property has no Merchant AI consent')
      const { updatedBy: _updatedBy, updatedAt: _updatedAt, ...current } = head
      const next = {
        ...current,
        stateVersion: head.stateVersion + 1,
        capabilities: ['review_analysis'],
        capabilityRuntimeProfileVersions: {
          review_analysis: head.capabilityRuntimeProfileVersions.review_analysis!,
        },
        replyDraftingEpoch: head.replyDraftingEpoch + 1,
      }
      await tx.execute(sql`SELECT set_config('repkey.merchant_ai_transition', '1', true)`)
      await tx.insert(merchantAiConsentEvidence).values({
        ...next,
        transitionKind: 'change',
        actorUserId: userId,
        reasonCode: 'merchant_changed',
        idempotencyKey: `ai-measure-export-withdraw-${propertyId}`,
        requestHash: 'c'.repeat(64),
        occurredAt: RIGHTS_FIXTURE_AT,
      })
      await tx
        .update(merchantAiEnablement)
        .set({ ...next, updatedBy: userId, updatedAt: RIGHTS_FIXTURE_AT })
        .where(
          sql`${merchantAiEnablement.organizationId} = ${organizationId}
            AND ${merchantAiEnablement.propertyId} = ${propertyId}`,
        )
    })
  }

  /**
   * P: reply A carries G1 (v1) then G2 (v2) then a null end, and later links to
   * G9 (another review) and G10 (adopted into B). Reply B carries G3 with a
   * recorded end before GS, drafted under a withdrawn lineage, and a null end.
   * GE carries a Reply Drafting epoch the consent does not. Reply E links to
   * Organization B's generation. Q: reply C carries G4, ended before G5. H:
   * reply D carries G6 without Reply Drafting consent. R: reply F carries GR.
   */
  async function seedScenario() {
    const a = await seedOrganization([true, true, false])
    const b = await seedOrganization([true])
    const [p, q, h] = a.propertyIds as [string, string, string]
    const [pLineage, qLineage, hLineage] = a.lineages as [string, string, string]
    const org = a.organizationId
    const at = (propertyId: string, lineageId: string, reviewId: string) => ({
      organizationId: org,
      propertyId,
      lineageId,
      reviewId,
    })

    const rP1 = await seedReview(query, org, p)
    const rP2 = await seedReview(query, org, p)
    const rP3 = await seedReview(query, org, p)
    const rQ1 = await seedReview(query, org, q)
    const rH1 = await seedReview(query, org, h)
    const rR1 = await seedReview(query, b.organizationId, b.propertyIds[0]!)
    const replyA = await seedReply(query, org, rP1)
    const replyB = await seedReply(query, org, rP2)
    const replyC = await seedReply(query, org, rQ1)
    const replyD = await seedReply(query, org, rH1)
    const replyE = await seedReply(query, org, rP3)
    const replyF = await seedReply(query, b.organizationId, rR1)

    const p1 = at(p, pLineage, rP1)
    const g1 = await seedGeneration(query, {
      ...p1,
      contract: 'v1',
      adoptedReplyId: replyA,
    })
    const g2 = await seedGeneration(query, {
      ...p1,
      contract: 'v2',
      adoptedReplyId: replyA,
    })
    const g9 = await seedGeneration(query, {
      ...at(p, pLineage, rP2),
      contract: 'v2',
      adoptedReplyId: replyA,
    })
    const g10 = await seedGeneration(query, {
      ...p1,
      contract: 'v2',
      adoptedReplyId: replyB,
    })
    const gE = await seedGeneration(query, { ...p1, contract: 'v1', epoch: '2' })
    await link(query, replyA, 1, g1.generationId)
    await link(query, replyA, 3, g2.generationId)
    await link(query, replyA, 5, null)
    await link(query, replyA, 7, g9.generationId)
    await link(query, replyA, 9, g10.generationId)

    const p2 = at(p, pLineage, rP2)
    const g3 = await seedGeneration(query, {
      ...p2,
      contract: 'v2',
      adoptedReplyId: replyB,
    })
    const gS = await seedGeneration(query, {
      ...p2,
      lineageId: randomUUID(),
      contract: 'v2',
      adoptedReplyId: replyB,
    })
    await link(query, replyB, 1, g3.generationId, 4)
    await link(query, replyB, 4, gS.generationId)
    await link(query, replyB, 6, null)

    const q1 = at(q, qLineage, rQ1)
    const g4 = await seedGeneration(query, {
      ...q1,
      contract: 'v2',
      adoptedReplyId: replyC,
    })
    const g5 = await seedGeneration(query, {
      ...q1,
      contract: 'v2',
      adoptedReplyId: replyC,
    })
    await link(query, replyC, 2, g4.generationId, 3)
    await link(query, replyC, 3, g5.generationId)

    const g6 = await seedGeneration(query, {
      ...at(h, hLineage, rH1),
      contract: 'v2',
      adoptedReplyId: replyD,
    })
    await link(query, replyD, 1, g6.generationId)

    const gR = await seedGeneration(query, {
      organizationId: b.organizationId,
      propertyId: b.propertyIds[0]!,
      lineageId: b.lineages[0]!,
      reviewId: rR1,
      contract: 'v2',
      adoptedReplyId: replyF,
    })
    await link(query, replyF, 1, gR.generationId)
    await link(query, replyE, 1, gR.generationId)

    return {
      a: { organizationId: org, p, q, h, pLineage, hLineage, rP1, rH1 },
      b: { organizationId: b.organizationId, r: b.propertyIds[0]! },
      replies: { replyA, replyB, replyC, replyD, replyE, replyF },
      generations: { g1, g2, g3, g4, g5, g6, g9, g10, gE, gS, gR },
    }
  }

  async function exportOf(organizationId: string) {
    const written = new Map<string, Uint8Array>()
    const out: string[] = []
    const code = await runRightsExecutors({
      plan: {
        ...rightsPlan('organization', organizationId, { mode: 'report' }),
        exportDir: '/export',
      },
      executors: [createAiRightsExecutor(db, () => NOW)],
      journal: createRightsJournal(recordingJournalStore().store),
      io: { out: (line) => out.push(line), err: () => {} },
      writeExportFile: async (path, bytes) => {
        written.set(path, bytes)
      },
    })
    const text = (path: string) => new TextDecoder().decode(written.get(path))
    const parse = (path: string) =>
      JSON.parse(text(path)) as { columns: string[]; records: Row[] }
    const reported = (table: string) => {
      const line = out.find((entry) => entry.startsWith(`ai: ${table} `))
      return Number(line?.split(' ').at(-1))
    }
    return { code, parse, text, reported, paths: [...written.keys()].sort() }
  }

  /** The exportable generations, counted without the reader's query. */
  async function independentGenerationCount(organizationId: string) {
    const result = await query(
      `SELECT count(*)::int AS n FROM ai_draft_measurements g
       WHERE g.organization_id = $1
         AND EXISTS (
           SELECT 1 FROM merchant_ai_enablement e, ai_operations o
           WHERE e.organization_id = g.organization_id AND e.property_id = g.property_id
             AND e.state = 'enabled' AND 'reply_drafting' = ANY (e.capabilities)
             AND o.id = g.operation_id AND o.property_id = g.property_id
             AND o.authorization_lineage_id = e.authorization_lineage_id
             AND (o.capability_fences->>'replyDraftingEpoch')::int = e.reply_drafting_epoch
         )`,
      [organizationId],
    )
    return Number(result.rows[0]!.n)
  }

  async function retainedCounts(organizationId: string) {
    const result = await query(
      `SELECT
         (SELECT count(*)::int FROM ai_draft_measurements WHERE organization_id = $1)
           AS generations,
         (SELECT count(*)::int FROM ai_draft_measurement_links l
            JOIN ai_draft_measurements m ON m.id = l.generation_id
           WHERE m.organization_id = $1) AS links`,
      [organizationId],
    )
    return result.rows[0] as { generations: number; links: number }
  }

  const ids = (records: ReadonlyArray<Row>) =>
    records.map((record) => String(record.measurement_id)).sort()
  const linkKeys = (records: ReadonlyArray<Row>) =>
    records
      .map((record) =>
        [
          record.property_id,
          record.reply_id,
          record.reply_revision,
          record.measurement_id,
          record.ends_before_revision,
        ].join('|'),
      )
      .sort()
  const key = (
    property: string,
    reply: string,
    revision: number,
    generation: string | null,
    end: number | null,
  ) => [property, reply, revision, generation ?? '', end ?? ''].join('|')

  it('exports authorised generations and their links with exact ids and Properties', async () => {
    const { a, b, replies, generations: g } = await seedScenario()

    const result = await exportOf(a.organizationId)

    expect(result.code).toBe(0)
    expect(result.paths).toContain(MEASUREMENTS)
    expect(result.paths).toContain(LINKS)
    const measurements = result.parse(MEASUREMENTS)
    expect(ids(measurements.records)).toEqual(
      [g.g1, g.g2, g.g3, g.g4, g.g5, g.g9, g.g10].map((x) => x.generationId).sort(),
    )
    expect(measurements.records).toHaveLength(
      await independentGenerationCount(a.organizationId),
    )
    const propertyOf = new Map(
      measurements.records.map((record) => [record.measurement_id, record.property_id]),
    )
    expect(propertyOf.get(g.g1.generationId)).toBe(a.p)
    expect(propertyOf.get(g.g4.generationId)).toBe(a.q)
    for (const record of measurements.records) {
      expect(Object.keys(record)).toEqual(measurements.columns)
      expect(record.undone_at).toBeNull()
      expect(record.rating_band).toBe('middle')
    }
    expect(
      measurements.records.find((r) => r.measurement_id === g.g1.generationId),
    ).toMatchObject({
      contract: 'v1',
      intent: 'explicit',
      trigger: 'draft',
      provider_attempts: 1,
      outcome: 'ready',
      latency_ms: 150,
      draft_pressed: true,
      adopted_at: '2026-08-01T00:00:00.000000Z',
      created_at: '2026-08-01T00:00:00.000000Z',
    })

    expect(linkKeys(result.parse(LINKS).records)).toEqual(
      [
        key(a.p, replies.replyA, 1, g.g1.generationId, 3),
        key(a.p, replies.replyA, 3, g.g2.generationId, 5),
        key(a.p, replies.replyA, 5, null, null),
        key(a.p, replies.replyB, 1, g.g3.generationId, 4),
        key(a.q, replies.replyC, 2, g.g4.generationId, 3),
        key(a.q, replies.replyC, 3, g.g5.generationId, null),
      ].sort(),
    )

    const retained = await retainedCounts(a.organizationId)
    expect(retained).toEqual({ generations: 10, links: 9 })
    expect(result.reported('ai_draft_measurements')).toBe(retained.generations)
    expect(result.reported('ai_draft_measurement_links')).toBe(retained.links)

    const other = await exportOf(b.organizationId)
    expect(ids(other.parse(MEASUREMENTS).records)).toEqual([g.gR.generationId])
    expect(linkKeys(other.parse(LINKS).records)).toEqual([
      key(b.r, replies.replyF, 1, g.gR.generationId, null),
    ])
  })

  it('leaves out held, withdrawn, foreign and sensitive data', async () => {
    const { a, b, replies, generations: g } = await seedScenario()

    const result = await exportOf(a.organizationId)
    const text = [MEASUREMENTS, LINKS].map(result.text).join('\n')

    for (const omitted of [g.g6, g.gE, g.gS, g.gR]) {
      expect(text).not.toContain(omitted.generationId)
    }
    for (const reply of [replies.replyD, replies.replyE, replies.replyF]) {
      expect(text).not.toContain(reply)
    }
    for (const value of [
      'NEVER_EXPORT',
      a.organizationId,
      b.organizationId,
      a.h,
      a.rP1,
      a.pLineage,
      g.g1.operationId,
      userId,
    ]) {
      expect(text).not.toContain(value)
    }
  })

  it('does not resurrect an ended link after the next generation is deleted', async () => {
    const { a, replies, generations: g } = await seedScenario()

    await query('DELETE FROM ai_operations WHERE id = $1', [g.g5.operationId])
    const result = await exportOf(a.organizationId)

    expect(ids(result.parse(MEASUREMENTS).records)).not.toContain(g.g5.generationId)
    const cLinks = result
      .parse(LINKS)
      .records.filter((record) => record.reply_id === replies.replyC)
    expect(linkKeys(cLinks)).toEqual([key(a.q, replies.replyC, 2, g.g4.generationId, 3)])
    expect(result.parse(MEASUREMENTS).records).toHaveLength(
      await independentGenerationCount(a.organizationId),
    )
  })

  it('exports nothing of a Property whose Reply Drafting consent is withdrawn', async () => {
    const { a, replies, generations: g } = await seedScenario()

    await withdrawReplyDrafting(a.organizationId, a.p)
    const result = await exportOf(a.organizationId)

    expect(ids(result.parse(MEASUREMENTS).records)).toEqual(
      [g.g4, g.g5].map((x) => x.generationId).sort(),
    )
    expect(result.parse(MEASUREMENTS).records).toHaveLength(
      await independentGenerationCount(a.organizationId),
    )
    expect(new Set(result.parse(LINKS).records.map((record) => record.reply_id))).toEqual(
      new Set([replies.replyC]),
    )
    expect(await retainedCounts(a.organizationId)).toEqual({ generations: 10, links: 9 })
  })

  it('exports a v3 generation with its Undo time and the unrecorded band only', async () => {
    const { a, replies } = await seedScenario()
    const client = await lease.pool.connect()
    try {
      await client.query('BEGIN')
      const tx: Pick<Database, 'execute'> = drizzle(client)
      const run: Query = (text, params) => client.query(text, params)
      const p1 = {
        organizationId: a.organizationId,
        propertyId: a.p,
        lineageId: a.pLineage,
        reviewId: a.rP1,
      }
      const g7 = await seedGeneration(run, {
        ...p1,
        contract: 'v3',
        adoptedReplyId: replies.replyA,
        undoneAt: UNDONE_AT,
      })
      const notUndone = await seedGeneration(run, { ...p1, contract: 'v3' })
      const held = await seedGeneration(run, {
        organizationId: a.organizationId,
        propertyId: a.h,
        lineageId: a.hLineage,
        reviewId: a.rH1,
        contract: 'v3',
        undoneAt: UNDONE_AT,
      })
      const withdrawn = await seedGeneration(run, {
        ...p1,
        lineageId: randomUUID(),
        contract: 'v3',
        undoneAt: UNDONE_AT,
      })
      await link(run, replies.replyA, 11, g7.generationId)

      const files = await readAiOrganizationExportWithin(tx, a.organizationId, NOW)
      const parse = (path: string) => {
        const file = files.find((entry) => `/export/${entry.path}` === path)!
        return JSON.parse(new TextDecoder().decode(file.bytes)) as { records: Row[] }
      }
      const records = parse(MEASUREMENTS).records
      const byId = new Map(records.map((record) => [record.measurement_id, record]))

      expect(byId.get(g7.generationId)).toMatchObject({
        contract: 'v3',
        rating_band: 'unrecorded',
        undone_at: UNDONE_AT,
      })
      expect(byId.get(notUndone.generationId)).toMatchObject({
        contract: 'v3',
        rating_band: 'unrecorded',
        undone_at: null,
      })
      expect(byId.has(held.generationId)).toBe(false)
      expect(byId.has(withdrawn.generationId)).toBe(false)
      for (const record of records) {
        if (record.contract !== 'v3') expect(record.undone_at).toBeNull()
      }
      expect(records.filter((record) => record.contract === 'v3')).toHaveLength(2)
      const aLinks = parse(LINKS).records.filter((r) => r.reply_id === replies.replyA)
      expect(aLinks.at(-1)).toMatchObject({
        reply_revision: 11,
        measurement_id: g7.generationId,
        ends_before_revision: null,
      })
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }

    const after = await query(
      `SELECT count(*)::int AS n FROM ai_draft_measurements
       WHERE organization_id = $1 AND contract = 'v3'`,
      [a.organizationId],
    )
    expect(after.rows[0]!.n).toBe(0)
  })
})
