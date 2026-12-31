// Changing the Inbox's property scope. "All properties" is the organization-wide
// Inbox; a property is its own Reviews page, so the app's property context
// follows the scope. Queue, filters and sort survive the move — the opened item
// does not, because it may not belong to the new scope.
//
// Every scope control goes through here — the rail, the compact scope menu and
// the app tile inside the Inbox — so the rule that choosing the scope already in
// view does nothing holds for all of them. That choice changes no scope, so it
// must not close the open item or add a history entry either.
import { useCallback } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { propertyIdFromLocation } from '#/components/hooks/use-property-id'
import { useRenderedLocation } from '#/components/layout/rendered-location'

/**
 * Keep the queue, filters and sort. The open item and Customer voice finding
 * belong to the previous property and must leave with it.
 */
export function searchAfterInboxScopeChange(search: unknown): Record<string, unknown> {
  if (search === null || typeof search !== 'object') return {}

  return Object.fromEntries(
    Object.entries(search).filter(
      ([key]) => key !== 'itemId' && key !== 'propertyId' && key !== 'voice',
    ),
  )
}

/** Whether `propertyId` (null for All properties) is the scope this location shows. */
export function isInboxScopeInView(
  location: Readonly<{ pathname: string; search: unknown }>,
  propertyId: string | null,
): boolean {
  return propertyIdFromLocation(location.pathname, location.search) === propertyId
}

export function useInboxScopeNavigation(): (propertyId: string | null) => void {
  const navigate = useNavigate()
  // The Inbox on screen, not where a slow navigation is heading: a scope chosen
  // in the Inbox the person sees is compared with that Inbox's scope and carries
  // its filters (`rendered-location`).
  const { pathname, search } = useRenderedLocation()

  return useCallback(
    (propertyId: string | null) => {
      if (isInboxScopeInView({ pathname, search }, propertyId)) return
      const nextSearch = searchAfterInboxScopeChange(search)
      if (propertyId === null) {
        void navigate({ to: '/inbox', search: nextSearch })
        return
      }
      void navigate({
        to: '/properties/$propertyId/reviews',
        params: { propertyId },
        search: nextSearch,
      })
    },
    [navigate, pathname, search],
  )
}
