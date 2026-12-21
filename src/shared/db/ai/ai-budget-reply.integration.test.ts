// Reply drafting v3 money admission on a real cost window: a classifier needs
// room for itself plus the full first writer maximum but reserves only itself,
// each stage reserves and settles once, a repair needs its own room, and a stage
// without its exact recorded lineage is refused before any window changes.

import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getDb } from '#/shared/db'
import { aiOperations, aiOrganizationCostWindows } from '#/shared/db/schema'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import { REPLY_CLASSIFIER, REPLY_WRITER } from '#/shared/reply/reply-scenario-profile'
import { OPENAI_PROVIDER_ATTESTATION_V1 } from '#/shared/ai-provider-profile/ai-openai-provider-attestation'
import { OPENAI_PRICE_CATALOGUE_V2 } from '#/shared/ai-provider-profile/ai-openai-provider-profile'
import { maximumCostMicrosWith } from '#/shared/ai-provider-profile/ai-provider-pricing'
import {
  installAiOperationFixture,
  type AiOperationFixture,
} from '#/shared/db/testing/ai-operation-fixture'
import { createAiBudgetControl, type AiBudgetAdmissionInput } from './ai-budget'

const NOW = new Date(Date.now() - 60_000)
const ORGANIZATION_ID = organizationId('ai-budget-reply-test-org')
const PROPERTY_ID = propertyId('75000000-0000-4000-8000-0000000000b3')
const PAYLOAD_BYTES = 2_000
const CLASSIFY = REPLY_CLASSIFIER.profile.profileVersion
const WRITE = REPLY_WRITER.profile.profileVersion

// Independent expectations from the approved v3 figures and the sealed price.
const stageMaximum = (staticBytes: number, outputTokens: number, payloadBytes: number) =>
  maximumCostMicrosWith(
    OPENAI_PRICE_CATALOGUE_V2,
    { staticTokenBearingBytes: staticBytes, maxOutputTokens: outputTokens },
    payloadBytes,
  )
const WRITER_STATIC =
  REPLY_WRITER.pairing.staticTokenBearing.bytes + REPLY_DRAFTING_V3.dynamicDeveloperBytes
const CLASSIFIER_MAX = stageMaximum(
  REPLY_CLASSIFIER.pairing.staticTokenBearing.bytes,
  REPLY_DRAFTING_V3.classifier.outputTokens,
  PAYLOAD_BYTES,
)
const WRITER_FIRST_MAX = stageMaximum(
  WRITER_STATIC,
  REPLY_DRAFTING_V3.writer.outputTokens,
  REPLY_DRAFTING_V3.payloadBytes,
)
const WRITER_MAX = stageMaximum(
  WRITER_STATIC,
  REPLY_DRAFTING_V3.writer.outputTokens,
  PAYLOAD_BYTES,
)

describe.sequential('AI budget: reply drafting v3 stages (real PostgreSQL)', () => {
  const db = getDb()
  let fixture: AiOperationFixture
  const budget = createAiBudgetControl({ idGen: randomUUID, now: () => NOW })

  const admission = (
    operationKey: string,
    operationProfileVersion: string | undefined,
  ): AiBudgetAdmissionInput => ({
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    operationKey,
    routeKey: 'reply-suggestion',
    ...(operationProfileVersion === undefined ? {} : { operationProfileVersion }),
    providerPayloadBytes: PAYLOAD_BYTES,
  })
  const admit = (operationKey: string, version: string | undefined) =>
    db.transaction((tx) => budget.admitAiOperation(tx, admission(operationKey, version)))

  /** A seeded row moved onto one v3 stage with the deployed OpenAI lineage. */
  const seedStage = async (version: string, parent?: string) => {
    const id = await fixture.seedOperation()
    const first = version === CLASSIFY
    const classifier = first ? null : await seedStage(CLASSIFY)
    await db
      .update(aiOperations)
      .set({
        operationProfileVersion: version,
        replyDraftingV2: null,
        redactionProfileVersion: 'reply-input-redaction-v1',
        routeKey: 'reply-suggestion',
        draftStage: first ? 'classify' : parent ? 'repair' : 'write',
        draftRequestKey: randomUUID(),
        draftIsFirst: first,
        draftDecisionId: randomUUID(),
        draftIntentDigest: 'b'.repeat(64),
        replyInputVersion: randomUUID(),
        draftDeadlineEpochMillis: NOW.getTime() + 70_000,
        draftClassifierOperationId: classifier,
        draftStyleDigest: first ? null : 'c'.repeat(64),
        repairParentOperationId: parent ?? null,
        draftRepairFaults: parent ? ['max_words'] : null,
        capabilityRuntimeProfileVersion: REPLY_DRAFTING_V3.runtime,
        providerDeploymentProfileVersion: REPLY_DRAFTING_V3.deployment,
        providerId: 'openai',
        providerModel: OPENAI_PROVIDER_ATTESTATION_V1.model,
        providerRequestProfileVersion:
          OPENAI_PROVIDER_ATTESTATION_V1.requestProfileVersion,
        providerRequestProfileDigest: OPENAI_PROVIDER_ATTESTATION_V1.digest,
      })
      .where(eq(aiOperations.id, id))
    return id
  }

  const window = async () => {
    const [row] = await db
      .select({
        reservedMicros: aiOrganizationCostWindows.reservedMicros,
        settledMicros: aiOrganizationCostWindows.settledMicros,
      })
      .from(aiOrganizationCostWindows)
      .where(eq(aiOrganizationCostWindows.organizationId, ORGANIZATION_ID))
    if (!row) throw new Error('cost window missing')
    return row
  }
  const operation = async (id: string) => {
    const [row] = await db
      .select({
        reservedMicros: aiOperations.reservedMicros,
        costWindowId: aiOperations.costWindowId,
      })
      .from(aiOperations)
      .where(eq(aiOperations.id, id))
    if (!row) throw new Error('operation missing')
    return row
  }
  /** Leave exactly `micros` of room above what the window already holds. */
  const leaveRoom = async (micros: number) => {
    const before = await window()
    await db
      .update(aiOrganizationCostWindows)
      .set({ capMicros: before.reservedMicros + before.settledMicros + micros })
      .where(eq(aiOrganizationCostWindows.organizationId, ORGANIZATION_ID))
  }

  beforeAll(async () => {
    fixture = await installAiOperationFixture({
      db,
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_ID,
      actorUserId: 'ai-budget-reply-test-user',
      now: NOW,
    })
    await db.insert(aiOrganizationCostWindows).values({
      id: randomUUID(),
      organizationId: ORGANIZATION_ID,
      windowStart: sql`date_trunc('month', ${NOW}::timestamptz)`,
      reservedMicros: 0,
      settledMicros: 0,
      capMicros: CLASSIFIER_MAX + WRITER_FIRST_MAX - 1,
      updatedAt: NOW,
    })
  })

  afterAll(async () => {
    await fixture.remove()
  })

  it('refuses a classifier that fits alone when the first writer could not follow', async () => {
    const classifier = await seedStage(CLASSIFY)

    await expect(admit(classifier, CLASSIFY)).resolves.toEqual({
      ok: false,
      code: 'budget_exhausted',
    })
    await expect(window()).resolves.toEqual({ reservedMicros: 0, settledMicros: 0 })
    await expect(operation(classifier)).resolves.toEqual({
      reservedMicros: 0,
      costWindowId: null,
    })
  })

  it('admits at the exact combined maximum, reserving the classifier alone', async () => {
    await leaveRoom(CLASSIFIER_MAX + WRITER_FIRST_MAX)
    const classifier = await seedStage(CLASSIFY)

    await expect(admit(classifier, CLASSIFY)).resolves.toEqual({
      ok: true,
      operationId: classifier,
      reservedMicros: CLASSIFIER_MAX,
    })
    await expect(window()).resolves.toEqual({
      reservedMicros: CLASSIFIER_MAX,
      settledMicros: 0,
    })
    await expect(admit(classifier, CLASSIFY)).resolves.toEqual({
      ok: false,
      code: 'already_reserved',
    })

    // The writer competes again and reserves its own stage once.
    const writer = await seedStage(WRITE)
    await expect(admit(writer, WRITE)).resolves.toEqual({
      ok: true,
      operationId: writer,
      reservedMicros: WRITER_MAX,
    })
    await expect(window()).resolves.toEqual({
      reservedMicros: CLASSIFIER_MAX + WRITER_MAX,
      settledMicros: 0,
    })

    // Each settles independently and once; the classifier's spend is its own.
    await db.transaction((tx) => budget.settleAiOperation(tx, classifier, 5))
    await db.transaction((tx) => budget.settleAiOperation(tx, writer, 9))
    await db.transaction((tx) => budget.settleAiOperation(tx, classifier, 5))
    await expect(window()).resolves.toEqual({ reservedMicros: 0, settledMicros: 14 })
  })

  it('makes a repair find its own room and never borrow', async () => {
    await leaveRoom(WRITER_MAX - 1)
    const repair = await seedStage(WRITE, await seedStage(WRITE))
    const before = await window()

    await expect(admit(repair, WRITE)).resolves.toEqual({
      ok: false,
      code: 'budget_exhausted',
    })
    await expect(window()).resolves.toEqual(before)

    await leaveRoom(WRITER_MAX)
    await expect(admit(repair, WRITE)).resolves.toMatchObject({
      ok: true,
      reservedMicros: WRITER_MAX,
    })
    await db.transaction((tx) => budget.settleAiOperation(tx, repair, 0))
  })

  it('refuses a stage without its exact version and deployed lineage before the window changes', async () => {
    await leaveRoom(10 * (CLASSIFIER_MAX + WRITER_FIRST_MAX))
    const before = await window()
    const unstated = await seedStage(CLASSIFY)
    const noProvider = await seedStage(CLASSIFY)
    await expect(
      db
        .update(aiOperations)
        .set({
          providerId: null,
          providerModel: null,
          providerRequestProfileVersion: null,
          providerRequestProfileDigest: null,
        })
        .where(eq(aiOperations.id, noProvider)),
    ).rejects.toMatchObject({ cause: { code: '23514' } })
    const wrongDigest = await seedStage(WRITE)
    await db
      .update(aiOperations)
      .set({ providerRequestProfileDigest: '0'.repeat(64) })
      .where(eq(aiOperations.id, wrongDigest))

    for (const [id, version] of [
      [unstated, undefined],
      [unstated, WRITE],

      [wrongDigest, WRITE],
    ] as const) {
      await expect(admit(id, version)).resolves.toEqual({
        ok: false,
        code: 'capability_unavailable',
      })
    }
    await expect(window()).resolves.toEqual(before)
  })
})
