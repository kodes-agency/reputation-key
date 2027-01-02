// What the stories of the Inbox list share: its items, and the parts of a row they measure.
import type { InboxItem } from '#/contexts/reputation/public-api'

/** An item by what its row shows; distinct names keep the rows apart in a query. */
export function makeItem(opts: {
  id: string
  sourceType: 'review' | 'feedback'
  status?: InboxItem['status']
  rating?: number
  reviewerName?: string
  snippet?: string | null
  contentAvailability?: InboxItem['contentAvailability']
  isEscalated?: boolean
  propertyName?: string
  reviewLanguageCode?: string
  attention?: InboxItem['attention']
  managerPriority?: InboxItem['managerPriority']
  replyState?: InboxItem['replyState']
  assignedTo?: string | null
  createdAt?: Date
}): InboxItem {
  return {
    id: opts.id as InboxItem['id'],
    organizationId: 'org-1' as InboxItem['organizationId'],
    propertyId: 'prop-1' as InboxItem['propertyId'],
    sourceType: opts.sourceType,
    sourceId: opts.id as InboxItem['sourceId'],
    status: opts.status ?? 'open',
    rating: opts.rating ?? 4,
    sourceDate: new Date('2025-01-01'),
    platform: 'google',
    snippet:
      opts.snippet === undefined ? 'Great service, highly recommend!' : opts.snippet,
    ...(opts.contentAvailability !== undefined
      ? { contentAvailability: opts.contentAvailability }
      : {}),
    assignedTo: (opts.assignedTo ?? null) as InboxItem['assignedTo'],
    reviewerName: opts.reviewerName ?? 'Anonymous',
    propertyName: opts.propertyName ?? 'Acme Hotel',
    reviewLanguageCode: opts.reviewLanguageCode,
    attention: opts.attention,
    managerPriority: opts.managerPriority ?? null,
    ...(opts.replyState !== undefined ? { replyState: opts.replyState } : {}),
    isEscalated: opts.isEscalated ?? false,
    escalatedAt: null,
    escalatedBy: null,
    escalationResolvedAt: null,
    escalationResolvedBy: null,
    closedAt: null,
    firstReplySubmittedAt: null,
    firstReplyPublishedAt: null,
    commandRevision: 1,
    createdAt: opts.createdAt ?? new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  }
}

/** A guest and a property with long names, and two lines of text. */
export const longNameItem = makeItem({
  id: 'rev-long',
  sourceType: 'review',
  reviewerName: 'Bartholomew Featherstonehaugh-Smythe',
  propertyName: 'The Grand Riverside Hotel and Spa',
  snippet:
    'The room was quiet and the bed was good, but breakfast had ended before we came down and nobody at the desk could tell us where else to go that early.',
})

/** The fullest line: a badge, a rating, an owner, a date with its year and a long property. */
export const fullLineItem = makeItem({
  id: 'fb-full-line',
  sourceType: 'feedback',
  reviewerName: 'Guest feedback',
  rating: 2,
  assignedTo: 'owner-1',
  propertyName: 'Acme Hotel and Conference Center at the Old Harbor Waterfront',
})

/** A wide phone, for the `viewports` of a story. */
export const MOBILE_WIDE = {
  mobileWide: { name: 'Mobile wide', styles: { width: '440px', height: '956px' } },
}

export const identityOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('[data-inbox-row-identity]')!
export const dateOf = (row: HTMLElement) => row.querySelector<HTMLElement>('time')!
export const middleOf = (box: DOMRect) => (box.top + box.bottom) / 2
