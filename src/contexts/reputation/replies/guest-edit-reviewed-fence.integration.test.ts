// A guest edit and the replies written before it, with reviewed publication on.
//
// The sibling guest-edit-reply-fence.integration.test.ts keeps the legacy
// controls (reviewed publication off). Here each command sends the reply pair
// and guest input UUID its manager's screen holds, and the real use cases
// compare the pair before command eligibility. Two screens are simulated:
// one still holding what it saw before the edit, one that explicitly read the
// detail after it. Nothing a test does in the background moves a screen.
//
// Everything runs in one transaction that rolls back, under the real source
// trigger (guest-edit-fence.test-fixtures.ts). Jobs, authorized cycles and
// claimed attempts are the witness: no Google send happens without all three.

import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DraftEditMetric } from '#/shared/domain/draft-measurement'
import { contentExpiresAtFromFetch } from '#/shared/domain/source-content-policy'
import { sha256Hex } from '#/shared/domain/sha256'
import { reviewedRemovals } from './reviewed-reply.contracts'
import {
  CHANGED_CONCURRENTLY,
  NOT_A_FAILED_REPLY,
  NOT_AWAITING_APPROVAL,
  reviewedGuestEditFence,
  type ReviewedGuestEditFence,
  type Screen,
} from './guest-edit-fence.test-fixtures'

const APOLOGY = 'We are sorry the room was not clean. Please give us another chance.'
const AFTER_THE_EDIT = 'Thank you for coming back to tell us.'
/** The guest comes back and rewrites the review. */
const GUEST_EDIT = { rating: 3, text: 'The room was billed twice.' } as const

let t: ReviewedGuestEditFence

beforeEach(async () => {
  t = await reviewedGuestEditFence()
})
afterEach(async () => {
  await t?.rollBack()
})

/** A manager writes the reply and submits it: the screen they keep open. */
async function pending(): Promise<Screen> {
  const drafted = await t.manager.save(await t.look(), APOLOGY)
  return t.manager.submit(drafted)
}

/** A confirmed reply whose one attempt failed. The screen read it as failed. */
async function failed(unconfirmed = false): Promise<Screen> {
  await t.manager.approve(await pending())
  const sending = await t.worker.claim(0)
  if (!sending) throw Error('The worker could not claim the approved reply')
  await t.worker.fail(sending, unconfirmed)
  const screen = await t.look()
  expect(await t.f.read()).toMatchObject({
    status: 'publish_failed',
    publicationState: 'terminal',
    publicationLastErrorClass: unconfirmed ? 'ambiguous' : 'retryable',
  })
  return screen
}

const metric = (screen: Screen): DraftEditMetric => ({
  generationId: randomUUID(),
  replyId: screen.expectedReply!.id,
  replyRevision: screen.expectedReply!.stateRevision,
  distance: 4,
})

/** Saves until the reply is at `revision`, as one manager on one screen. */
async function saveUntil(screen: Screen, revision: number): Promise<Screen> {
  let current = screen
  for (let save = 1; (current.expectedReply?.stateRevision ?? 0) < revision; save++)
    current = await t.manager.save(current, `${APOLOGY} Draft ${save}.`)
  expect(current.expectedReply!.stateRevision).toBe(revision)
  return current
}

describe.sequential('a guest edit and the replies written before it (reviewed, PostgreSQL)', () => {
  it('requires a new reviewed confirmation for unchanged words after deletion on Google', async () => {
    const { f, observations } = t
    await t.manager.approve(await pending())
    const sent = await t.worker.claim(0)
    if (!sent) throw Error('The worker could not claim the approved reply')
    const observe = async (observedText: string | null) =>
      observations.record({
        organizationId: f.org,
        propertyId: f.property,
        reviewId: f.review,
        sourceEpoch: 1,
        materialReviewRevision: 1,
        source: 'provider_snapshot',
        observationKey: sha256Hex(randomUUID()),
        readGeneration: await observations.allocateReadGeneration(),
        observedText,
        providerUpdatedAt: observedText ? f.clock() : null,
        observedAt: f.clock(),
        contentExpiresAt: contentExpiresAtFromFetch(f.clock()),
      })
    expect(await observe(APOLOGY)).toMatchObject({ resolution: 'confirmed_on_google' })
    const screen = await t.look()
    const action = {
      kind: 'preview_edit' as const,
      reviewId: f.review,
      expectedReply: screen.expectedReply!,
      expectedInputVersion: screen.expectedInputVersion,
      observedCycle: sent.publicationCycle,
      text: APOLOGY,
    }
    const compare = async (text = APOLOGY) => {
      const { preview, removalRevision } = await f.a.inspectPublishedEdit(
        { ...action, text },
        f.ctx,
      )
      if (preview.status !== 'ready') throw Error('Missing published comparison')
      const reviewed = {
        ...action,
        text,
        ...(removalRevision === undefined
          ? {}
          : { expectedRemovalRevision: removalRevision }),
        kind: 'edit_text' as const,
        removals: reviewedRemovals(preview.groups),
        reviewedResult: preview.resultText,
      }
      const confirm = () =>
        t.manager.editPublished(
          { reviewId: f.review, text: reviewed.reviewedResult, reviewed },
          f.ctx,
        )
      return { unchanged: preview.unchanged, removalRevision, confirm }
    }
    const live = await compare()
    expect(live.unchanged).toBe(true)
    const padded = await compare(`${APOLOGY} \n`)
    expect(await padded.confirm()).toMatchObject({ publicationCycle: 1 })
    expect(padded.unchanged).toBe(true)
    expect(await live.confirm()).toMatchObject({
      publicationState: 'published',
      publicationCycle: 1,
    })
    expect(t.jobs()).toHaveLength(1)

    const changed = await compare(AFTER_THE_EDIT)
    const firstRemoval = await observe(null)
    await expect(live.confirm()).rejects.toMatchObject(CHANGED_CONCURRENTLY)
    await expect(changed.confirm()).rejects.toMatchObject(CHANGED_CONCURRENTLY)
    const previous = await compare(AFTER_THE_EDIT)
    expect(previous.removalRevision).toBe(firstRemoval.observationRevision)
    await observe('A different reply.')
    await expect(previous.confirm()).rejects.toMatchObject({
      code: 'invalid_transition',
      message: expect.stringContaining('A different reply is already on Google'),
    })
    const removed = await observe(null)
    await expect(previous.confirm()).rejects.toMatchObject(CHANGED_CONCURRENTLY)
    expect(removed.resolution).toBe('absent')
    const { unchanged, removalRevision, confirm } = await compare()
    expect(removalRevision).toBe(removed.observationRevision)
    expect(unchanged).toBe(false)
    expect(t.jobs()).toHaveLength(1)
    expect(await confirm()).toMatchObject({
      publicationState: 'authorized',
      publicationCycle: 2,
    })
    await expect(confirm()).rejects.toMatchObject(CHANGED_CONCURRENTLY)
    expect(t.jobs()).toHaveLength(2)
    expect(t.jobs()[1]?.baseObservationRevision).toBe(removed.observationRevision)
    expect(await t.p.cycles()).toMatchObject([
      { publicationCycle: 1 },
      { publicationCycle: 2, reviewedInputVersion: screen.expectedInputVersion },
    ])
    expect(await t.worker.claim(1)).toMatchObject({ text: APOLOGY, publicationCycle: 2 })
  })

  describe('a reply awaiting approval, returned to draft by the edit', () => {
    it('refuses the confirmation still held from before the edit as a concurrent change', async () => {
      const held = await pending()
      const before = await t.witness()

      const edited = await t.guestEdits(GUEST_EDIT)

      expect(edited.replyInputVersion).not.toBe(held.expectedInputVersion)
      expect(await t.f.read()).toMatchObject({
        id: held.expectedReply!.id,
        status: 'draft',
        text: APOLOGY,
        stateRevision: held.expectedReply!.stateRevision + 1,
        submittedInputVersion: null,
      })
      await expect(t.manager.approve(held)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      expect(await t.witness()).toEqual(before)
      expect(before).toMatchObject({ jobs: [], cycles: [], attempts: [] })
    })

    it('refuses a screen that read the new draft because nothing awaits approval', async () => {
      const held = await pending()
      const edited = await t.guestEdits(GUEST_EDIT)

      const current = await t.look()

      expect(current).toEqual({
        expectedReply: {
          id: held.expectedReply!.id,
          stateRevision: held.expectedReply!.stateRevision + 1,
        },
        expectedInputVersion: edited.replyInputVersion,
      })
      await expect(t.manager.approve(current)).rejects.toMatchObject(
        NOT_AWAITING_APPROVAL,
      )
      expect(await t.witness()).toMatchObject({ jobs: [], cycles: [], attempts: [] })
    })

    it('is published once after the manager reviews the edit and submits the reply again', async () => {
      const held = await pending()
      const edited = await t.guestEdits(GUEST_EDIT)
      const current = await t.look()

      // The pair on screen with the guest input from before the edit.
      await expect(
        t.manager.submit({
          ...current,
          expectedInputVersion: held.expectedInputVersion,
        }),
      ).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      const resubmitted = await t.manager.submit(current)
      expect(resubmitted).toEqual({
        expectedReply: {
          id: current.expectedReply!.id,
          stateRevision: current.expectedReply!.stateRevision + 1,
        },
        expectedInputVersion: edited.replyInputVersion,
      })
      expect(await t.f.read()).toMatchObject({
        status: 'pending_approval',
        submittedInputVersion: edited.replyInputVersion,
      })

      const approved = await t.manager.approve(resubmitted)

      expect(t.jobs()).toMatchObject([
        { publicationCycle: 1, materialReviewRevision: edited.revision },
      ])
      expect(await t.p.cycles()).toMatchObject([
        {
          publicationCycle: 1,
          materialReviewRevision: edited.revision,
          reviewedInputVersion: edited.replyInputVersion,
          replyStateRevision: approved.expectedReply!.stateRevision,
        },
      ])
      expect(await t.worker.claim(0)).toMatchObject({ publicationState: 'sending' })
      expect(await t.p.attempts()).toHaveLength(1)
    })
  })

  describe('a reply whose publication failed, returned to draft by the edit', () => {
    it('refuses Try publishing again still held from before the edit as a concurrent change', async () => {
      const held = await failed()
      const before = await t.witness()

      await t.guestEdits(GUEST_EDIT)

      expect(await t.f.read()).toMatchObject({
        status: 'draft',
        text: APOLOGY,
        publicationState: 'cancelled',
        stateRevision: held.expectedReply!.stateRevision + 1,
      })
      await expect(t.manager.retry(held)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      expect(await t.witness()).toEqual(before)
    })

    it('refuses a screen that read the new draft because it is not a failed reply', async () => {
      await failed()
      await t.guestEdits(GUEST_EDIT)
      const before = await t.witness()
      expect(before.attempts).toMatchObject([{ outcome: 'retryable_failure' }])

      await expect(t.manager.retry(await t.look())).rejects.toMatchObject(
        NOT_A_FAILED_REPLY,
      )
      expect(await t.witness()).toEqual(before)
    })

    it('closes an attempt nobody can confirm and refuses both screens a retry', async () => {
      const held = await failed(true)
      const authorized = (await t.witness()).cycles

      await t.guestEdits(GUEST_EDIT)

      expect(await t.p.attempts()).toMatchObject([{ outcome: 'superseded' }])
      const before = await t.witness()
      await expect(t.manager.retry(held)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      await expect(t.manager.retry(await t.look())).rejects.toMatchObject(
        NOT_A_FAILED_REPLY,
      )
      expect(await t.witness()).toEqual(before)
      expect(before.cycles).toEqual(authorized)
      expect(before.jobs).toHaveLength(1)
    })

    it('is published again only through a new submission and a new approval', async () => {
      const held = await failed()
      const edited = await t.guestEdits(GUEST_EDIT)

      const saved = await t.manager.save(await t.look(), AFTER_THE_EDIT)
      await t.manager.approve(await t.manager.submit(saved))
      expect(await t.worker.claim(1)).toMatchObject({ text: AFTER_THE_EDIT })

      expect(await t.p.cycles()).toMatchObject([
        {
          publicationCycle: 1,
          materialReviewRevision: 1,
          reviewedInputVersion: held.expectedInputVersion,
        },
        {
          publicationCycle: 2,
          materialReviewRevision: edited.revision,
          reviewedInputVersion: edited.replyInputVersion,
        },
      ])
      expect(await t.p.attempts()).toMatchObject([
        { publicationCycle: 1, outcome: 'retryable_failure' },
        { publicationCycle: 2 },
      ])
    })
  })

  describe('screens left behind by another save, a recreated reply or a restatement', () => {
    it.each([
      ['without a measurement', false],
      ['with a measurement', true],
    ] as const)(
      'refuses a submission of a replaced revision and of a recreated draft %s',
      async (_how, measured) => {
        const send = (screen: Screen) =>
          t.manager.submit(screen, measured ? metric(screen) : undefined)
        const a = await saveUntil(await t.look(), 7)
        // Another screen replaces revision 7 with 8 before A submits.
        const b = await t.manager.save(await t.look(), 'Screen B wording.')
        expect(b.expectedReply).toEqual({ ...a.expectedReply, stateRevision: 8 })
        await expect(send(a)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

        // B deletes the draft and a new one reaches revision 7 under a new id.
        await t.manager.delete(b)
        const recreated = await saveUntil(await t.look(), 7)
        expect(recreated.expectedReply!.id).not.toBe(a.expectedReply!.id)
        await expect(send(a)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

        // A loads, and another write lands before A submits.
        const loaded = await t.look()
        await t.manager.save(await t.look(), 'Screen B again.')
        await expect(send(loaded)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

        expect(await t.f.read()).toMatchObject({
          status: 'draft',
          submittedInputVersion: null,
        })
        expect(
          await t.measurementLinks([a.expectedReply!.id, recreated.expectedReply!.id]),
        ).toBe(0)
        expect(await t.witness()).toMatchObject({ jobs: [], cycles: [], attempts: [] })

        // A's own final save: submitted with that save's acknowledgement.
        const final = await t.manager.save(await t.look(), APOLOGY)
        const submitted = await t.manager.submit(final)
        expect(submitted.expectedReply!.stateRevision).toBe(
          final.expectedReply!.stateRevision + 1,
        )
        expect(await t.f.read()).toMatchObject({
          status: 'pending_approval',
          submittedInputVersion: final.expectedInputVersion,
        })
      },
    )

    it('refuses a confirmation held on a pair another screen already confirmed', async () => {
      const held = await pending()
      const other = await t.look()
      expect(other).toEqual(held)

      const approved = await t.manager.approve(other)

      await expect(t.manager.approve(held)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      expect(approved.expectedReply!.stateRevision).toBe(
        held.expectedReply!.stateRevision + 1,
      )
      expect(t.jobs()).toHaveLength(1)
      expect(await t.p.cycles()).toHaveLength(1)
    })

    it('refuses a retry held on a pair another screen already retried', async () => {
      const held = await failed()
      const other = await t.look()

      await t.manager.retry(other)

      await expect(t.manager.retry(held)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      expect(t.jobs()).toHaveLength(2)
      expect(await t.p.cycles()).toMatchObject([
        { publicationCycle: 1, reviewedInputVersion: held.expectedInputVersion },
        { publicationCycle: 2, reviewedInputVersion: held.expectedInputVersion },
      ])
      expect(await t.p.attempts()).toHaveLength(1)
    })

    it('refuses confirmation when only the guest input changed under an unchanged pair', async () => {
      const held = await pending()
      const stored = await t.f.read()

      const restated = await t.restates(GUEST_EDIT)

      expect(restated).not.toBe(held.expectedInputVersion)
      const current = await t.look()
      expect(current.expectedReply).toEqual(held.expectedReply)
      for (const screen of [held, current])
        await expect(t.manager.approve(screen)).rejects.toMatchObject(
          CHANGED_CONCURRENTLY,
        )
      expect(await t.f.read()).toEqual(stored)
      expect(await t.witness()).toMatchObject({ jobs: [], cycles: [], attempts: [] })
    })

    it('refuses Try publishing again when only the guest input changed under an unchanged pair', async () => {
      const held = await failed()
      const before = await t.witness()

      await t.restates(GUEST_EDIT)

      expect((await t.look()).expectedReply).toEqual(held.expectedReply)
      await expect(t.manager.retry(held)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      expect(await t.witness()).toEqual(before)
    })
  })
})
