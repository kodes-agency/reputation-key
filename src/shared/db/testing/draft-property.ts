import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  googleConnections,
  properties,
  propertyReplyVoices,
  replyVoiceDetails,
  replyScenarioVoices,
  reviewSourceContents as contents,
} from '#/shared/db/schema'
import type { AiOperationFixture } from './ai-operation-fixture'

/** One synthetic managed property with a disputed charge, an
 * independently verified desk contact, and a manager signature. */
export async function connectDraftProperty(
  input: {
    db: Database
    fixture: AiOperationFixture
    org: string
    property: string
    actor: string
    review: string
    start: number
    nowDate: () => Date
  },
  source: { text: string; languageCode: string | null; rating?: number },
) {
  const {
    db,
    fixture,
    org: organizationId,
    property: propertyId,
    actor: userId,
    review: reviewId,
    start,
    nowDate: clock,
  } = input
  const scope = { organizationId, propertyId }
  const googleConnectionId = randomUUID(),
    signer = randomUUID(),
    contact = randomUUID()
  const disconnect = async () => {
    await db
      .update(contents)
      .set({ googleConnectionId: null })
      .where(eq(contents.reviewId, reviewId))
    await db
      .update(properties)
      .set({ googleConnectionId: null })
      .where(eq(properties.id, propertyId))
    await db.delete(googleConnections).where(eq(googleConnections.id, googleConnectionId))
    await db
      .delete(replyScenarioVoices)
      .where(eq(replyScenarioVoices.propertyId, propertyId))
    await db.delete(replyVoiceDetails).where(eq(replyVoiceDetails.propertyId, propertyId))
    await db
      .delete(propertyReplyVoices)
      .where(eq(propertyReplyVoices.propertyId, propertyId))
    await fixture.remove()
  }
  try {
    await db.insert(googleConnections).values({
      id: googleConnectionId,
      organizationId,
      googleSubject: randomUUID(),
      encryptedAccessToken: 'synthetic',
      encryptedRefreshToken: 'synthetic',
      tokenExpiresAt: new Date(start + 3_600_000),
      scopes: [],
      connectedBy: userId,
    })
    await db
      .update(properties)
      .set({ googleConnectionId })
      .where(eq(properties.id, propertyId))
    const [bound] = await db
      .update(contents)
      .set({
        googleConnectionId,
        rating: source.rating ?? 5,
        text: source.text,
        languageCode: source.languageCode,
      })
      .where(eq(contents.reviewId, reviewId))
      .returning({ replyInputVersion: contents.replyInputVersion })
    if (!bound?.replyInputVersion) throw new Error('Missing reply input on connection')
    await db.insert(propertyReplyVoices).values({ ...scope, updatedBy: userId })
    const detail = { ...scope, revision: 1, confirmedBy: userId, confirmedAt: clock() }
    await db.insert(replyVoiceDetails).values([
      {
        ...detail,
        id: signer,
        kind: 'signer',
        label: 'Manager',
        forms: { all: { name: 'Marta Blake', title: 'General Manager' } },
      },
      {
        ...detail,
        id: contact,
        kind: 'contact',
        label: 'Desk',
        forms: { all: 'desk@example.test' },
      },
    ])
    await db.insert(replyScenarioVoices).values({
      ...scope,
      scenario: 'money',
      topic: 'base',
      language: 'all',
      contactId: contact,
      signerId: signer,
      settings: {
        register: 'formal',
        opening: 'regret',
        detail: 'specific',
        length: { min: 15, max: 40 },
        variety: true,
        closing: { action: 'omit' },
        greeting: { action: 'omit' },
        useFirstName: false,
      },
    })

    return {
      googleConnectionId,
      signer,
      contact,
      disconnect,
      replyInputVersion: bound.replyInputVersion,
    }
  } catch (error) {
    await disconnect()
    throw error
  }
}
