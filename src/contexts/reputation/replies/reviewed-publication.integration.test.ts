import { setup, type Case } from './draft-delivery.test-fixtures'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, it, describe, expect } from 'vitest'
import { replyLocalSelections } from '#/shared/db/schema/reply-local-selections.schema'
import { replies } from '#/shared/db/schema/review.schema'
import { replyFromRow } from './reply-mapper.server'
import { publicationFixture } from './reviewed-publication.test-fixtures'
import type { Reply } from '../domain/review-types'
import { draftDeliveryCommandSchema } from './reply-delivery.contracts'

const words = 'Thank you for taking the time to let us know.'
const shown = (reply: Reply) => ({ id: reply.id, stateRevision: reply.stateRevision })
const back = (reply: Reply, expectedInputVersion: string) => ({
  kind: 'return_for_review' as const,
  expectedReply: shown(reply),
  reviewId: reply.reviewId,
  observedCycle: reply.publicationCycle,
  expectedInputVersion,
})
function success(row: Reply | null) {
  if (!row) throw Error('Missing reply acknowledgement')
  return row
}

describe.sequential('the reply and guest input reviewed by this manager', () => {
  let f: Case
  let p: Awaited<ReturnType<typeof publicationFixture>>
  let uuid: string
  beforeEach(async () => {
    f = await setup()
    uuid = f.base.replyInputVersion
    p = await publicationFixture(f.db, f.ctx, f.property, f.review, f)
  })
  afterEach(async () => {
    await f?.rollBack()
  })
  async function draft() {
    await f.perform(f.manual(words))
    return replyFromRow((await f.read())!)
  }
  async function pending() {
    return success(await p.submit(await draft(), uuid))
  }
  async function authorized() {
    return success(await p.approve(await pending(), uuid))
  }
  it('refuses another saved revision, recreated draft or different input and never repairs a caller without proof', async () => {
    const first = await draft()
    await f.perform(f.manual('Thank you for your feedback.', shown(first)))
    expect(await p.submit(first, uuid)).toBeNull()
    await f.db.delete(replies).where(eq(replies.id, first.id))
    const recreated = await draft()
    expect(recreated.stateRevision).toBe(first.stateRevision)
    expect(recreated.id).not.toBe(first.id)
    expect(await p.submit(first, uuid)).toBeNull()
    expect(await p.submit(recreated, randomUUID())).toBeNull()
    const submitted = success(await p.submit(recreated, uuid))
    expect(await f.read()).toMatchObject({
      status: 'pending_approval',
      submittedInputVersion: uuid,
    })
    expect(await p.approve(submitted, randomUUID())).toBeNull()
    expect(await p.cycles()).toHaveLength(0)
    await expect(f.a.command(back(submitted, uuid), f.ctx)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    expect(await p.approve(submitted, uuid)).toMatchObject({ status: 'approved' })
    expect(await f.read()).toMatchObject({ submittedInputVersion: null })
    expect(await p.cycles()).toMatchObject([
      { reviewedInputVersion: uuid, replyStateRevision: submitted.stateRevision + 1 },
    ])
  })
  it('requires an explicit return when the pending proof is missing or outdated, and keeps the text verbatim', async () => {
    const submitted = await pending()
    const next = (await f.source({ rating: 3 })).replyInputVersion
    expect(next).not.toBe(uuid)
    for (const input of [uuid, next]) expect(await p.approve(submitted, input)).toBeNull()
    const cmd = back(submitted, next)
    for (const extra of [
      { text: 'other' },
      { propertyId: f.property },
      { requestKey: randomUUID() },
      { observedCycle: -1 },
    ])
      expect(draftDeliveryCommandSchema.safeParse({ ...cmd, ...extra }).success).toBe(
        false,
      )
    for (const patch of [{ observedCycle: 1 }, { expectedInputVersion: uuid }]) {
      await expect(f.a.command({ ...cmd, ...patch }, f.ctx)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
    }
    const result = await f.a.command(cmd, f.ctx)
    expect(result).toMatchObject({
      status: 'returned',
      reply: {
        text: words,
        status: 'draft',
        publicationState: null,
        stateRevision: submitted.stateRevision + 1,
        replyLanguageTag: null,
      },
    })
    await expect(f.b.command(cmd, f.ctx)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    expect(await p.cycles()).toHaveLength(0)
    const fresh = replyFromRow((await f.read())!)
    const resubmitted = success(await p.submit(fresh, next))
    expect(await p.approve(resubmitted, next)).toMatchObject({ publicationCycle: 1 })
    expect(await p.cycles()).toMatchObject([{ reviewedInputVersion: next }])
  })
  it.each([
    { rating: 4 },
    { reviewerName: 'A different guest' },
    { text: 'The room was billed twice.' },
  ])('prevents a send on an unchanged material revision after %j', async (patch) => {
    const approved = await authorized()
    await f.source(patch)
    expect(await p.claim(approved)).toBeNull()
    expect(await p.claim(approved)).toBeNull()
    expect(await p.attempts()).toHaveLength(0)
    expect(await p.cycles()).toHaveLength(1)
    expect(await f.read()).toMatchObject({
      status: 'draft',
      text: words,
      publicationState: 'cancelled',
      publicationCycle: 1,
    })
  })
  it('retains the settled attempt on return, even after the guest restores the initial words', async () => {
    const sending = success(await p.claim(await authorized()))
    await expect(f.a.command(back(sending, uuid), f.ctx)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    const failed = success(await p.fail(sending))
    const attempts = await p.attempts()
    expect(attempts).toMatchObject([{ outcome: 'retryable_failure' }])
    await f.source({ rating: 3 })
    const next = (await f.source()).replyInputVersion
    expect(await p.retry(failed, next)).toBeNull()
    expect(await p.retry(failed, uuid)).toBeNull()
    expect(await f.b.command(back(failed, next), f.ctx)).toMatchObject({
      status: 'returned',
      reply: { text: words, publicationCycle: 1, publicationState: 'cancelled' },
    })
    expect(await p.cycles()).toHaveLength(1)
    expect(await p.attempts()).toEqual(attempts)
  })
  it('keeps the approved UUID through an actual retry and refuses terminal ambiguity', async () => {
    const sending = success(await p.claim(await authorized()))
    const failed = success(await p.fail(sending))
    const again = success(await p.retry(failed, uuid))
    expect(await p.cycles()).toMatchObject([
      { reviewedInputVersion: uuid },
      { reviewedInputVersion: uuid },
    ])
    const send = success(await p.claim(again))
    const uncertain = success(await p.fail(send, true))
    const next = (await f.source({ rating: 3 })).replyInputVersion
    await expect(f.a.command(back(uncertain, next), f.ctx)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    expect(await p.retry(uncertain, next)).toBeNull()
    expect(await p.attempts()).toHaveLength(2)
  })
  it('retains a stale local selection on the reply, with no active proof after return', async () => {
    const { accept } = await f.preview()
    await f.perform(accept)
    const saved = replyFromRow((await f.read())!)
    const submitted = success(await p.submit(saved, uuid))
    await f.db
      .delete(replyLocalSelections)
      .where(eq(replyLocalSelections.reviewId, f.review))
    expect(await p.approve(submitted, uuid)).toBeNull()
    await f.b.command(back(submitted, uuid), f.ctx)
    const reopened = replyFromRow((await f.read())!)
    await f.perform(f.manual(saved.text, shown(reopened), saved.replyLanguageTag))
    expect(await p.submit(reopened, uuid)).toBeNull()
    expect(await f.read()).toMatchObject({
      originKind: 'local',
      text: saved.text,
      stateRevision: reopened.stateRevision,
    })
    await f.perform(f.manual(words, shown(reopened)))
    expect(await p.submit(replyFromRow((await f.read())!), uuid)).toMatchObject({
      status: 'pending_approval',
    })
  })
})
