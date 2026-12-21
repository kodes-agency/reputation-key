import { randomUUID, randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { vi } from 'vitest'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { installAiOperationFixture } from '#/shared/db/testing/ai-operation-fixture'
import { replies } from '#/shared/db/schema/review.schema'
import { replyLocalSelections } from '#/shared/db/schema/reply-local-selections.schema'
import { propertyReplyVoices } from '#/shared/db/schema/reply-library.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import {
  replyVoiceDetails,
  replyScenarioVoices,
  replyLibraryRotation,
} from '#/shared/db/schema/reply-scenario-voice.schema'
import { organizationId, propertyId, userId, reviewId } from '#/shared/domain/ids'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import { createDraftDelivery } from './draft-delivery.server'
import { createDraftingInputs } from './drafting-inputs.server'
import { createReplyEditorRead } from './reply-editor-inputs.server'
import type { DraftDeliveryCommand } from './reply-delivery.contracts'

vi.mock(import('#/shared/reply-library/local-reply-catalogue'), async (load) => {
  const real = await load()
  return {
    ...real,
    LOCAL_REPLY_CATALOGUE: JSON.parse(
      JSON.stringify(real.LOCAL_REPLY_CATALOGUE),
      (key, value: unknown) =>
        key === 'review' && value === 'provisional' ? 'approved' : value,
    ),
  }
})
export async function setup() {
  const held = await holdTransaction()
  const { db } = held
  try {
    const org = organizationId(randomUUID()),
      property = propertyId(randomUUID()),
      actor = userId(randomUUID())
    const ctx = { organizationId: org, userId: actor, role: 'AccountAdmin' } as const
    const now = Date.now()
    const clock = vi.fn(() => new Date(now))
    const fixture = await installAiOperationFixture({
      db,
      organizationId: org,
      propertyId: property,
      actorUserId: actor,
      now: clock(),
    })
    const review = reviewId(await fixture.seedReview())
    const keys = {
      hmacKeys: 'k1:' + randomBytes(32).toString('hex'),
      sealKeys: 's1:' + randomBytes(32).toString('hex'),
      now: clock,
    }
    const authority = {
      authorize: vi.fn(async () => true),
      readBrand: vi.fn(async () => null),
      confirmationKey: randomBytes(32),
    }
    const initial = {
      authorizationLineageId: randomUUID(),
      replyDraftingEpoch: 1,
      authorizedSourceEpoch: 1,
    }
    const grant = vi.fn(async (): Promise<typeof initial | null> => initial)
    const clear = vi.fn(async () => true)
    const classifier = vi.fn(async () => true)
    const services = () => ({
      db,
      idGen: randomUUID,
      clock,
      authority,
      credentials: createReplyWebCredentials(keys),
      drafting: { grant, clear, classifier },
    })
    const first = services()
    const a = createDraftDelivery(first),
      b = createDraftDelivery(services())
    const readEditor = createReplyEditorRead(first)
    const checkOffer = createDraftingInputs(first).checkFallback
    const source = async (patch: Partial<typeof contents.$inferInsert> = {}) => {
      const [row] = await db
        .update(contents)
        .set({ rating: 5, ...patch })
        .where(eq(contents.reviewId, review))
        .returning()
      return {
        reviewId: review,
        propertyId: property,
        replyInputVersion: row!.replyInputVersion!,
      }
    }
    const base = await source()
    const versions = async (target: typeof base) => {
      const { voiceVersion, profileVersion, catalogueVersion } = await readEditor(
        { ...target, expectedReply: null, observedCycle: null },
        ctx,
      )
      return { voiceVersion, profileVersion, catalogueVersion }
    }
    const initialRequest = {
      ...base,
      expectedReply: null,
      target: { kind: 'explicit', tag: 'es-Latn' },
      requestKey: randomUUID(),
      preparation: 'explicit',
    } as const
    const preview = async (
      options: Partial<Parameters<typeof a.localPreview>[0]> = {},
    ) => {
      const request = { ...initialRequest, ...options }
      const p = await a.localPreview(request, ctx)
      if (p.status !== 'local_preview')
        throw Error('preview unavailable ' + JSON.stringify(p))
      return {
        p,
        accept: {
          ...base,
          expectedReply: request.expectedReply,
          requestKey: request.requestKey,
          kind: 'accept_local',
          text: p.text,
          credential: p.credential,
        } as const,
      }
    }
    const read = async () =>
      (await db.select().from(replies).where(eq(replies.reviewId, review)))[0]
    const selections = () =>
      db
        .select()
        .from(replyLocalSelections)
        .where(eq(replyLocalSelections.reviewId, review))
    const orders = () =>
      db
        .select()
        .from(replyLibraryRotation)
        .where(eq(replyLibraryRotation.propertyId, property))
    const manual = (
      text: string,
      expectedReply: { id: string; stateRevision: number } | null = null,
      replyLanguageTag: string | null = null,
    ) => ({ kind: 'text', ...base, text, expectedReply, replyLanguageTag }) as const
    const perform = async (command: DraftDeliveryCommand) => {
      const result = await b.command(command, ctx)
      if (result.status !== 'saved') throw Error('expected a saved reply')
      return {
        ...result,
        expectedReply: { id: result.reply.id, stateRevision: result.reply.stateRevision },
      }
    }
    const setSigner = async () => {
      await db
        .insert(propertyReplyVoices)
        .values({ organizationId: org, propertyId: property, updatedBy: actor })
      const id = randomUUID()
      await db.insert(replyVoiceDetails).values({
        id,
        organizationId: org,
        propertyId: property,
        kind: 'signer',
        revision: 1,
        label: 'Manager',
        forms: { all: { name: 'Maya', title: 'General Manager' } },
        confirmedBy: actor,
        confirmedAt: clock(),
      })
      await db.insert(replyScenarioVoices).values({
        organizationId: org,
        propertyId: property,
        scenario: 'stars_4_5',
        language: 'all',
        topic: 'base',
        settings: { variety: true },
        signerId: id,
      })
      return id
    }
    return {
      ...held,
      seedOperation: fixture.seedOperation,
      idGen: randomUUID,
      org,
      actor,
      ctx,
      property,
      review,
      clock,
      now,
      initial,
      authority,
      grant,
      clear,
      classifier,
      a,
      b,
      base,
      source,
      preview,
      read,
      selections,
      orders,
      manual,
      perform,
      setSigner,
      initialRequest,
      versions,
      checkOffer,
    }
  } catch (error) {
    await held.rollBack()
    throw error
  }
}
export type Case = Awaited<ReturnType<typeof setup>>
