import { randomUUID } from 'node:crypto'
import { it, expect, vi } from 'vitest'
import {
  makeReply,
  depsWith,
  MANAGER_CTX,
  REVIEW_ID,
  REPLY_ID,
} from './reply-operations.test-fixtures'
import {
  submitReply,
  approveReply,
  retryPublish,
  editPublishedReply,
  draftReply,
} from './reply-operations.server'
import {
  draftCommandDto,
  editCommandDto,
  submitReplyDto,
  approveReplyDto,
  retryReplyDto,
} from '../server/reply-read'

const input = {
  reviewId: REVIEW_ID,
  expectedReply: { id: REPLY_ID, stateRevision: 7 },
  expectedInputVersion: randomUUID(),
}
const stale = { code: 'invalid_transition', message: 'Reply status changed concurrently' }
const depsFor = (
  status: 'draft' | 'pending_approval' | 'publish_failed' | 'published',
  stateRevision = 7,
) => depsWith(makeReply({ status, stateRevision }), {}, { reviewedPublication: true })
it.each([submitReply, approveReply, retryPublish])(
  'checks access then exact id and revision before status eligibility',
  async (useCase) => {
    const deps = depsFor('draft', 8)
    for (const change of [
      {},
      { expectedReply: undefined },
      {
        expectedReply: { id: REPLY_ID, stateRevision: 8 },
        expectedInputVersion: undefined,
      },
    ])
      await expect(
        useCase(deps)({ ...input, ...change }, MANAGER_CTX),
      ).rejects.toMatchObject(stale)
    expect(deps.outbox.facts).toHaveLength(0)
    expect(deps.queue.addPublishJob).not.toHaveBeenCalled()
  },
)

it('forwards only the held input and pair into the locked write separately from the lifecycle event', async () => {
  const deps = depsFor('draft')
  const submit = vi.spyOn(deps.commandStore, 'submitReply')
  await submitReply(deps)(input, MANAGER_CTX)
  const args = submit.mock.calls[0]!
  expect(args[5]).toEqual({
    actor: MANAGER_CTX,
    expectedInputVersion: input.expectedInputVersion,
    expectedReply: input.expectedReply,
  })
  expect(JSON.stringify(args[2])).not.toContain(input.expectedInputVersion)
})
it('refuses old text mutations and a publication edit without the displayed cycle at cutover', async () => {
  const deps = depsFor('published')
  for (const command of [editPublishedReply, draftReply])
    await expect(
      command(deps)({ reviewId: REVIEW_ID, text: 'Other words' }, MANAGER_CTX),
    ).rejects.toMatchObject({ code: 'invalid_transition' })
  expect(deps.queue.addPublishJob).not.toHaveBeenCalled()
})
it('keeps strict variants separate, including nested fields and zero cycles', () => {
  for (const dto of [submitReplyDto, approveReplyDto, retryReplyDto]) {
    expect(dto.parse(input)).toEqual(input)
    expect(dto.safeParse({ ...input, expectedInputVersion: null }).success).toBe(false)
    expect(
      dto.safeParse({
        ...input,
        expectedReply: { ...input.expectedReply, origin: 'manual' },
      }).success,
    ).toBe(false)
    expect(dto.safeParse({ ...input, expectedInputVersion: 'missing' }).success).toBe(
      false,
    )
  }
  const edit = {
    kind: 'preview_edit',
    ...input,
    observedCycle: 0,
    text: 'Here is my edit.',
  }
  expect(editCommandDto.parse(edit)).toEqual(edit)
  expect(editCommandDto.safeParse({ ...edit, removals: [] }).success).toBe(false)
  expect(draftCommandDto.safeParse(edit).success).toBe(false)
  const commit = { ...edit, kind: 'edit_text', removals: [], reviewedResult: edit.text }
  expect(editCommandDto.parse(commit)).toEqual(commit)
  expect(editCommandDto.safeParse({ ...edit, expectedRemovalRevision: 7 }).success).toBe(
    false,
  )
  for (const command of [commit, { reviewId: edit.reviewId, text: edit.text }]) {
    const restore = { ...command, expectedRemovalRevision: 7 }
    expect(editCommandDto.parse(restore)).toEqual(restore)
    expect(draftCommandDto.safeParse(restore).success).toBe(false)
    for (const invalid of [0, -1, 1.5, '7', null])
      expect(
        editCommandDto.safeParse({ ...command, expectedRemovalRevision: invalid })
          .success,
      ).toBe(false)
  }
  expect(editCommandDto.safeParse({ ...commit, observedCycle: -1 }).success).toBe(false)
  expect(
    draftCommandDto.safeParse({ ...input, text: edit.text, kind: 'accept_provider' })
      .success,
  ).toBe(false)
})
