import {
  scenario,
  type DraftScenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { eq } from 'drizzle-orm'
import { describe, it, expect } from 'vitest'
import { createCld3ReplyLanguageDetector } from '#/shared/ai-reply-language-verifier'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { aiDraftMeasurements, replies, replyScenarioVoices } from '#/shared/db/schema'
import { sha256Hex } from '#/shared/domain/sha256'
import { createDraftDelivery } from '#/contexts/reputation/replies/draft-delivery.server'
import { replyFromRow } from '#/contexts/reputation/replies/reply-mapper.server'
import { publicationFixture } from '#/contexts/reputation/replies/reviewed-publication.test-fixtures'
import { createGoogleReplyObservationStore } from '#/contexts/reputation/publication/google-reply-observation-store.server'
import {
  acknowledgeDraft,
  submissionFor,
  type ReviewedBase,
} from '#/contexts/reputation/replies/ui/composer/reviewed-acknowledgement'
import {
  deliveryBase,
  pairFor,
} from '#/contexts/reputation/replies/ui/composer/reviewed-screen'
import { acceptance, replica } from '#/contexts/ai/reply/draft-handoff.test-fixtures'

const review = 'We arrived late and you kept dinner warm for us. That made our night.'
const body =
  'We are glad you enjoyed a warm dinner after arriving late. Thank you for taking the time to tell us.'
const decision = {
  case: 'praise',
  primary: [1],
  primaryTopic: null,
  secondary: [],
  pointCoverage: 'complete',
  seriousRefs: [],
  disputeRefs: [],
  problemRefs: [],
  praiseRefs: [1],
  uncertainty: 'clear',
  avoidSpans: [],
}
const answer = { replyText: body, mainPoint: [1], languageCode: 'en-Latn' }

async function draftSix(t: DraftScenario) {
  const d = t.replica()
  const api = createDraftDelivery(d)
  const { reviewId, propertyId, replyInputVersion } = t.typed
  let shown = t.typed.expectedReply
  try {
    for (let i = 1; i <= 6; i++) {
      const saved = await api.command(
        {
          kind: 'text',
          reviewId,
          propertyId,
          replyInputVersion,
          expectedReply: shown,
          text: 'Thanks for your message. Revision ' + i,
          replyLanguageTag: 'en-Latn',
        },
        t.actor,
      )
      if (saved.status !== 'saved') throw Error('Manual setup failed')
      expect(saved.reply.stateRevision).toBe(i)
      shown = pairFor(saved.reply)
      if (i === 6) return saved.reply
    }
    throw Error('Missing sixth acknowledgement')
  } finally {
    d.credentials.dispose()
  }
}

type Replica = Awaited<ReturnType<typeof replica>>
async function generation(b: Replica, t: DraftScenario) {
  const rows = await b.db
    .select()
    .from(aiDraftMeasurements)
    .where(eq(aiDraftMeasurements.reviewId, t.f.review))
  expect(rows).toHaveLength(1)
  return rows[0]!
}

async function submitAndPublish(
  t: DraftScenario,
  b: Replica,
  base: ReviewedBase,
  distance: number | null,
) {
  const cmd = submissionFor(base)
  const [stored] = await b.saved()
  const reply = replyFromRow(stored!)
  const id = base.reply!.measurementGenerationId
  expect(cmd).toEqual({
    reviewId: t.f.review,
    expectedInputVersion: t.typed.replyInputVersion,
    expectedReply: pairFor(reply),
    measurement: {
      replyId: reply.id,
      replyRevision: reply.stateRevision,
      generationId: id,
      distance,
    },
  })
  const p = await publicationFixture(b.db, t.actor, t.f.property, t.f.review, b.checks)
  const submitted = await p.submit(reply, cmd.expectedInputVersion, cmd.measurement)
  if (!submitted) throw Error('Submit refused')
  expect(await generation(b, t)).toMatchObject({
    id,
    submittedAt: expect.any(Date),
    submittedRevision: reply.stateRevision + 1,
    publishedAt: null,
    editDistance: distance,
    editedBeforeSubmit: distance === null ? null : distance > 0,
  })
  const approved = await p.approve(submitted, cmd.expectedInputVersion)
  if (!approved) throw Error('Approval refused')
  const claimed = await p.claim(approved)
  if (!claimed) throw Error('Dispatch refused')
  const now = t.f.nowDate()
  const accepted = await p.store.markProviderOutcomePendingObservation(
    claimed,
    { providerCorrelationId: 'one-publication', providerRespondedAt: now },
    now,
  )
  expect(accepted?.publicationState).toBe('pending_observation')
  expect((await generation(b, t)).publishedAt).toBeNull()

  const confirmations = createGoogleReplyObservationStore(b.db, b.checks)
  const observation = {
    organizationId: t.f.org,
    propertyId: t.f.property,
    reviewId: t.f.review,
    sourceEpoch: 1,
    materialReviewRevision: 1,
    readGeneration: 1,
    observationKey: sha256Hex('observed'),
    source: 'provider_snapshot' as const,
    observedText: reply.text,
    providerUpdatedAt: now,
    observedAt: now,
    contentExpiresAt: new Date(t.f.expires),
  }
  expect(await confirmations.record(observation)).toMatchObject({
    duplicate: false,
    resolution: 'confirmed_on_google',
  })
  const result = await generation(b, t)
  expect(result).toMatchObject({
    id,
    publishedAt: expect.any(Date),
    editDistance: distance,
  })
  expect(await confirmations.record(observation)).toMatchObject({ duplicate: true })
  expect(await generation(b, t)).toEqual(result)
  expect(await p.attempts()).toHaveLength(1)
  expect(await p.cycles()).toHaveLength(1)
}

describe.sequential('writer measurement from the checked English reply to a confirmed observation', () => {
  it.each([
    { path: 'unchanged', distance: 0 },
    { path: 'edit', distance: 0.01 },
    { path: 'lost acknowledgement', distance: 0 },
    { path: 'reload after edit', distance: null },
  ])('links exactly one writer through $path', async ({ path, distance }) => {
    const detector = await createCld3ReplyLanguageDetector()
    try {
      const t = await scenario([decision, answer], { text: review, detector })
      try {
        const omit = { action: 'omit' } as const
        await t.db.insert(replyScenarioVoices).values({
          organizationId: t.f.org,
          propertyId: t.f.property,
          scenario: 'praise',
          topic: 'base',
          language: 'all',
          settings: {
            greeting: omit,
            contact: omit,
            closing: omit,
            signature: omit,
            useFirstName: false,
          },
        })
        const saved = await draftSix(t)
        const displayed = { expectedReply: pairFor(saved), observedCycle: 0 }
        const request = await t.read(displayed)
        const preview = await t.api.ordinary(request, t.actor)
        expect(preview).toMatchObject({
          status: 'writer_preview',
          scenario: 'praise',
          languageTag: 'en-Latn',
          text: body,
        })
        if (preview.status !== 'writer_preview') throw Error('No checked writer')
        expect(preview.text.length).toBe(100)
        expect(preview.text.split(' ')).toHaveLength(20)
        expect(t.sent).toHaveLength(2)
        expect(t.measure).toHaveBeenCalledOnce()
        const b = await replica(t)
        try {
          const id = await recordDraftWriterGeneration(b.db, t.measure.mock.calls[0]![0])
          expect(id).toBeTruthy()
          expect(await generation(b, t)).toMatchObject({
            id,
            contract: 'v3',
            outcome: 'ready',
            providerAttempts: 1,
            adoptedAt: null,
          })
          const screen = await b.read(
            {
              reviewId: t.f.review,
              propertyId: t.f.property,
              replyInputVersion: t.typed.replyInputVersion,
              ...displayed,
            },
            t.actor,
          )
          const command = acceptance(request, preview)
          const first = await b.api.command(command, t.actor)
          const ack =
            path === 'lost acknowledgement'
              ? await b.api.command(command, t.actor)
              : first
          if (ack.status !== 'saved') throw Error('Acceptance refused')
          expect(ack).toEqual(first)
          let base: ReviewedBase = acknowledgeDraft(
            { screen, reply: saved },
            command,
            ack,
            preview,
          )
          expect(base.reply).toMatchObject({
            id: saved.id,
            stateRevision: 7,
            text: body,
            measurementGenerationId: id,
          })
          expect(await generation(b, t)).toMatchObject({
            id,
            adoptedRevision: 7,
            adoptedReplyId: saved.id,
          })
          if (path === 'edit' || path === 'reload after edit') {
            const edit = {
              ...deliveryBase(base.screen),
              kind: 'text' as const,
              text: body.slice(0, -1) + '!',
              replyLanguageTag: 'en-Latn',
            }
            const result = await b.api.command(edit, t.actor)
            if (result.status !== 'saved') throw Error('Edit refused')
            base = acknowledgeDraft(base, edit, result)
            expect(base.reply).toMatchObject({
              origin: 'manual',
              stateRevision: 8,
              measurementGenerationId: id,
            })
            if (path === 'reload after edit')
              base = { screen: base.screen, reply: base.reply }
          }
          await submitAndPublish(t, b, base, distance)
        } finally {
          await b.close()
        }
      } finally {
        await t.db.delete(replies).where(eq(replies.reviewId, t.f.review))
        await t.close()
      }
    } finally {
      detector.dispose?.()
    }
  })
})
