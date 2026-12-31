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
    // High prints its word; the list does not tell set from suggested.
    expect(view({ attention: 'high' }).signals).toContain('High')
    expect(view({ attention: null, managerPriority: 'high' }).accessibleName).toBe(
      'Open review from Grace Hopper, Awaiting approval, High',
    )
    expect(view({ attention: null, managerPriority: 'medium' }).signals).toEqual([
      'Awaiting approval',
    ])
  })
})
