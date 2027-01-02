// The Inbox's property choices as route data: the workspace properties this
// viewer can see, where the Inbox stands among them, and how to move it. Shared
// by the two routes that render the Inbox — the organization-wide `/inbox` and a
// property's own Reviews page.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import type { InboxPropertyScopeInput } from '#/contexts/reputation/inbox/ui/page/inbox-property-scope'
import { useInboxScopeNavigation } from '#/contexts/reputation/inbox/ui/page/use-inbox-scope-navigation'
import { propertiesQuery } from '#/routes/-queries/route-queries'

export function useInboxRouteScope(
  activePropertyId: string | null,
  includeAll: boolean,
): Readonly<{ propertyScope: InboxPropertyScopeInput; scopeLabel: string }> {
  const { data } = useQuery(propertiesQuery)
  const onSelect = useInboxScopeNavigation()
  // Removed properties stay out of the choices, as they do in the navigation.
  const { workspace: properties, removed } = useMemo(
    () => partitionWorkspaceProperties(data?.properties ?? []),
    [data],
  )
  const activeName = data?.properties.find(
    (property) => property.id === activePropertyId,
  )?.name

  return {
    propertyScope: { properties, removed, activePropertyId, includeAll, onSelect },
    scopeLabel: activePropertyId ? (activeName ?? 'Property') : 'All properties',
  }
}
