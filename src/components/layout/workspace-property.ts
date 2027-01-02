import { propertyIdFromLocation } from '#/components/hooks/use-property-id'
import { isOnePropertyInbox } from '#/contexts/reputation/inbox/ui/page/inbox-property-scope'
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

const isInbox = (pathname?: string) => /^\/inbox\/?$/u.test(pathname ?? '')

// The selection in the shell is display context only. A remembered property
// cannot grant access, alter the account URL or change a server function's scope.
// With one property the Inbox has one scope, so the shell names that property there
// and on the pages opened from it. A removed property's reviews stay in the Inbox, and
// with one of those it is about all properties, as '/properties' and '/portals' are
// however many there are.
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
  const isOneInbox = isOnePropertyInbox(properties, removed)
  if (isOneInbox && isInbox(pathname)) return properties[0]
  if (!/^\/settings(?:\/|$)/u.test(pathname) && !isPersonalPage(pathname))
    return undefined
  const previous = propertyIdFromLocation(selection?.pathname, selection?.search)
  const fromOnlyInbox = isOneInbox && isInbox(selection?.pathname)
  if (selection && !fromOnlyInbox && isOrganisationView(selection.pathname, previous))
    return undefined
  // The list opened from an archived property's settings page keeps naming it.
  const archived = isSettingsList(pathname) && removed.find((p) => p.id === previous)
  if (archived) return archived
  if (properties.length === 1) return properties[0]
  return properties.find((p) => p.id === previous)
}

/**
 * The property the top bar names: undefined over all of them, and null, no name at
 * all, on the import, which is about properties that are not here yet.
 */
export function barPropertyName(
  pathname: string,
  inView: Readonly<{ name: string }> | undefined,
): string | null | undefined {
  return pathname.includes('/import-google') ? null : inView?.name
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
