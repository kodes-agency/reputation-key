import { expect, it, vi } from 'vitest'
import { propertyId } from '#/shared/domain/ids'
import {
  ADMIN_CTX,
  MANAGER_CTX,
  ORG_ID,
  PROP_ID,
  REPLY_ID,
  REVIEW_ID,
  depsWith,
  makeReply,
  makeReview,
} from './reply-operations.test-fixtures'
import {
  approveReply,
  draftReply,
  retryPublish,
  submitReply,
} from './reply-operations.server'

const screen = {
  reviewId: REVIEW_ID,
  expectedReply: { id: REPLY_ID, stateRevision: 1 },
  expectedInputVersion: 'a47e6f56-a06c-4bdc-83b1-d47a472f845b',
}
const other = propertyId('dceabc40-47d3-4f4f-b97f-65748e21baa9')
const listed = (scope: { organizationId: string; propertyId: string }) =>
  scope.organizationId === ORG_ID && scope.propertyId === PROP_ID
const stale = { code: 'invalid_transition' }

it('uses the stored review property for an ordinary save even if the request names another property', async () => {
  const deps = depsWith(makeReply(), {}, { reviewedPublication: listed })
  const save = draftReply(deps)
  const ordinary = {
    reviewId: REVIEW_ID,
    propertyId: other,
    text: 'Thank you for the note.',
  }
  await expect(save(ordinary, MANAGER_CTX)).rejects.toMatchObject(stale)
  expect(deps.replyRepo.saveDraft).not.toHaveBeenCalled()
  vi.mocked(deps.reviewRepo.findById).mockResolvedValue(makeReview({ propertyId: other }))
  const spoofed = { ...ordinary, propertyId: PROP_ID }
  await expect(save(spoofed, MANAGER_CTX)).resolves.toMatchObject({ text: ordinary.text })
})

it('preserves the unlisted AI binding check and requires reviewed input only on listed submissions', async () => {
  const deps = depsWith(
    makeReply({ aiGenerated: true }),
    {},
    { reviewedPublication: listed },
  )
  const submit = submitReply(deps)
  const write = vi.spyOn(deps.commandStore, 'submitReply')
  const ordinary = { reviewId: REVIEW_ID, expectedReply: screen.expectedReply }
  await expect(submit(ordinary, MANAGER_CTX)).rejects.toMatchObject(stale)
  await submit(screen, MANAGER_CTX)
  expect(write.mock.calls[0]?.[5]).toMatchObject({
    expectedInputVersion: screen.expectedInputVersion,
  })
  expect(deps.aiSuggestedDraftStore?.assertCurrentBinding).not.toHaveBeenCalled()
  vi.mocked(deps.reviewRepo.findById).mockResolvedValue(makeReview({ propertyId: other }))
  await submit(ordinary, MANAGER_CTX)
  expect(write.mock.calls[1]?.[5]).toBeUndefined()
  expect(deps.aiSuggestedDraftStore?.assertCurrentBinding).toHaveBeenCalledOnce()
})

it.each([
  { status: 'draft', command: submitReply },
  { status: 'pending_approval', command: approveReply },
  { status: 'publish_failed', command: retryPublish },
] as const)(
  'refuses a stale $status screen after removal before writing or enqueuing',
  async ({ status, command }) => {
    const deps = depsWith(
      makeReply({
        status,
        publicationState: status === 'publish_failed' ? 'terminal' : null,
      }),
      {},
      { reviewedPublication: () => false },
    )
    await expect(command(deps)(screen, ADMIN_CTX)).rejects.toMatchObject(stale)
    expect(deps.queue.addPublishJob).not.toHaveBeenCalled()
    expect(deps.outbox.facts).toHaveLength(0)
  },
)
