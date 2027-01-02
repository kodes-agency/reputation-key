import { describe, expect, it } from 'vitest'
import { reviewId, userId } from '#/shared/domain/ids'
import {
  INBOX_QUEUES,
  queueToFilters,
  showsEveryAge,
  type InboxQueue,
} from './inbox-queues.contracts'

const VIEWER = userId('user-1')
const AWAITING = reviewId('10000000-0000-4000-8000-000000000001')
const WAITING = reviewId('10000000-0000-4000-8000-000000000002')

const managerContext = {
  viewerId: VIEWER,
  canManageReplies: true,
  replyStages: { awaiting: [AWAITING], waiting: [WAITING] },
} as const

const withoutReplyStages = {
  viewerId: VIEWER,
  canManageReplies: false,
  replyStages: { awaiting: [], waiting: [] },
} as const

describe('queueToFilters', () => {
  it('defines the complete queue vocabulary', () => {
    expect(INBOX_QUEUES).toEqual([
      'reply',
      'approval',
      'waiting',
      'older',
      'replied',
      'feedback',
      'handled',
      'escalated',
      'mine',
      'closed',
      'open',
    ])
  })

  it.each<readonly [InboxQueue, object]>([
    [
      'reply',
      {
        status: 'open',
        sourceType: 'review',
        replyStage: { match: 'exclude', reviewIds: [AWAITING, WAITING] },
        olderReviews: 'exclude',
      },
    ],
    [
      'approval',
      {
        status: 'open',
        sourceType: 'review',
        replyStage: { match: 'include', reviewIds: [AWAITING] },
      },
    ],
    [
      'waiting',
      {
        status: 'open',
        sourceType: 'review',
        replyStage: { match: 'include', reviewIds: [WAITING] },
      },
    ],
    // What Needs reply held before the two were split: same stages, the other half.
    [
      'older',
      {
        status: 'open',
        sourceType: 'review',
        replyStage: { match: 'exclude', reviewIds: [AWAITING, WAITING] },
        olderReviews: 'only',
      },
    ],
    // The closed folders hold every closed item of their kind, including the
    // rare close that is not a reply or a handling (ADR 0057, amended 2026-10-28).
    ['replied', { status: 'closed', sourceType: 'review' }],
    ['feedback', { status: 'open', sourceType: 'feedback' }],
    ['handled', { status: 'closed', sourceType: 'feedback' }],
    ['escalated', { isEscalated: true }],
    // Somebody chose to hand these over, so their age does not matter.
    ['mine', { status: 'open', assignedTo: VIEWER }],
    ['closed', { status: 'closed' }],
    ['open', { status: 'open', olderReviews: 'exclude' }],
  ])('maps %s to its authoritative list predicates', (queue, expected) => {
    expect(queueToFilters(queue, managerContext)).toEqual(expected)
  })

  it('reads reply as every open Review when reply stages are unavailable', () => {
    // The rail's one reply row is then labelled "Open": no stage decides it.
    expect(queueToFilters('reply', withoutReplyStages)).toEqual({
      status: 'open',
      sourceType: 'review',
      olderReviews: 'exclude',
    })
    expect(queueToFilters('older', withoutReplyStages)).toEqual({
      status: 'open',
      sourceType: 'review',
      olderReviews: 'only',
    })
  })

  it.each<InboxQueue>(['approval', 'waiting'])(
    'refuses %s without reply stages',
    (queue) => {
      expect(() => queueToFilters(queue, withoutReplyStages)).toThrowError(
        expect.objectContaining({ _tag: 'InboxError', code: 'forbidden' }),
      )
    },
  )

  it.each<InboxQueue>([
    'older',
    'replied',
    'handled',
    'feedback',
    'escalated',
    'mine',
    'open',
  ])('does not need reply stages to read %s', (queue) => {
    expect(() => queueToFilters(queue, withoutReplyStages)).not.toThrow()
  })
})

describe('showsEveryAge', () => {
  const DAY = new Date('2026-06-13T00:00:00Z')

  it.each([
    ['open', { from: DAY }, true],
    ['open', { to: DAY }, true],
    ['open', { issue: 'issue-1' }, true],
    // The browser asks with the days of the address, the server with their moments.
    ['open', { from: '2026-06-13', to: '2026-09-10' }, true],
    ['open', {}, false],
    ['open', { from: undefined, to: undefined, issue: undefined }, false],
    // Together these two hold all reviews of a period, so they always split.
    ['reply', { from: DAY, to: DAY, issue: 'issue-1' }, false],
    ['older', { from: DAY, to: DAY, issue: 'issue-1' }, false],
    ['mine', { from: DAY }, false],
    [undefined, { from: DAY }, false],
  ] as const)('of %s narrowed to %o is %s', (queue, named, expected) => {
    expect(showsEveryAge(queue, named)).toBe(expected)
  })
})
