import { describe, expect, it } from 'vitest'
import type { InboxQueueCounts } from '#/contexts/reputation/public-api'
import { resolveReplyStages } from './inbox-queues'
import {
  defaultInboxQueue,
  drawnSections,
  otherKindShortcut,
  railSections,
  resolveInboxQueue,
  type InboxQueueViewer,
} from './inbox-queue-sections'

const MANAGER: InboxQueueViewer = {
  canManageReplies: true,
  canReadReviews: true,
  canReadFeedback: true,
}
const WITHOUT_STAGES: InboxQueueViewer = { ...MANAGER, canManageReplies: false }

const COUNTS: InboxQueueCounts = {
  reply: 12,
  approval: 3,
  waiting: 0,
  older: 0,
  feedback: 5,
  escalated: 2,
  mine: 4,
  open: 24,
  replied: null,
  handled: null,
  closed: null,
  replyStages: true,
}

const labels = (sections: ReturnType<typeof railSections>) =>
  sections.map((section) => [section.heading, section.queues.map((queue) => queue.label)])
const outline = (viewer: InboxQueueViewer) => labels(railSections(viewer))

/** The Reviews section of a manager's rail, Older included. */
const REVIEW_ROWS = [
  'Needs reply',
  'Awaiting approval',
  'Waiting for Google',
  'Older',
  'Replied',
]

describe('railSections', () => {
  it('draws Reviews, Private feedback, then the shared views with no heading', () => {
    expect(outline(MANAGER)).toEqual([
      ['Reviews', REVIEW_ROWS],
      ['Private feedback', ['To handle', 'Handled']],
      [null, ['Mine', 'Escalated', 'All open']],
    ])
  })

  it('keeps the queue keys of every row', () => {
    expect(railSections(MANAGER).flatMap((s) => s.queues.map((q) => q.key))).toEqual([
      'reply',
      'approval',
      'waiting',
      'older',
      'replied',
      'feedback',
      'handled',
      'mine',
      'escalated',
      'open',
    ])
  })

  it('never lists the retired closed key', () => {
    for (const viewer of [MANAGER, WITHOUT_STAGES]) {
      const keys = railSections(viewer).flatMap((s) => s.queues.map((q) => q.key))
      expect(keys).not.toContain('closed')
    }
  })

  it('collapses the stages into one "Open" row keyed reply without reply stages', () => {
    expect(outline(WITHOUT_STAGES)).toEqual([
      ['Reviews', ['Open', 'Older', 'Replied']],
      ['Private feedback', ['To handle', 'Handled']],
      [null, ['Mine', 'Escalated', 'All open']],
    ])
    expect(railSections(WITHOUT_STAGES)[0]?.queues[0]?.key).toBe('reply')
  })

  it('shows a section only for a kind the viewer can read, and All open only with both', () => {
    expect(outline({ ...MANAGER, canReadFeedback: false })).toEqual([
      ['Reviews', REVIEW_ROWS],
      [null, ['Mine', 'Escalated']],
    ])
    expect(outline({ ...MANAGER, canReadReviews: false })).toEqual([
      ['Private feedback', ['To handle', 'Handled']],
      [null, ['Mine', 'Escalated']],
    ])
  })

  it('shows the Private feedback section even when it holds nothing yet', () => {
    // Counts play no part: the section is a promise of where feedback arrives.
    expect(railSections(MANAGER).map((section) => section.id)).toContain('feedback')
  })
})

describe('drawnSections', () => {
  const reviewRows = (...args: Parameters<typeof drawnSections>) =>
    labels(drawnSections(...args))[0]?.[1]
  const withoutOlder = REVIEW_ROWS.filter((label) => label !== 'Older')

  it('leaves Older out while it holds nothing, and until the counts arrive', () => {
    expect(reviewRows(MANAGER, COUNTS, 'reply')).toEqual(withoutOlder)
    expect(reviewRows(MANAGER, undefined, 'reply')).toEqual(withoutOlder)
    expect(reviewRows(WITHOUT_STAGES, COUNTS, 'reply')).toEqual(['Open', 'Replied'])
  })

  it('draws Older while it holds a Review', () => {
    const counts = { ...COUNTS, older: 1 }

    expect(reviewRows(MANAGER, counts, 'reply')).toEqual(REVIEW_ROWS)
    expect(reviewRows(WITHOUT_STAGES, counts, undefined)).toEqual([
      'Open',
      'Older',
      'Replied',
    ])
  })

  it('draws Older while it is the open list, even when it is empty', () => {
    expect(reviewRows(MANAGER, COUNTS, 'older')).toEqual(REVIEW_ROWS)
    expect(reviewRows(MANAGER, undefined, 'older')).toEqual(REVIEW_ROWS)
  })

  it('changes no other section', () => {
    expect(labels(drawnSections(MANAGER, COUNTS, 'reply')).slice(1)).toEqual(
      outline(MANAGER).slice(1),
    )
  })
})

describe('where a viewer lands', () => {
  it('starts on the first row: Needs reply, or "Open" without stages', () => {
    expect(defaultInboxQueue(MANAGER)).toBe('reply')
    expect(defaultInboxQueue(WITHOUT_STAGES)).toBe('reply')
  })

  it('starts on To handle for a viewer who reads feedback only', () => {
    expect(defaultInboxQueue({ ...MANAGER, canReadReviews: false })).toBe('feedback')
  })

  it('keeps a queue the rail lists, and replaces one it does not', () => {
    expect(resolveInboxQueue('approval', MANAGER)).toBe('approval')
    expect(resolveInboxQueue('handled', MANAGER)).toBe('handled')
    // Listed whatever it holds, so an address with it always opens.
    expect(resolveInboxQueue('older', MANAGER)).toBe('older')
    expect(resolveInboxQueue('older', WITHOUT_STAGES)).toBe('older')
    expect(resolveInboxQueue(undefined, MANAGER)).toBe('reply')
    // The stages are unavailable, so their rows and addresses fall back to the one row.
    expect(resolveInboxQueue('approval', WITHOUT_STAGES)).toBe('reply')
    expect(resolveInboxQueue('waiting', WITHOUT_STAGES)).toBe('reply')
    expect(resolveInboxQueue('reply', WITHOUT_STAGES)).toBe('reply')
    expect(resolveInboxQueue('feedback', { ...MANAGER, canReadFeedback: false })).toBe(
      'reply',
    )
  })

  it('reads the retired closed key as Replied', () => {
    expect(resolveInboxQueue('closed', MANAGER)).toBe('replied')
  })
})

describe('otherKindShortcut', () => {
  const shortcut = (queue: Parameters<typeof otherKindShortcut>[0], viewer = MANAGER) =>
    otherKindShortcut(queue, viewer, COUNTS)

  it('offers To handle from every Reviews queue', () => {
    for (const queue of ['reply', 'approval', 'waiting', 'older', 'replied'] as const) {
      const chip = shortcut(queue)
      expect(chip?.item.key).toBe('feedback')
      expect(chip?.item.label).toBe('To handle')
      expect(chip?.count).toBe(5)
    }
  })

  it('offers Needs reply from a feedback queue, and "Open" without reply stages', () => {
    expect(shortcut('feedback')?.item.label).toBe('Needs reply')
    expect(shortcut('handled')?.count).toBe(12)
    expect(shortcut('feedback', WITHOUT_STAGES)?.item.label).toBe('Open')
    expect(shortcut('feedback', WITHOUT_STAGES)?.item.key).toBe('reply')
  })

  it('offers nothing from Mine, Escalated or All open', () => {
    for (const queue of ['mine', 'escalated', 'open'] as const) {
      expect(shortcut(queue)).toBeNull()
    }
  })

  it('offers nothing while the other queue is empty or its count has not arrived', () => {
    expect(otherKindShortcut('reply', MANAGER, { ...COUNTS, feedback: 0 })).toBeNull()
    expect(otherKindShortcut('reply', MANAGER, undefined)).toBeNull()
  })

  it('offers nothing towards a section the viewer cannot see', () => {
    expect(shortcut('reply', { ...MANAGER, canReadFeedback: false })).toBeNull()
    expect(shortcut('feedback', { ...MANAGER, canReadReviews: false })).toBeNull()
  })
})

// The page draws its rail from the server's answer to "are there reply stages
// here?", which the counts carry, and from the browser's own permissions and
// capability set only until that answer arrives. The two can disagree: the
// capability set fails to load (the browser guesses none), or an operator turns
// reply publication off after the page loaded (the browser guesses some).
describe('a rail drawn from the server, not the browser', () => {
  const viewerFor = (counts: InboxQueueCounts | undefined, browserGuess: boolean) => ({
    ...MANAGER,
    canManageReplies: resolveReplyStages(counts, browserGuess),
  })
  const SERVER_HAS_STAGES = COUNTS
  const SERVER_HAS_NONE: InboxQueueCounts = {
    ...COUNTS,
    reply: 24,
    approval: null,
    waiting: null,
    replyStages: false,
  }

  it('lists the stages the server has although the capability set failed to load', () => {
    const viewer = viewerFor(SERVER_HAS_STAGES, false)

    expect(outline(viewer)[0]).toEqual(['Reviews', REVIEW_ROWS])
    expect(resolveInboxQueue('approval', viewer)).toBe('approval')
  })

  it('collapses to "Open" when the server has no stages although the browser guessed some', () => {
    const viewer = viewerFor(SERVER_HAS_NONE, true)

    expect(outline(viewer)[0]).toEqual(['Reviews', ['Open', 'Older', 'Replied']])
    expect(resolveInboxQueue('approval', viewer)).toBe('reply')
    // The phone's chip back to the Reviews reads as the row does.
    expect(otherKindShortcut('feedback', viewer, SERVER_HAS_NONE)?.item.label).toBe(
      'Open',
    )
  })

  it('draws what the browser guessed, until the counts answer', () => {
    expect(outline(viewerFor(undefined, true))[0]).toEqual(['Reviews', REVIEW_ROWS])
    expect(outline(viewerFor(undefined, false))[0]).toEqual([
      'Reviews',
      ['Open', 'Older', 'Replied'],
    ])
  })
})
