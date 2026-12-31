// What the app shell keeps when React replaces it.
//
// The shell route's not-found boundary replaces the layout, so state held in the
// layout would reset with it. What a person has set is kept here, outside the tree:
//
//   - whether the sidebar is open, or a collapsed sidebar opens again;
//   - the last app page they were on, so "Back to app" in Settings goes back to it;
//   - which sidebar link has focus, or keyboard focus falls to <body> and the next
//     Tab starts again from the top of the page.
//
// The sidebar choice also lives in the `sidebar_state` cookie (see `sidebar-cookie`).
// The server never reads this store; it draws from the loader's copy of the cookie
// (`useSidebarOpen`'s argument), so the first frame and the hydrated one agree.
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import { useRouteContext } from '@tanstack/react-router'
import { propertyIdFromLocation } from '#/components/hooks/use-property-id'
import { useRenderedLocation } from './rendered-location'
import { sidebarCookie, sidebarOpenFromCookie } from './sidebar-cookie'

export type SidebarStore = Readonly<{
  get: () => boolean
  set: (next: boolean) => void
  subscribe: (listener: () => void) => () => void
}>

/**
 * A sidebar-open store that starts at `initial` and tells `persist` about each
 * change. Exported so its rules are tested without React or a browser.
 */
export function createSidebarStore(
  initial: boolean,
  persist: (open: boolean) => void,
): SidebarStore {
  let open = initial
  const listeners = new Set<() => void>()
  return {
    get: () => open,
    set(next) {
      if (next === open) return
      open = next
      persist(next)
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function hasDocument(): boolean {
  return typeof document !== 'undefined'
}

function rememberInCookie(open: boolean): void {
  if (!hasDocument()) return
  document.cookie = sidebarCookie(open, window.location.protocol === 'https:')
}

/** The store behind `useSidebarOpen`; the browser's copy of the cookie the server read. */
export const sidebarStore = createSidebarStore(
  hasDocument() ? (sidebarOpenFromCookie(document.cookie) ?? true) : true,
  rememberInCookie,
)

/** Whether the sidebar is open, and how to change it. `serverOpen` is what the server and hydration draw. */
export function useSidebarOpen(
  serverOpen = true,
): readonly [boolean, (next: boolean) => void] {
  const open = useSyncExternalStore(
    sidebarStore.subscribe,
    sidebarStore.get,
    () => serverOpen,
  )
  return [open, sidebarStore.set]
}

export type AppLocation = Readonly<{
  pathname: string
  search: Readonly<Record<string, unknown>>
}>

// Opening a property's settings from the list changes the navigation scope
// while the return address stays on the list, including its tab and filters.
type AppVisit = Readonly<{
  origin: AppLocation | null
  selection: AppLocation | null
  notificationPick?: AppLocation | null
}>
let lastVisit: AppVisit | null = null
let lastOwner = ''

const SETTINGS_PATH = /^\/settings(?:\/|$)/u
const NOTIFICATION_SETTINGS = /^\/settings\/notifications\/?$/u

export function isPersonalPage(pathname: string) {
  return /^\/(?:notifications|my-code|whats-new)\/?$/u.test(pathname)
}

// The menu can render before the shell records this page. Both must choose the
// same fallback for a direct load or a move to another property's settings.
export function propertySettingsOrigin(
  origin: AppLocation | null,
  propertyId: string,
): AppLocation {
  if (origin) {
    const scope = propertyIdFromLocation(origin.pathname, origin.search)
    if (scope === null || scope === propertyId) return origin
  }
  return { pathname: `/properties/${propertyId}`, search: {} }
}

function settingsVisit(
  location: AppLocation,
  previous: AppVisit | null,
): AppVisit | null {
  const origin = previous?.origin ?? null
  const id = propertyIdFromLocation(location.pathname, location.search)
  if (NOTIFICATION_SETTINGS.test(location.pathname)) {
    // Until the manager leaves My notifications, My default restores
    // the original workspace, including All properties.
    return {
      origin,
      selection: previous?.selection ?? null,
      notificationPick: id ? location : null,
    }
  }
  if (id && /^\/settings\/integrations\/?$/u.test(location.pathname))
    return { origin, selection: location }
  // Another Settings page now uses the picked property as its workspace.
  if (previous?.notificationPick) return { origin, selection: previous.notificationPick }
  return previous
}

/**
 * The last page outside Settings that was on screen in this tab, for `owner`; or
 * `null` before one, and after the person or the organization changed (another
 * person's Inbox item, or another organization's Property, is not a place to go back to).
 */
export const appLocationStore = {
  get: (owner = ''): AppLocation | null =>
    owner === lastOwner ? (lastVisit?.origin ?? null) : null,
  getSelection(owner: string, pathname = ''): AppLocation | null {
    if (owner !== lastOwner || !lastVisit) return null
    // An explicit property comes from the current URL. On My default the
    // shell needs the previous workspace even before the effect records it.
    if (NOTIFICATION_SETTINGS.test(pathname)) return lastVisit.selection
    return lastVisit.notificationPick ?? lastVisit.selection
  },
  remember(location: AppLocation, owner = ''): void {
    if (owner !== lastOwner) {
      lastOwner = owner
      lastVisit = null
    }
    if (SETTINGS_PATH.test(location.pathname)) {
      lastVisit = settingsVisit(location, lastVisit)
      return
    }
    if (/^\/properties\/[^/]+\/settings(?:\/|$)/u.test(location.pathname)) {
      const id = propertyIdFromLocation(location.pathname, location.search)
      if (id) {
        lastVisit = {
          origin: propertySettingsOrigin(lastVisit?.origin ?? null, id),
          selection: location,
        }
      }
      return
    }
    // A personal page is a return address, not a change of workspace.
    const keepSelection =
      isPersonalPage(location.pathname) &&
      !propertyIdFromLocation(location.pathname, location.search)
    lastVisit = {
      origin: location,
      selection: keepSelection
        ? (lastVisit?.notificationPick ?? lastVisit?.selection ?? location)
        : location,
    }
  },
}

/** Who "Back to app" belongs to: the signed-in person and the active organization. */
export function useAppLocationOwner(): string {
  const ctx = useRouteContext({ from: '/_authenticated' }) as Readonly<{
    user?: Readonly<{ id?: string }>
    activeOrganization?: Readonly<{ id?: string }> | null
  }>
  return `${ctx.user?.id ?? ''}:${ctx.activeOrganization?.id ?? ''}`
}

/**
 * Notes the page on screen as the one "Back to app" returns to. Module memory: it
 * lasts for the tab, and a hard load of Settings falls back to the Properties list.
 */
export function useRememberAppLocation(): void {
  const { pathname, search } = useRenderedLocation()
  const owner = useAppLocationOwner()
  useEffect(() => {
    appLocationStore.remember(
      {
        pathname,
        search: typeof search === 'object' && search !== null ? { ...search } : {},
      },
      owner,
    )
  }, [pathname, search, owner])
}

/** The sidebar link that had focus when a shell went, for the shell that follows it. */
let handoff: Readonly<{ href: string; at: number }> | null = null

/**
 * How long a focus note waits for the next shell: the router may draw its pending
 * state for a loader's duration in between. A shell that goes for good (signing
 * out) is not followed by one within seconds.
 */
const HANDOFF_MS = 3000

const SIDEBAR_LINK = '[data-slot="sidebar-menu-button"]'

function focusedSidebarHref(): string | null {
  const active = document.activeElement
  const link = active instanceof Element ? active.closest(SIDEBAR_LINK) : null
  return link?.getAttribute('href') ?? null
}

function restoreFocus(): void {
  const note = handoff
  handoff = null
  if (note === null || Date.now() - note.at > HANDOFF_MS) return
  for (const link of document.querySelectorAll<HTMLElement>(SIDEBAR_LINK)) {
    if (link.getAttribute('href') === note.href) {
      link.focus()
      return
    }
  }
}

/** Hands keyboard focus to the same sidebar link in the shell that replaces this one. */
export function useKeepSidebarFocus(): void {
  useLayoutEffect(() => {
    restoreFocus()
    return () => {
      const href = focusedSidebarHref()
      handoff = href === null ? null : { href, at: Date.now() }
    }
  }, [])
}
