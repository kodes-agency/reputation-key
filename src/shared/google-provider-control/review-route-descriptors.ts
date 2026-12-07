// The Review routes' input shapes. They live beside
// the catalogue, not in it, so the catalogue file does not grow with every
// Review route (it is on the file-length ratchet).

/**
 * `reviews.list` ordering a caller may ask for. Google documents page 1 of a
 * list sorted `updateTime desc` as always accurate, which is what the head read
 * relies on. It is one literal, not a free string, so a descriptor can never
 * carry an arbitrary query value.
 */
export const REVIEW_LIST_NEWEST_UPDATED_FIRST = 'updateTime desc' as const

/**
 * The Reviews read lane a caller asks for. Absent is the bulk lane
 * (`google-reviews-v1`); `'priority'` draws on `google-reviews-priority-v1`
 * (quota-coordinator.ts), kept for the reads a manager or Google is waiting on.
 * Only the callers named in review-priority-lane-callers.test.ts ask for it.
 */
export type ReviewReadLane = 'priority'

export type ReviewRouteDescriptor =
  | Readonly<{
      routeKey: 'reviews.list'
      accessToken: string
      locationName: string
      pageToken?: string
      orderBy?: typeof REVIEW_LIST_NEWEST_UPDATED_FIRST
      lane?: ReviewReadLane
    }>
  | Readonly<{
      routeKey: 'reviews.get'
      accessToken: string
      reviewName: string
      lane?: ReviewReadLane
    }>
  | Readonly<{
      routeKey: 'reviews.reply'
      accessToken: string
      reviewName: string
      comment: string
    }>
