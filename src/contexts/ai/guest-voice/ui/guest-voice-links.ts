// Where the page's links into the Inbox go. One place, because every "See all N
// reviews" changes with the Inbox's filters.

/**
 * The Inbox on every open review of the days a figure counted. It names the queue because
 * the default one hides reviews whose reply waits for approval or for Google.
 */
export function periodReviewsSearch({
  propertyId,
  startLocalDate,
  endLocalDate,
}: Readonly<{
  propertyId: string
  startLocalDate: string
  endLocalDate: string
}>) {
  return {
    propertyId,
    queue: 'open' as const,
    sourceType: 'review' as const,
    since: startLocalDate,
    until: endLocalDate,
  }
}

/**
 * That period narrowed to the one issue a figure is about, in the way it counted it (a
 * problem's reviews are the ones that complain of it, praise's the ones that praise it).
 */
export function issueReviewsSearch({
  issueId,
  sense = 'complaint',
  ...period
}: Readonly<{
  propertyId: string
  startLocalDate: string
  endLocalDate: string
  issueId: string
  sense?: 'complaint' | 'praise'
}>) {
  return {
    ...periodReviewsSearch(period),
    issue: issueId,
    polarity: sense === 'complaint' ? ('negative' as const) : ('positive' as const),
  }
}

/** The urgent open reviews of one property in one period. */
export function urgentReviewsSearch(
  period: Readonly<{
    propertyId: string
    startLocalDate: string
    endLocalDate: string
  }>,
) {
  return { ...periodReviewsSearch(period), attention: 'urgent' as const }
}
