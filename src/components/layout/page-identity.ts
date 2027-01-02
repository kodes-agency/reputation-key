// A page is named once, on its route, in `staticData.page`:
//
//   staticData: { page: { title: 'People', tier: 'dashboard', under: 'property' } }
//
// That one declaration gives the page its tab title and gives every fallback
// (pending, failed, missing, unavailable) the title, breadcrumbs and tier the
// loaded page has, so a page does not lose its name or change width while it loads.
//
// Only a route that draws a page header declares a page. A layout with no header
// borrows the page below it; a route inside a page that already has a header
// declares nothing, so its fallbacks print no second header.
//
// Kept free of React so the rules are unit-tested without a router.
import { NAV_LABEL } from './nav-labels'
import type { Crumb } from './page-header'
import type { PageTier } from './page-shell'

/** Where a page sits, as the breadcrumb parents above it. */
export type PageTrail =
  | 'properties'
  | 'property'
  | 'portals'
  | 'goals'
  | 'propertySettings'
  | 'settings'

/**
 * What a page looks like while it loads: the shape of its body. One of six, so a
 * placeholder holds the place of the content that replaces it rather than a block
 * the page never had (`page-state-loading`).
 */
export type LoadingShape =
  | 'scorecard'
  | 'list'
  | 'cards'
  | 'split'
  | 'workspace'
  | 'inbox'

/** Every shape, so a test can walk the routes and name the one that is not. */
export const LOADING_SHAPES: readonly LoadingShape[] = [
  'scorecard',
  'list',
  'cards',
  'split',
  'workspace',
  'inbox',
]

/** How many lines the loaded header draws under its title: a state line, a sentence, both or neither. */
export type HeaderLines = 0 | 1 | 2

export type PageIdentity = Readonly<{
  /** The page header's `h1`, and the tab title. */
  title: string
  /** The page's own breadcrumb, when it is shorter than the title. */
  crumb?: string
  /** The `PageShell` tier the loaded page uses; its fallbacks use the same. */
  tier?: PageTier
  under?: PageTrail
  /** A full-bleed surface: its fallbacks wear the page gutter and scroll themselves. */
  fullBleed?: boolean
  /**
   * The body its fallback draws while the page loads. Left out, the page's frame
   * decides (`loadingShapeOf`): a full-bleed surface is a workspace, a dashboard
   * page a scorecard, anything else a column of cards.
   */
  loading?: LoadingShape
  /** The header lines under the title the loaded page draws; 1 when left out. */
  headerLines?: HeaderLines
}>

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    page?: PageIdentity
  }
}

/** The body shape a page's fallback draws: the page's own say, else what its frame implies. */
export function loadingShapeOf(
  identity: Pick<PageIdentity, 'loading' | 'fullBleed' | 'tier'>,
): LoadingShape {
  if (identity.loading) return identity.loading
  if (identity.fullBleed) return 'workspace'
  return identity.tier === 'dashboard' ? 'scorecard' : 'cards'
}

/** The header lines a fallback holds the place of under the title. */
export function headerLinesOf(identity: Pick<PageIdentity, 'headerLines'>): HeaderLines {
  return identity.headerLines ?? 1
}

/** The part of a route match this module reads. */
export type PageMatch = Readonly<{
  routeId: string
  staticData?: Readonly<{ page?: PageIdentity }>
}>

const DOCUMENT_TITLE_SUFFIX = 'Reputation Key'

/** The tab title for a page, in the format the legal pages already use. */
export function documentTitle(title: string): string {
  return `${title} | ${DOCUMENT_TITLE_SUFFIX}`
}

/** The deepest page named in a chain of matches, loaded or not. */
export function deepestPage(matches: readonly PageMatch[]): PageIdentity | undefined {
  for (let index = matches.length - 1; index >= 0; index--) {
    const page = matches[index]?.staticData?.page
    if (page) return page
  }
  return undefined
}

/** Tab title from the deepest page in the chain; a route naming no page leaves the root title. */
export function pageHead(matches: readonly PageMatch[]): {
  meta?: Array<{ title: string }>
} {
  const page = deepestPage(matches)
  return page ? { meta: [{ title: documentTitle(page.title) }] } : {}
}

/**
 * The identity a fallback for `routeId` prints, or null when it prints none.
 *
 * - The route's own page, when it declares one.
 * - Otherwise nothing, when a route above it is a page: that page's header is
 *   already on screen.
 * - Otherwise the deepest page below it, so a layout with no header of its own
 *   shows the page that is loading rather than an anonymous skeleton.
 */
export function fallbackIdentity(
  matches: readonly PageMatch[],
  routeId: string,
): PageIdentity | null {
  const index = matches.findIndex((match) => match.routeId === routeId)
  if (index < 0) return null
  const own = matches[index]?.staticData?.page
  if (own) return own
  if (deepestPage(matches.slice(0, index))) return null
  return deepestPage(matches.slice(index + 1)) ?? null
}

/** What the address and the cache know about where a page sits. */
export type PageWhere = Readonly<{ propertyId?: string; propertyName?: string }>

/** The name of a Property in the cached Properties list, if the list is there. */
export function propertyNameInList(
  cached: unknown,
  propertyId: string,
): string | undefined {
  if (typeof cached !== 'object' || cached === null) return undefined
  const { properties } = cached as { properties?: unknown }
  if (!Array.isArray(properties)) return undefined
  const found: unknown = properties.find(
    (candidate: unknown) =>
      typeof candidate === 'object' &&
      candidate !== null &&
      (candidate as { id?: unknown }).id === propertyId,
  )
  const { name } = (found ?? {}) as { name?: unknown }
  return typeof name === 'string' ? name : undefined
}

/** The Property crumb, named once the Property is known; generic before that. Always a link. */
function propertyCrumb({ propertyId, propertyName }: PageWhere): readonly Crumb[] {
  if (!propertyId) return []
  return [{ label: propertyName ?? 'Property', to: `/properties/${propertyId}` }]
}

/** A place below the Property (Portals, Goals, its settings) that a deeper page links back to. */
function placeCrumb(label: string, segment: string, { propertyId }: PageWhere): Crumb {
  return propertyId ? { label, to: `/properties/${propertyId}/${segment}` } : { label }
}

function parentCrumbs(under: PageTrail, where: PageWhere): readonly Crumb[] {
  const properties = { label: NAV_LABEL.properties, to: '/properties' }
  const base = [properties, ...propertyCrumb(where)]
  switch (under) {
    case 'properties':
      return [properties]
    case 'property':
      return base
    case 'portals':
      return [...base, placeCrumb(NAV_LABEL.portals, 'portals', where)]
    case 'goals':
      return [...base, placeCrumb(NAV_LABEL.goals, 'goals', where)]
    case 'propertySettings':
      return [...base, placeCrumb(NAV_LABEL.propertySettings, 'settings', where)]
    case 'settings':
      // The first page of the area. On a computer the settings menu stands beside it;
      // the list at /settings is where the phone arrow goes.
      return [{ label: NAV_LABEL.settings, to: '/settings/profile' }]
  }
}

/** A page of the account and Organization settings. */
export const ACCOUNT_SETTINGS_PAGE = /^\/settings\/[^/]/u
const PROPERTY_SETTINGS_PAGE = /^\/properties\/[^/]+\/settings\/[^/]/u

/**
 * Where the one back arrow of the phone bar leads: the place above the page, the
 * last of its trail. Null where the page is opened from the main menu.
 */
export function phoneBack(
  under: PageTrail | undefined,
  pathname: string,
  propertyId: string | undefined,
): Readonly<{ to: string; label: string }> | null {
  // The trail of an account page ends on a page of the area, not on its list.
  if (ACCOUNT_SETTINGS_PAGE.test(pathname) || PROPERTY_SETTINGS_PAGE.test(pathname)) {
    return { to: '/settings', label: 'Back to settings' }
  }
  if (under === undefined || under === 'property') return null
  const parent = parentCrumbs(under, { propertyId }).at(-1)
  if (!parent?.to) return null
  return { to: parent.to, label: `Back to ${parent.label.toLowerCase()}` }
}

/**
 * The breadcrumbs of a page: the places above it, each a link, then `current`.
 * The one place a trail is spelled, so a loaded page and its fallback draw the
 * same trail and places are named as the sidebar names them (`NAV_LABEL`).
 */
export function trailCrumbs(
  under: PageTrail,
  where: PageWhere,
  current: string,
): readonly Crumb[] {
  return [...parentCrumbs(under, where), { label: current }]
}

/** Breadcrumbs of a page declared in `staticData.page`; the Property crumb is generic until the Property loads. */
export function resolveCrumbs(
  identity: PageIdentity,
  where: PageWhere,
): readonly Crumb[] | undefined {
  if (!identity.under) return undefined
  return trailCrumbs(identity.under, where, identity.crumb ?? identity.title)
}
