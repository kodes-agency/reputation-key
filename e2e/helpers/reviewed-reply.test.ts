// The simulated manager's screen for direct reply commands in the workflows.
// What is under test is the discipline, not the wire: a command carries only
// what one read showed and what the last acknowledgement returned, and an
// unusable read can never produce a command.

import type { Page } from '@playwright/test'
import { describe, it, expect, vi } from 'vitest'
import { callServerFn, callServerFnGet } from './server-fn'
import {
  acknowledge,
  draftCommand,
  draftSubmitAndApprove,
  expectStillReviewed,
  reviewedCommand,
  screenFromDetail,
} from './reviewed-reply'

vi.mock('./server-fn', () => ({
  callServerFn: vi.fn(),
  callServerFnGet: vi.fn(),
  callServerFnExpectError: vi.fn(),
}))

const REVIEW = '11111111-1111-4111-8111-111111111111'
const PROPERTY = '22222222-2222-4222-8222-222222222222'
const INPUT = '33333333-3333-4333-8333-333333333333'
const LATER_INPUT = '44444444-4444-4444-8444-444444444444'
const REPLY = '55555555-5555-4555-8555-555555555555'
const OTHER_REPLY = '66666666-6666-4666-8666-666666666666'

const item = { sourceType: 'review', sourceId: REVIEW, propertyId: PROPERTY }
const internalReply = (stateRevision: number, status = 'draft') => ({
  id: REPLY,
  reviewId: REVIEW,
  status,
  source: 'internal',
  stateRevision,
  publicationCycle: 0,
})
const editor = (expectedReply: { id: string; stateRevision: number } | null) => ({
  status: 'current',
  reviewId: REVIEW,
  propertyId: PROPERTY,
  replyInputVersion: INPUT,
  expectedReply,
  observedCycle: expectedReply ? 0 : null,
  propertyDefault: 'en-Latn',
})

describe('screenFromDetail', () => {
  it('reads the compatible v2 profile when no reviewed editor is mounted', () => {
    expect(screenFromDetail({ item, reply: null }, REVIEW)).toEqual({
      profile: 'v2',
      reviewId: REVIEW,
      reply: null,
      status: null,
    })
    expect(
      screenFromDetail({ item, reply: internalReply(4, 'publish_failed') }, REVIEW),
    ).toEqual({
      profile: 'v2',
      reviewId: REVIEW,
      reply: { id: REPLY, stateRevision: 4 },
      status: 'publish_failed',
    })
  })

  it('reads the v3 profile with the guest input the manager was shown', () => {
    expect(
      screenFromDetail(
        {
          item,
          reply: internalReply(2, 'pending_approval'),
          replyInputVersion: INPUT,
          replyEditor: editor({ id: REPLY, stateRevision: 2 }),
        },
        REVIEW,
      ),
    ).toEqual({
      profile: 'v3',
      reviewId: REVIEW,
      propertyId: PROPERTY,
      inputVersion: INPUT,
      languageTag: 'en-Latn',
      reply: { id: REPLY, stateRevision: 2 },
      status: 'pending_approval',
    })
  })

  it('refuses a mounted editor that cannot authorise a command', () => {
    const unavailable = { item, reply: null, replyEditor: { status: 'unavailable' } }
    expect(() => screenFromDetail(unavailable, REVIEW)).toThrow(
      /no usable reviewed input/,
    )
    const noFence = { item, reply: null, replyEditor: editor(null) }
    expect(() => screenFromDetail(noFence, REVIEW)).toThrow(/guest input/)
    const disagree = {
      item,
      reply: internalReply(3),
      replyInputVersion: INPUT,
      replyEditor: editor({ id: REPLY, stateRevision: 2 }),
    }
    expect(() => screenFromDetail(disagree, REVIEW)).toThrow(/reply pair/)
  })

  it('refuses another review and an internal reply without a usable revision', () => {
    expect(() =>
      screenFromDetail({ item: { ...item, sourceId: PROPERTY } }, REVIEW),
    ).toThrow(/another review/)
    expect(() =>
      screenFromDetail(
        { item, reply: { ...internalReply(1), stateRevision: 0 } },
        REVIEW,
      ),
    ).toThrow(/revision/)
  })

  it('treats a reply seen only on Google as no RepKey reply', () => {
    const observed = { kind: 'google_observation', id: 'obs', status: 'published' }
    expect(screenFromDetail({ item, reply: observed }, REVIEW)).toMatchObject({
      reply: null,
      status: null,
    })
  })
})

describe('commands carry the screen and nothing newer', () => {
  const v2 = screenFromDetail({ item, reply: null }, REVIEW)
  const v3 = screenFromDetail(
    { item, reply: null, replyInputVersion: INPUT, replyEditor: editor(null) },
    REVIEW,
  )

  it('drafts against the displayed predecessor in each profile', () => {
    expect(draftCommand(v2, 'Thanks')).toEqual({
      reviewId: REVIEW,
      text: 'Thanks',
      expectedReply: null,
    })
    expect(draftCommand(v3, 'Thanks')).toEqual({
      kind: 'text',
      reviewId: REVIEW,
      propertyId: PROPERTY,
      replyInputVersion: INPUT,
      expectedReply: null,
      text: 'Thanks',
      replyLanguageTag: 'en-Latn',
    })
  })

  it('advances only the reply pair from an acknowledgement', () => {
    const saved = acknowledge(v3, {
      status: 'saved',
      reply: { ...internalReply(1), replyInputVersion: LATER_INPUT },
      predecessor: 'absent',
    })
    expect(saved).toEqual({
      ...v3,
      reply: { id: REPLY, stateRevision: 1 },
      status: 'draft',
    })
    expect(reviewedCommand(saved)).toEqual({
      reviewId: REVIEW,
      expectedReply: { id: REPLY, stateRevision: 1 },
      expectedInputVersion: INPUT,
    })
    const submitted = acknowledge(saved, internalReply(2, 'pending_approval'))
    expect(reviewedCommand(submitted)).toEqual({
      reviewId: REVIEW,
      expectedReply: { id: REPLY, stateRevision: 2 },
      expectedInputVersion: INPUT,
    })
    expect(reviewedCommand(acknowledge(v2, internalReply(1)))).toEqual({
      reviewId: REVIEW,
      expectedReply: { id: REPLY, stateRevision: 1 },
    })
  })

  it('refuses an acknowledgement that does not advance this review’s reply', () => {
    const saved = acknowledge(v2, internalReply(3))
    expect(() => acknowledge(saved, internalReply(3, 'pending_approval'))).toThrow(
      /advance/,
    )
    expect(() => acknowledge(v2, { ...internalReply(1), reviewId: PROPERTY })).toThrow(
      /another review/,
    )
    expect(() => acknowledge(v2, { status: 'saved' })).toThrow(/pair/)
  })

  it('never builds a transition without an acknowledged or displayed pair', () => {
    expect(() => reviewedCommand(v2)).toThrow(/no reply pair/)
    expect(() => reviewedCommand(v3)).toThrow(/no reply pair/)
  })
})

describe('expectStillReviewed', () => {
  const held = acknowledge(
    screenFromDetail(
      { item, reply: null, replyInputVersion: INPUT, replyEditor: editor(null) },
      REVIEW,
    ),
    internalReply(2, 'pending_approval'),
  )
  const seen = (input: string, reply: { id: string; stateRevision: number }) =>
    screenFromDetail(
      {
        item,
        reply: {
          ...internalReply(reply.stateRevision, 'pending_approval'),
          id: reply.id,
        },
        replyInputVersion: input,
        replyEditor: { ...editor(reply), replyInputVersion: input },
      },
      REVIEW,
    )

  it('accepts an approver read of the same reply and guest input', () => {
    expect(() =>
      expectStillReviewed(held, seen(INPUT, { id: REPLY, stateRevision: 2 })),
    ).not.toThrow()
  })

  it('rejects a changed guest input, reply or profile', () => {
    expect(() =>
      expectStillReviewed(held, seen(LATER_INPUT, { id: REPLY, stateRevision: 2 })),
    ).toThrow(/guest input/)
    expect(() =>
      expectStillReviewed(held, seen(INPUT, { id: OTHER_REPLY, stateRevision: 2 })),
    ).toThrow(/reply pair/)
    expect(() =>
      expectStillReviewed(held, {
        profile: 'v2',
        reviewId: REVIEW,
        reply: { id: REPLY, stateRevision: 2 },
        status: 'pending_approval',
      }),
    ).toThrow(/profile/)
  })
})

describe('draftSubmitAndApprove', () => {
  const calls: Array<
    Readonly<{ kind: 'read' | 'command'; name: string; data: unknown }>
  > = []
  const detail = (reply: ReturnType<typeof internalReply> | null, input = INPUT) => ({
    item,
    reply,
    replyInputVersion: input,
    replyEditor: {
      ...editor(reply && { id: REPLY, stateRevision: reply.stateRevision }),
      replyInputVersion: input,
    },
  })

  const script = (reads: unknown[], acks: unknown[]) => {
    calls.length = 0
    vi.mocked(callServerFnGet).mockImplementation(async (_page, fn) => {
      calls.push({ kind: 'read', name: fn.exportName, data: fn.data })
      return reads.shift()
    })
    vi.mocked(callServerFn).mockImplementation(async (_page, fn) => {
      calls.push({ kind: 'command', name: fn.exportName, data: fn.data })
      return acks.shift()
    })
  }
  const page = {} as Page
  const review = { inboxItemId: PROPERTY, reviewId: REVIEW }

  it('reads before the draft and before approval, and no command reads', async () => {
    script(
      [detail(null), detail(internalReply(2, 'pending_approval'))],
      [
        { status: 'saved', reply: internalReply(1), predecessor: 'absent' },
        internalReply(2, 'pending_approval'),
        internalReply(3, 'approved'),
      ],
    )
    const approved = await draftSubmitAndApprove(page, review, 'Thanks')
    expect(calls.map((call) => `${call.kind}:${call.name}`)).toEqual([
      'read:getInboxItemDetailFn',
      'command:draftReplyFn',
      'command:submitReplyFn',
      'read:getInboxItemDetailFn',
      'command:approveReplyFn',
    ])
    expect(calls[2]?.data).toEqual({
      reviewId: REVIEW,
      expectedReply: { id: REPLY, stateRevision: 1 },
      expectedInputVersion: INPUT,
    })
    expect(calls[4]?.data).toEqual({
      reviewId: REVIEW,
      expectedReply: { id: REPLY, stateRevision: 2 },
      expectedInputVersion: INPUT,
    })
    expect(approved).toMatchObject({ status: 'approved', inputVersion: INPUT })
  })

  it('stops before approval when the approver sees another guest input', async () => {
    script(
      [detail(null), detail(internalReply(2, 'pending_approval'), LATER_INPUT)],
      [
        { status: 'saved', reply: internalReply(1), predecessor: 'absent' },
        internalReply(2, 'pending_approval'),
      ],
    )
    await expect(draftSubmitAndApprove(page, review, 'Thanks')).rejects.toThrow(
      /guest input/,
    )
    expect(calls.some((call) => call.name === 'approveReplyFn')).toBe(false)
  })
})
