// Names used in manager navigation and breadcrumbs. Property settings keeps
// the scope in its breadcrumb because Settings also includes account pages.

export const NAV_LABEL = {
  /** The Properties list, the page every Property trail starts at. */
  properties: 'Properties',
  overview: 'Overview',
  ratings: 'Ratings',
  google: 'Google profile',
  guests: 'Customer voice',
  reviews: 'Reviews Inbox',
  /** A Property's managers, staff and personal codes; the address stays /people. */
  staff: 'Team',
  portals: 'Portals',
  goals: 'Goals',
  propertySettings: 'Property settings',
  /** The root of the account and Organization settings trail. */
  settings: 'Settings',
} as const

export type NavLabelKey = keyof typeof NAV_LABEL
