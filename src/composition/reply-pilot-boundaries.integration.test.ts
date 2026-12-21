import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { Redis } from 'ioredis'
import { describe, expect, it } from 'vitest'
import { trialPolicy } from '#/contexts/ai/execution/ai-lane-admission-trial.test-fixtures'
import type { DraftScenario } from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { committedDrafts } from '#/contexts/ai/reply/draft-database.test-fixtures'
import { replica } from '#/contexts/ai/reply/draft-handoff.test-fixtures'
import { openDraftPreviewChannel } from '#/contexts/reputation/replies/ui/composer/draft-preview-channel'
import { trialPublicKeys } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { getEnv } from '#/shared/config/env'
import {
  aiOperations,
  member,
  properties,
  propertyAccessGrant,
  replyPublicationAttempts,
  replyPublicationAuthorizations,
  replyScenarioVoices,
  reviews,
  reviewSourceContents,
  user,
} from '#/shared/db/schema'
import { propertyId, reviewId, userId } from '#/shared/domain/ids'
import { createOutboxRepository } from '#/shared/outbox/infrastructure/outbox-repository'
import type { ReplyScenarioDecision } from '#/shared/reply/reply-scenario'
import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { createHarnessFakes } from '#/shared/testing/server-function-fakes'
import { wireAi } from './ai-wiring'
import { buildGoogleProviderAuthority } from './google-provider-authority'
import { buildIdentityPorts, wireIdentity } from './identity-wiring'
import { wireIntegration } from './integration-wiring'
import { wirePortal } from './portal-wiring'
import { wireProperty } from './property-wiring'
import { buildReplyDelivery } from './reply-delivery.server'
import { wireReview } from './review-wiring'
import { createCompositionRuntime } from './runtime'

const serious = {
  case: 'serious',
  primary: [2],
  primaryTopic: null,
  secondary: [{ refs: [1], kind: 'praise', topic: null }],
  pointCoverage: 'complete',
  seriousRefs: [2],
  disputeRefs: [],
  praiseRefs: [1],
  problemRefs: [],
  uncertainty: 'clear',
  avoidSpans: [],
} satisfies ReplyScenarioDecision

const complaint = {
  ...serious,
  case: 'complaint',
  primary: [1],
  secondary: [],
  seriousRefs: [],
  praiseRefs: [],
  problemRefs: [1],
} satisfies ReplyScenarioDecision

async function setVoice(t: DraftScenario, scenario: 'serious' | 'complaint') {
  await t.db.insert(replyScenarioVoices).values({
    organizationId: t.f.org,
    propertyId: t.f.property,
    scenario,
    topic: 'base',
    language: 'all',
    contactId: t.source.contact,
    signerId: t.source.signer,
    settings: {
      register: 'formal',
      opening: 'regret',
      order: 'issue_first',
      greeting: { action: 'omit' },
      closing: { action: 'omit' },
      useFirstName: false,
    },
  })
}

async function expectNoPublication(t: DraftScenario) {
  expect(
    await t.db
      .select()
      .from(replyPublicationAuthorizations)
      .where(eq(replyPublicationAuthorizations.propertyId, t.f.property)),
  ).toEqual([])
  expect(
    await t.db
      .select()
      .from(replyPublicationAttempts)
      .where(eq(replyPublicationAttempts.propertyId, t.f.property)),
  ).toEqual([])
}

const webKeys = {
  REPLY_WEB_HMAC_KEYS: 'h1:' + randomBytes(32).toString('hex'),
  REPLY_WEB_SEAL_KEYS: 's1:' + randomBytes(32).toString('hex'),
}

function web(t: DraftScenario, pairs: string) {
  const { db } = t
  const clock = t.f.nowDate
  const fakes = createHarnessFakes(clock)
  const runtime = createCompositionRuntime({
    db,
    pool: db.$client,
    clock,
    env: { ...getEnv(), ...webKeys, REPLY_DRAFTING_V3_PROPERTIES: pairs },
    redis: { eval: async () => 1 } as unknown as Redis,
    queue: fakes.queues.default,
    opsDomainEventsQueue: fakes.queues.opsDomainEvents,
    providers: { storage: fakes.storage, googleOAuth: fakes.googleOAuth },
    email: fakes.email.send,
  })
  const input = { ...runtime, outboxRepo: createOutboxRepository(db, clock) }
  const unused = (): never => {
    throw new Error('Unexpected non-reply action')
  }
  const identity = wireIdentity(
    input,
    buildIdentityPorts(runtime),
    unused,
    unused,
    unused,
  )
  const property = wireProperty(input, identity)
  const portal = wirePortal(input, identity, property, unused)
  const google = buildGoogleProviderAuthority({
    ...runtime,
    identity: identity.authority,
    mode: 'refusing',
  })
  const integration = wireIntegration(input, property, portal, google, unused)
  const providers = {
    provenancePublicKeys: trialPublicKeys,
    inference: t.options.writer.inference,
  }
  const limits = trialPolicy({ usable: 4_000_000 })
  const delivery = buildReplyDelivery(
    runtime,
    identity,
    providers,
    trialPolicy({ account: { ...limits.account, interactiveReserveTokens: 850_000 } }),
  )
  const aiRuntime = { ...providers, delivery }
  const review = wireReview(input, identity, property, portal, integration, aiRuntime)
  const ai = wireAi(input, identity, property, portal, review, aiRuntime)
  return {
    drafts: ai.publicApi.draftSessions,
    reply: review.publicApi.reply,
    jobs: fakes.queues.default.enqueuedJobs,
    close: () => runtime.replyWebCredentials?.dispose(),
  }
}

async function seedSibling(t: DraftScenario) {
  const { db, f } = t
  const organizationId = f.org
  const property = propertyId(randomUUID())
  const review = reviewId(randomUUID())
  const actor = {
    organizationId,
    userId: userId(randomUUID()),
    role: 'PropertyManager',
  } as const
  const now = f.nowDate()
  await db.insert(user).values({
    id: actor.userId,
    name: 'Test Manager',
    email: actor.userId + '@example.test',
    emailVerified: true,
  })
  await db.insert(member).values({
    id: randomUUID(),
    userId: actor.userId,
    organizationId,
    role: 'admin',
    createdAt: now,
  })
  await db.insert(properties).values({
    id: property,
    organizationId,
    name: 'North Courtyard Inn',
    slug: 'north-courtyard-' + property.slice(0, 8),
    timezone: 'America/New_York',
    countryCode: 'US',
    defaultReplyLanguage: 'en-Latn',
    sourceEpoch: 1,
  })
  await db.insert(propertyAccessGrant).values(
    [f.property, property].map((propertyId) => ({
      organizationId,
      propertyId,
      userId: actor.userId,
      createdBy: f.actor,
      createdAt: now,
      source: 'invitation',
    })),
  )
  await db.insert(reviews).values({
    id: review,
    organizationId,
    propertyId: property,
    platform: 'google',
    firstFetchedAt: now,
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: 0,
  })
  const [canonical] = await db
    .select({
      aiSourceByteLength: reviewSourceContents.aiSourceByteLength,
      aiSourceDigest: reviewSourceContents.aiSourceDigest,
    })
    .from(reviewSourceContents)
    .where(eq(reviewSourceContents.reviewId, f.review))
  if (!canonical) throw new Error('Missing canonical source for test review')
  const [source] = await db
    .insert(reviewSourceContents)
    .values({
      ...canonical,
      reviewId: review,
      organizationId,
      propertyId: property,
      platform: 'google',
      externalId: 'reply-pilot-sibling-' + review,
      externalLocationId: GOOGLE_LOCATION_PRIMARY_RESOURCE,
      rating: f.source.rating,
      text: f.source.text,
      reviewerName: 'Alex Parker',
      languageCode: f.source.languageCode,
      reviewedAt: now,
      firstFetchedAt: now,
      lastFetchedAt: now,
      contentExpiresAt: new Date(f.start + 86_400_000),
      sourceEpoch: 1,
      sourceRevision: 1,
    })
    .returning({ replyInputVersion: reviewSourceContents.replyInputVersion })
  if (!source?.replyInputVersion) throw new Error('Missing reply input on sibling review')
  return { property, review, actor, replyInputVersion: source.replyInputVersion }
}

describe.sequential('written replies in the reviewed pilot', () => {
  const setup = committedDrafts()

  it('leaves a verified safety report at five stars to the manager, even with usable reply settings', async () => {
    const text =
      'We loved the music in the courtyard. The balcony railing gave way when I leaned against it.'
    const t = await setup(
      [
        serious,
        {
          mainPoint: [2],
          languageCode: 'en-Latn',
          replyText:
            'We are sorry to hear what happened on the balcony. We would like to inspect the railing you mentioned.',
        },
      ],
      { text, languageCode: 'en-Latn', rating: 5 },
    )
    try {
      await setVoice(t, 'serious')
      const request = await t.read()
      const channel = openDraftPreviewChannel(t.transport, request, (event) =>
        t.events.push(event),
      )
      await channel.done
      expect(t.events.at(-1)).toMatchObject({ status: 'unavailable' })
      expect(t.events).not.toContainEqual(
        expect.objectContaining({ state: 'template_available' }),
      )
      expect(
        await t.api.ordinary(
          { ...request, kind: 'choose_template', position: 0 },
          t.actor,
        ),
      ).toMatchObject({ status: 'control', state: 'unavailable' })
      expect(t.sent).toHaveLength(1)
      expect(await t.rows()).toMatchObject([
        { draftStage: 'classify', draftSettlement: 'known_success' },
      ])

      const review = await replica(t)
      try {
        expect(await review.saved()).toEqual([])
        expect(await review.selections()).toEqual([])
        await expectNoPublication(t)
        const manualText = 'Thank you for bringing the railing to our attention.'
        expect(
          await review.api.command(
            {
              kind: 'text',
              reviewId: request.reviewId,
              propertyId: request.propertyId,
              replyInputVersion: request.replyInputVersion,
              expectedReply: request.expectedReply,
              replyLanguageTag: null,
              text: manualText,
            },
            t.actor,
          ),
        ).toMatchObject({
          status: 'saved',
          reply: { status: 'draft', origin: 'manual', text: manualText },
        })
        expect(await review.selections()).toEqual([])
        await expectNoPublication(t)
        expect(t.sent).toHaveLength(1)
      } finally {
        await review.close()
      }
    } finally {
      await t.close()
    }
  })

  it('shows an ordinary complaint as a checked preview without creating a reply or publication', async () => {
    const text =
      'Our room stayed cold throughout the night even after we turned up the thermostat.'
    const replyText =
      'We are sorry your room stayed cold overnight. We would like to check how the thermostat in the room was working.'
    const t = await setup(
      [complaint, { mainPoint: [1], languageCode: 'en-Latn', replyText }],
      { text, languageCode: 'en-Latn', rating: 5 },
    )
    try {
      await setVoice(t, 'complaint')
      const request = await t.read()
      expect(await t.api.ordinary(request, t.actor)).toMatchObject({
        status: 'writer_preview',
        scenario: 'complaint',
        text: expect.stringContaining(replyText),
      })
      expect(t.sent).toHaveLength(2)
      const review = await replica(t)
      try {
        expect(await review.saved()).toEqual([])
        expect(await review.selections()).toEqual([])
        await expectNoPublication(t)
      } finally {
        await review.close()
      }
    } finally {
      await t.close()
    }
  })

  it('keeps the legacy template list and load for a sibling when a reviewed command names it', async () => {
    const t = await setup([], {
      text: 'The courtyard team was welcoming and our room was quiet.',
      languageCode: 'en-Latn',
      rating: 5,
    })
    try {
      const sibling = await seedSibling(t)
      const baseline = web(t, '')
      const pilot = web(t, t.f.org + ':' + t.f.property)
      try {
        const request = {
          reviewId: sibling.review,
          targetLanguage: { kind: 'property_default' },
        } as const
        const existing = await baseline.reply.listTemplates(request, sibling.actor)
        const recommended = existing.recommendedTemplateId
        expect(recommended).toMatch(/^builtin:/u)
        if (!recommended) throw new Error('Missing legacy template recommendation')
        expect(existing.groups[0]?.templates).toContainEqual(
          expect.objectContaining({ id: recommended }),
        )
        const asked = await t.read()
        if (!pilot.drafts)
          throw new Error('The active pair has no reviewed draft service')
        const forged = {
          ...asked,
          propertyId: sibling.property,
          reviewId: sibling.review,
          replyInputVersion: sibling.replyInputVersion,
        }
        expect(await pilot.drafts.ordinary(forged, sibling.actor)).toMatchObject({
          status: 'unavailable',
        })
        expect(await pilot.reply.listTemplates(request, sibling.actor)).toEqual(existing)
        const loaded = await pilot.reply.loadTemplate(
          { ...request, ref: recommended, expectedReply: null },
          sibling.actor,
        )
        expect(loaded).toMatchObject({ status: 'draft', templateRef: recommended })
        expect(loaded.text).toMatch(/^(?:Hi|Hello|Dear)\b/u)
        expect(loaded.acknowledgement).toBeUndefined()
        expect(pilot.jobs).toEqual([])
        expect(t.sent).toEqual([])
        expect(
          await t.db
            .select()
            .from(aiOperations)
            .where(eq(aiOperations.propertyId, sibling.property)),
        ).toEqual([])
      } finally {
        pilot.close()
        baseline.close()
      }
    } finally {
      await t.close()
    }
  })
})
