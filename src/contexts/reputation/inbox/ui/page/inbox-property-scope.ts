// Inbox property scope — the rules behind the property select, which sits above
// the queues: in the rail, and in the queue button's sheet below the desktop
// floor. Kept pure so both places render from one decision.
//
// Properties are the Inbox's second axis. Queues say what the work is; the
// property list says whose it is, with each property's count for the queue in
// view. "All properties" is the organization-wide Inbox (`/inbox`), offered only
// to roles that have one; a property is its own Reviews page.

import type { InboxPropertyCounts } from '#/contexts/reputation/public-api'
import { sortPropertiesByName } from '#/components/ui/property-search'

export type InboxScopeProperty = Readonly<{ id: string; name: string }>

/** What a route knows about scope: the choices and where the viewer stands. */
export type InboxPropertyScopeInput = Readonly<{
  properties: ReadonlyArray<InboxScopeProperty>
  /** No choices, but their reviews stay in the organization-wide Inbox. */
  removed?: ReadonlyArray<InboxScopeProperty> | undefined
  /** Null on the organization-wide Inbox. */
  activePropertyId: string | null
  /** Roles with an organization-wide Inbox get "All properties". */
  includeAll: boolean
  onSelect: (propertyId: string | null) => void
}>

/** The scope as rendered: the same choices, with the properties sorted by name. */
export type InboxPropertyScope = InboxPropertyScopeInput

/** By name, never by count: a list that reorders while you work moves the row
 * under your cursor. */
export function sortScopeProperties(
  properties: ReadonlyArray<InboxScopeProperty>,
): ReadonlyArray<InboxScopeProperty> {
  return sortPropertiesByName(properties)
}

/** One property is not a choice, so it gets no section and no menu. */
export function offersPropertyScope(properties: ReadonlyArray<unknown>): boolean {
  return properties.length > 1
}

/**
 * Whether the organization-wide Inbox holds the reviews of one property only. The shell
 * names that property around the page, so nothing in the page does.
 */
export function isOnePropertyInbox(
  properties: ReadonlyArray<unknown>,
  removed: ReadonlyArray<unknown>,
): boolean {
  return properties.length === 1 && removed.length === 0
}

/**
 * Whether the rows and the open item say whose they are: when reviews of more than one
 * property can be on the screen. A chosen property is already named beside the list.
 */
export function showsPropertyNames(
  scope: InboxPropertyScopeInput | undefined,
  chosenPropertyId: string | undefined,
): boolean {
  if (chosenPropertyId) return false
  return !isOnePropertyInbox(scope?.properties ?? [], scope?.removed ?? [])
}

/** A scope row's count: the organization total for "All properties" (null). */
export function scopeCount(
  counts: InboxPropertyCounts | undefined,
  propertyId: string | null,
): number | undefined {
  if (!counts) return undefined
  return propertyId === null ? counts.total : (counts.byProperty[propertyId] ?? 0)
}
