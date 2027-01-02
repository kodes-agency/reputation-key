import { describe, expect, it } from 'vitest'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { inboxRowView } from './inbox-list-row-view'

const item = {
  sourceType: 'review',
  status: 'open',
  reviewerName: 'Grace Hopper',
  sourceDate: new Date('2026-09-14T10:00:00Z'),
  createdAt: new Date('2026-09-14T11:00:00Z'),
  snippet: 'A thoughtful review',
  contentAvailability: 'text',
  assignedTo: 'viewer',
  isEscalated: true,
  escalationResolvedAt: null,
  attention: 'urgent',
  replyState: {
    status: 'pending_approval',
    publicationState: null,
    publicationLastErrorClass: null,
    updatedAt: new Date('2026-09-14T10:00:00Z'),
  },
} as unknown as InboxItem

describe('inboxRowView', () => {
  it('marks a completed report Replied even without a visible internal reply', () => {
    const view = inboxRowView(
      { ...item, status: 'closed', replyState: null },
      {
        assignmentOptions: [],
        viewedUpTo: null,
        finding: true,
      },
    )
    expect(view.signals).toContain('Replied')
    expect(view.accessibleName).toContain('Replied')
  })
  it('orders accessible signals and resolves the owner without ids', () => {
    const view = inboxRowView(item, {
      currentUser: { id: 'viewer', name: 'Grace Hopper' },
      assignmentOptions: [],
      viewedUpTo: new Date('2026-09-14T09:00:00Z'),
      now: new Date('2026-09-14T12:00:00Z'),
    })
    expect(view.accessibleName).toBe(
      'Open review from Grace Hopper, Awaiting approval, Escalated, Urgent, new',
    )
    expect(view.owner).toEqual({ label: 'You', initials: 'GH', isAssigned: true })
    expect(view.age).toBe('2h')
  })

  it('uses governed fallback copy and no new marker on first visit', () => {
    const view = inboxRowView(
      { ...item, snippet: null, contentAvailability: 'rating_only' },
      { assignmentOptions: [], viewedUpTo: null },
    )
    expect(view.content).toBe('Rating only — the guest left no text')
    expect(view.isNew).toBe(false)
  })

  describe('a row without content', () => {
    const view = (over: Partial<InboxItem>) =>
      inboxRowView(
        {
          ...item,
          reviewerName: null,
          snippet: null,
          contentAvailability: 'unavailable',
          attention: null,
          isEscalated: false,
          replyState: null,
          ...over,
        },
        { assignmentOptions: [], viewedUpTo: null },
      )

    it.each([
      ['gone_from_google', 'This review is no longer on Google'],
      ['copy_expired', 'Our saved copy of this review has expired'],
      [null, 'Review text is not available'],
      [undefined, 'Review text is not available'],
    ] as const)('says why the text of a review is missing: %s', (reason, sentence) => {
      const row = view({ unavailableReason: reason })

      expect(row.content).toBe(sentence)
      expect(row.name).toBe('Review')
      expect(row.accessibleName).toBe('Open review from Review')
    })

    it('treats a text of spaces like a missing one', () => {
      const row = view({ snippet: '  ', contentAvailability: 'text' })

      expect(row.content).toBe('Review text is not available')
      expect(row.name).toBe('Review')
    })

    it('keeps the name of a guest it still knows', () => {
      expect(view({ reviewerName: 'Grace Hopper' }).name).toBe('Grace Hopper')
    })

    it('leaves a rating-only review without a name Anonymous', () => {
      const row = view({ rating: 4, contentAvailability: 'rating_only' })

      expect(row.content).toBe('Rating only — the guest left no text')
      expect(row.name).toBe('Anonymous')
    })

    it('names the missing text of private feedback and keeps its name', () => {
      const row = view({ sourceType: 'feedback' })

      expect(row.content).toBe('The feedback text is not available')
      expect(row.name).toBe('Guest feedback')
    })
  })

  it('marks the row urgent exactly when it prints the Urgent signal', () => {
    const urgent = inboxRowView(item, { assignmentOptions: [], viewedUpTo: null })
    expect(urgent.isUrgent).toBe(true)
    expect(urgent.signals).toContain('Urgent')

    for (const attention of ['high', 'medium', 'low', null, undefined] as const) {
      const view = inboxRowView(
        { ...item, attention },
        { assignmentOptions: [], viewedUpTo: null },
      )
      expect(view.isUrgent).toBe(false)
      expect(view.signals).not.toContain('Urgent')
    }
  })

  it("reads the effective level: a person's over the suggestion, Medium and Low silent", () => {
    const view = (over: Partial<InboxItem>) =>
      inboxRowView(
        { ...item, isEscalated: false, ...over },
        {
          assignmentOptions: [],
          viewedUpTo: null,
        },
      )

    // A manager's Low over the AI's Urgent: no red, and nothing printed.
    expect(view({ managerPriority: 'low' })).toMatchObject({ isUrgent: false })
    expect(view({ managerPriority: 'low' }).signals).toEqual(['Awaiting approval'])
    // A manager's Urgent on feedback, which has no suggestion of its own.
    expect(
      view({ sourceType: 'feedback', attention: null, managerPriority: 'urgent' }),
    ).toMatchObject({ isUrgent: true })
    // High prints its words; the list does not tell set from suggested.
    expect(view({ attention: 'high' }).signals).toContain('High priority')
    expect(view({ attention: null, managerPriority: 'high' }).accessibleName).toBe(
      'Open review from Grace Hopper, Awaiting approval, High priority',
    )
    expect(view({ attention: null, managerPriority: 'medium' }).signals).toEqual([
      'Awaiting approval',
    ])
  })
})

describe('a closed row', () => {
  const now = new Date('2027-01-02T12:00:00Z')
  const closed = {
    ...item,
    status: 'closed',
    isEscalated: false,
    replyState: null,
    firstReplyPublishedAt: new Date('2026-12-03T12:00:00Z'),
  } as InboxItem

  const view = (over: Partial<InboxItem> = {}, finding = false) =>
    inboxRowView(
      { ...closed, ...over },
      { assignmentOptions: [], viewedUpTo: null, finding, now },
    )

  it.each(['urgent', 'high'] as const)('drops a stale %s priority mark', (level) => {
    const row = view({ managerPriority: level })

    expect(row.isUrgent).toBe(false)
    expect(row.signals).toEqual(['Replied Dec 3'])
    expect(row.accessibleName).toBe('Open review from Grace Hopper, Replied Dec 3')
  })

  it('keeps an escalation that is still unresolved', () => {
    expect(view({ isEscalated: true }).signals).toEqual(['Replied Dec 3', 'Escalated'])
    expect(view({ isEscalated: true, escalationResolvedAt: now }).signals).toEqual([
      'Replied Dec 3',
    ])
  })

  it('dates a reply by day, then by month and year, never by age', () => {
    const repliedAt = (iso: string) =>
      view({ firstReplyPublishedAt: new Date(iso) }).signals

    expect(repliedAt('2026-12-31T12:00:00Z')).toEqual(['Replied Dec 31'])
    expect(repliedAt('2025-11-20T12:00:00Z')).toEqual(['Replied Nov 2025'])
  })

  it('says nothing about a reply it has no date for', () => {
    expect(view({ firstReplyPublishedAt: null }).signals).toEqual([])
    expect(view({ sourceType: 'feedback' }).signals).toEqual([])
  })

  it('lets the state of the reply win over its date', () => {
    expect(view({ replyState: item.replyState }).signals).toEqual(['Awaiting approval'])
  })

  it('reads Replied in the finding view whatever the reply state says', () => {
    expect(view({ replyState: item.replyState }, true).signals).toEqual(['Replied Dec 3'])
    expect(view({ firstReplyPublishedAt: null }, true).signals).toEqual(['Replied'])
  })

  it('leaves an open row as it was', () => {
    const row = view({ status: 'open' })

    expect(row.isUrgent).toBe(true)
    expect(row.signals).toEqual(['Urgent'])
  })
})
