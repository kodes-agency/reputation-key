// Shorter runs on a second web instance after the original acceptance
// commits. Both use the same test keys and independent database pools.
import './draft-channels.test-fixtures'
import type { DraftScenario } from './draft-channels.test-fixtures'
import { randomUUID } from 'node:crypto'
import { moneyDecision } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { replyScenarioVoices, replyVoiceDetails } from '#/shared/db/schema'
import { replyWriterOriginSchema } from '#/shared/reply/reply-drafting-v3-binding'
import type { DraftPreview, DraftStart } from '#/shared/reply/draft-session'
import { createDraftingInputs } from '#/contexts/reputation/replies/drafting-inputs.server'
import { createReserveWrittenReplyFrame } from '#/contexts/reputation/library/scenario-frame.server'
import { createReserveAiFrame } from '#/contexts/reputation/library/ai-frame-reservation.server'
import { createDraftSessionService } from './draft-sessions.server'
import { acceptance, replica } from './draft-handoff.test-fixtures'

/** 30 body words: Shorter's 60% cap is exactly 18. */
export const LONG_BODY =
  "We're sorry to hear about the double charge you mention for parking. We'd like to check the parking payment against our records and find out what happened with your bill."
/** 18 body words, at the cap. */
export const SHORT_BODY =
  "We're sorry about the double charge you mention for parking. We'd like to check the payment you describe."
/** 12 body words: an adopted draft this short offers no Shorter. */
export const TWELVE_BODY = "If you'd like to say more about your day, we'd welcome that."

export const writerSays = (replyText: string) => ({
  languageCode: 'en-Latn',
  mainPoint: [2],
  replyText,
})
/** Still a billing dispute, but parking is no longer the single verified topic. */
export const unverifiedTopic = { ...moneyDecision, primaryTopic: null }

/** The guest's payload the paid connector received for one call. */
export const sentPayload = (raw: string) =>
  JSON.parse(JSON.parse(raw).input[1].content) as {
    style: { length: { min: number; max: number } }
    decision: { case: string; primaryTopic: string | null }
  }

export type Replica = Awaited<ReturnType<typeof replica>>
type Displayed = Readonly<{ id: string; stateRevision: number }>

/** Sparse parking-topic setting: another directory signer, or no signature. */
export async function parkingSignature(t: DraftScenario, signature: 'other' | 'omit') {
  const scope = { organizationId: t.f.org, propertyId: t.f.property }
  const signerId = signature === 'other' ? randomUUID() : null
  if (signerId)
    await t.db.insert(replyVoiceDetails).values({
      ...scope,
      id: signerId,
      kind: 'signer',
      label: 'Front office',
      revision: 1,
      confirmedBy: t.f.actor,
      confirmedAt: t.f.nowDate(),
      forms: { all: { name: 'Leo Park', title: 'Front Office Manager' } },
    })
  await t.db.insert(replyScenarioVoices).values({
    ...scope,
    scenario: 'money',
    language: 'all',
    topic: 'parking',
    signerId,
    settings: signature === 'omit' ? { signature: { action: 'omit' } } : {},
  })
}

/** The paid stage rows of one request key, as a sorted list (the test clock may tie). */
export async function stagesOf(t: DraftScenario, requestKey: string) {
  const rows = await t.rows()
  return rows
    .filter((row) => row.draftRequestKey === requestKey)
    .map((row) => row.draftStage)
    .sort()
}

/** A first draft on A, one writer measurement and its acceptance on B. */
export async function adoptFirstDraft(t: DraftScenario) {
  const asked = await t.read()
  const preview = await t.api.ordinary(asked, t.actor)
  if (preview.status !== 'writer_preview') throw Error('Expected a writer preview')
  const b = await replica(t)
  try {
    const reply = await adopt(t, b, asked, preview, 0)
    return { asked, preview, b, reply }
  } catch (error) {
    await b.close()
    throw error
  }
}

/** Accept a provider preview on B after recording its own writer measurement. */
export async function adopt(
  t: DraftScenario,
  b: Replica,
  asked: DraftStart,
  preview: DraftPreview,
  measurement: number,
) {
  const input = t.measure.mock.calls[measurement]?.[0]
  if (!input) throw Error('Missing writer measurement ' + measurement)
  await recordDraftWriterGeneration(b.db, input)
  const saved = await b.api.command(acceptance(asked, preview), t.actor)
  if (saved.status !== 'saved') throw Error('Acceptance refused')
  return saved.reply
}

/** The second instance reuses no session state from the first. */
export function sessionOn(t: DraftScenario, b: Replica) {
  const deps = b.checks
  return createDraftSessionService({
    ...t.options,
    db: b.db,
    credentials: deps.credentials,
    inputs: createDraftingInputs(deps),
    writer: {
      ...t.options.writer,
      reserveFrame: createReserveWrittenReplyFrame(
        createReserveAiFrame(b.db),
        deps.authority.confirmationKey,
      ),
    },
  })
}

/** What B's editor would send for the displayed reply, read fresh from B. */
export async function requestOn(
  t: DraftScenario,
  b: Replica,
  displayed: Displayed,
  trigger: 'shorter' | 'draft',
) {
  const base = {
    reviewId: t.f.review,
    propertyId: t.f.property,
    replyInputVersion: t.typed.replyInputVersion,
    expectedReply: { id: displayed.id, stateRevision: displayed.stateRevision },
    observedCycle: 0,
  }
  const screen = await b.read(base, t.actor)
  const request: DraftStart = {
    ...base,
    v: 3,
    kind: 'start',
    nonce: randomUUID(),
    generation: 1,
    requestKey: randomUUID(),
    preparation: 'explicit',
    trigger,
    voiceVersion: screen.voiceVersion,
    profileVersion: screen.profileVersion,
    catalogueVersion: screen.catalogueVersion,
    target: screen.defaultTarget,
    targetTag: screen.guestLanguage,
  }
  return { request, screen }
}

/** The checked frame stored with B's saved provider reply. */
export async function savedFrame(b: Replica) {
  const rows = await b.saved()
  if (rows.length !== 1) throw Error('Expected one saved reply')
  return replyWriterOriginSchema.parse(rows[0]!.originWriter).frame
}
