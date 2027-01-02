import { propertyIdFromLocation } from '#/components/hooks/use-property-id'
import { isOrganisationView } from './organisation-scope'
import { useRenderedLocation, type RenderedLocation } from './rendered-location'
import {
  appLocationStore,
  isPersonalPage,
  useAppLocationOwner,
  type AppLocation,
} from './shell-continuity'

/** The page that lists every settings page. */
export function isSettingsList(pathname: string) {
  return /^\/settings\/?$/u.test(pathname)
}

// The selection in the shell is display context only. A remembered property
// cannot grant access, alter the account URL or change a server function's scope.
export function workspaceProperty<T extends { id: string }>(
  properties: readonly T[],
  location: RenderedLocation,
  selection: AppLocation | null,
  removed: readonly T[] = [],
): T | undefined {
  const { pathname, search } = location
  // Members spans the organization. With one property the daily links still
  // have an unambiguous destination, even on a direct load of an account page.
  if (pathname === '/settings/members' && properties.length !== 1) return undefined
  const explicit = propertyIdFromLocation(pathname, search)
  if (explicit) {
    const current = properties.find((p) => p.id === explicit)
    // Only a removed property's own routes can name it in the shell.
    if (current || !pathname.startsWith('/properties/')) return current
    return removed.find((p) => p.id === explicit)
  }
  if (!/^\/settings(?:\/|$)/u.test(pathname) && !isPersonalPage(pathname))
    return undefined
  const previous = propertyIdFromLocation(selection?.pathname, selection?.search)
  if (selection && isOrganisationView(selection.pathname, previous)) return undefined
  // The list opened from an archived property's settings page keeps naming it.
  const archived = isSettingsList(pathname) && removed.find((p) => p.id === previous)
  if (archived) return archived
  if (properties.length === 1) return properties[0]
  return properties.find((p) => p.id === previous)
}

export function useWorkspaceProperty<T extends { id: string }>(
  properties: readonly T[],
  removed?: readonly T[],
) {
  const location = useRenderedLocation()
  const owner = useAppLocationOwner()
  return workspaceProperty(
    properties,
    location,
    appLocationStore.getSelection(owner, location.pathname),
    removed,
  )
}
