import { describe, expect, it } from 'vitest'
import { managerGroups } from './manager-nav-items'
import {
  appLocationStore,
  propertySettingsOrigin,
  type AppLocation,
} from './shell-continuity'
import { workspaceProperty } from './workspace-property'

const first = { id: '10000000-0000-4000-8000-000000000001' }
const other = { id: '10000000-0000-4000-8000-000000000002' }
const properties = [first, other]
const profile = { pathname: '/settings/profile', search: {} }
const inbox = { pathname: '/inbox', search: { propertyId: first.id, queue: 'new' } }

const defaults = { pathname: '/settings/notifications', search: {} }
const hotelB = { ...defaults, search: { propertyId: other.id } }
const notifications = { pathname: '/notifications', search: {} }
const list = { pathname: '/settings', search: {} }

function selectionOn(owner: string, page: AppLocation) {
  return workspaceProperty(
    properties,
    page,
    appLocationStore.getSelection(owner, page.pathname),
  )
}

describe('workspace selection in Settings', () => {
  it('keeps the original property and Inbox filters while switching between Settings sections', () => {
    const owner = 'manager:org'
    appLocationStore.remember(inbox, owner)
    appLocationStore.remember(
      { pathname: `/properties/${first.id}/settings/profile`, search: {} },
      owner,
    )
    appLocationStore.remember(profile, owner)
    expect(appLocationStore.get(owner)).toEqual(inbox)
    const selection = appLocationStore.getSelection(owner)
    expect(workspaceProperty(properties, profile, selection)).toBe(first)
    expect(
      workspaceProperty(
        properties,
        profile,
        appLocationStore.getSelection('manager:other'),
      ),
    ).toBeUndefined()
    expect(workspaceProperty([other], profile, selection)).toBe(other)
  })

  it.each([
    {
      pathname: '/properties',
      search: { q: 'hotel', show: 'setup', sort: 'rating', dir: 'asc' },
    },
    { pathname: '/properties/', search: { tab: 'removed', q: 'hotel' } },
    { pathname: '/inbox', search: { itemId: 'item', queue: 'new' } },
    { pathname: '/portals', search: { q: 'lobby' } },
  ])(
    'returns to the same list after opening Settings from $pathname with $search',
    (list) => {
      const owner = 'list:org'
      appLocationStore.remember(list, owner)
      // The Back link renders before the shell records the newly shown page.
      expect(propertySettingsOrigin(appLocationStore.get(owner), first.id)).toEqual(list)
      const section = 'tab' in list.search ? 'danger' : 'profile'
      appLocationStore.remember(
        { pathname: `/properties/${first.id}/settings/${section}`, search: {} },
        owner,
      )
      appLocationStore.remember(profile, owner)
      expect(appLocationStore.get(owner)).toEqual(list)
      expect(
        workspaceProperty(properties, profile, appLocationStore.getSelection(owner)),
      ).toBe(first)
      appLocationStore.remember(list, owner)
      expect(
        workspaceProperty(properties, profile, appLocationStore.getSelection(owner)),
      ).toBeUndefined()
    },
  )

  it.each(['/notifications', '/my-code', '/whats-new/'])(
    'keeps the selection through %s and a second personal page, with the last page as the return address',
    (pathname) => {
      const owner = 'personal:org'
      const page = { pathname, search: {} }
      const next = { pathname: '/my-code', search: {} }
      appLocationStore.remember(inbox, owner)
      expect(
        workspaceProperty(properties, page, appLocationStore.getSelection(owner)),
      ).toBe(first)
      appLocationStore.remember(page, owner)
      appLocationStore.remember(next, owner)
      appLocationStore.remember(profile, owner)
      expect(appLocationStore.get(owner)).toEqual(next)
      expect(
        workspaceProperty(properties, profile, appLocationStore.getSelection(owner)),
      ).toBe(first)
      appLocationStore.remember({ pathname: '/properties', search: {} }, owner)
      appLocationStore.remember(page, owner)
      expect(
        workspaceProperty([first], profile, appLocationStore.getSelection(owner)),
      ).toBeUndefined()
      appLocationStore.remember(page, 'different:org')
      expect(
        workspaceProperty(
          properties,
          profile,
          appLocationStore.getSelection('different:org'),
        ),
      ).toBeUndefined()
    },
  )

  it.each(['/settings/danger', ''])(
    'names a removed property only on its own page %s',
    (suffix) => {
      const page = { pathname: `/properties/${other.id}${suffix}`, search: {} }
      expect(workspaceProperty([first], page, inbox, [other])).toBe(other)
      expect(workspaceProperty([first], page, inbox)).toBeUndefined()
      expect(workspaceProperty([first], profile, page, [other])).toBe(first)
    },
  )

  it.each(['/inbox', '/whats-new', '/settings/notifications'])(
    'does not select a removed property named in the search on %s',
    (pathname) => {
      const page = { pathname, search: { propertyId: other.id } }
      expect(workspaceProperty([first], page, inbox, [other])).toBeUndefined()
    },
  )

  it('keeps the previous property when filtering the notification feed by a different one', () => {
    const owner = 'feed-filter:org'
    const feed = { pathname: '/notifications', search: { property: other.id } }
    appLocationStore.remember(inbox, owner)
    expect(selectionOn(owner, feed)).toBe(first)
    appLocationStore.remember(feed, owner)
    expect(selectionOn(owner, feed)).toBe(first)
    appLocationStore.remember(profile, owner)
    expect(selectionOn(owner, profile)).toBe(first)
    expect(appLocationStore.get(owner)).toEqual(feed)
  })

  it.each(['/whats-new', '/settings/notifications'])(
    'carries the active property selected on %s onto Profile',
    (pathname) => {
      const owner = `personal-selection:${pathname}`
      const page = { pathname, search: { propertyId: other.id } }
      appLocationStore.remember(inbox, owner)
      expect(selectionOn(owner, page)).toBe(other)
      appLocationStore.remember(page, owner)
      appLocationStore.remember(profile, owner)
      expect(selectionOn(owner, profile)).toBe(other)
      expect(appLocationStore.get(owner)).toEqual(
        pathname === '/whats-new' ? page : inbox,
      )
    },
  )

  it.each(['/settings/integrations', '/settings/notifications'])(
    'retains a property from a direct visit to %s on Profile without inventing a Back to app origin',
    (pathname) => {
      const owner = `direct-settings:${pathname}`
      const page = { pathname, search: { propertyId: other.id } }
      expect(selectionOn(owner, page)).toBe(other)
      appLocationStore.remember(page, owner)
      expect(appLocationStore.get(owner)).toBeNull()
      expect(selectionOn(owner, profile)).toBe(other)
      appLocationStore.remember(profile, owner)
      expect(selectionOn(owner, profile)).toBe(other)
      expect(appLocationStore.get(owner)).toBeNull()
    },
  )

  it.each([
    { from: 'Hotel A', origin: inbox, expected: first },
    {
      from: 'All properties',
      origin: { pathname: '/properties', search: { q: 'hotel', sort: 'rating' } },
      expected: undefined,
    },
  ])(
    'restores $from as soon as My default replaces Hotel B in notification settings',
    ({ from, origin, expected }) => {
      const owner = `notification-default:${from}`
      appLocationStore.remember(origin, owner)
      appLocationStore.remember(defaults, owner)
      expect(selectionOn(owner, defaults)).toBe(expected)
      appLocationStore.remember(hotelB, owner)
      expect(selectionOn(owner, hotelB)).toBe(other)
      expect(appLocationStore.get(owner)).toEqual(origin)

      // The shell renders the new URL before recording it.
      expect(selectionOn(owner, defaults)).toBe(expected)
      appLocationStore.remember(defaults, owner)
      expect(selectionOn(owner, defaults)).toBe(expected)
      appLocationStore.remember(profile, owner)
      expect(selectionOn(owner, profile)).toBe(expected)
      expect(appLocationStore.get(owner)).toEqual(origin)
    },
  )

  it.each([
    { from: 'Hotel A', origin: inbox },
    { from: 'All properties', origin: { pathname: '/properties', search: {} } },
  ])(
    'keeps Hotel B when My notifications opens again from Profile after starting in $from',
    ({ from, origin }) => {
      const owner = `notification-return:${from}`
      for (const page of [origin, defaults, hotelB, profile])
        appLocationStore.remember(page, owner)
      expect(selectionOn(owner, profile)).toBe(other)

      // The shell renders the new URL before recording it.
      expect(selectionOn(owner, defaults)).toBe(other)
      appLocationStore.remember(defaults, owner)
      expect(selectionOn(owner, defaults)).toBe(other)
      expect(appLocationStore.get(owner)).toEqual(origin)
    },
  )

  it.each([
    {
      rule: 'keeps the picked property on a personal page',
      pages: [hotelB, notifications],
      expected: other,
      back: notifications,
    },
    {
      rule: 'drops the picked property on Back to app',
      pages: [hotelB, inbox],
      expected: first,
      back: inbox,
    },
    {
      rule: 'replaces the picked property when another property opens its settings',
      pages: [
        hotelB,
        { pathname: `/properties/${first.id}/settings/google`, search: {} },
      ],
      expected: first,
      back: inbox,
    },
    {
      rule: 'keeps the return address when Google accounts opens for a property',
      pages: [{ pathname: '/settings/integrations', search: { propertyId: other.id } }],
      expected: other,
      back: inbox,
    },
    {
      rule: 'keeps the workspace when Google accounts opens without a property',
      pages: [{ pathname: '/settings/integrations', search: {} }],
      expected: first,
      back: inbox,
    },
  ])('$rule', ({ rule, pages, expected, back }) => {
    appLocationStore.remember(inbox, rule)
    for (const page of pages) appLocationStore.remember(page, rule)
    expect(selectionOn(rule, profile)).toBe(expected)
    appLocationStore.remember(profile, rule)
    expect(selectionOn(rule, profile)).toBe(expected)
    expect(appLocationStore.get(rule)).toEqual(back)
  })

  it('starts on the right property when opening a different property directly', () => {
    const owner = 'direct:org'
    appLocationStore.remember(inbox, owner)
    const fallback = { pathname: `/properties/${other.id}`, search: {} }
    expect(propertySettingsOrigin(inbox, other.id)).toEqual(fallback)
    expect(propertySettingsOrigin(null, other.id)).toEqual(fallback)
    appLocationStore.remember(
      { pathname: `/properties/${other.id}/settings/google`, search: {} },
      owner,
    )
    expect(appLocationStore.get(owner)).toEqual(fallback)
    expect(
      workspaceProperty(properties, profile, appLocationStore.getSelection(owner)),
    ).toBe(other)
  })

  it.each([
    '/settings',
    '/settings/profile',
    '/settings/notifications',
    '/settings/members',
  ])('keeps the only accessible property in the navigation on %s', (pathname) => {
    const page = { pathname, search: {} }
    expect(workspaceProperty([first], page, inbox)).toBe(first)
    expect(workspaceProperty([first], page, null)).toBe(first)
    expect(workspaceProperty([], page, null)).toBeUndefined()
  })

  it.each(['/properties', '/portals'])(
    'keeps an explicit All properties choice on %s and when opening Profile from there',
    (pathname) => {
      const all = { pathname, search: {} }
      expect(workspaceProperty([first], all, inbox)).toBeUndefined()
      expect(workspaceProperty([first], profile, all)).toBeUndefined()
      expect(workspaceProperty([first], list, all)).toBeUndefined()
    },
  )

  it.each(['/inbox', '/inbox/'])(
    'names the only property on %s, and none of several',
    (pathname) => {
      const page = { pathname, search: { queue: 'new' } }
      expect(workspaceProperty([first], page, null)).toBe(first)
      expect(workspaceProperty(properties, page, inbox)).toBeUndefined()
    },
  )

  it.each(['/inbox', '/inbox/'])(
    'keeps naming the only property on Profile and Notifications opened from %s',
    (pathname) => {
      const from = { pathname, search: {} }
      for (const page of [profile, notifications]) {
        expect(workspaceProperty([first], page, from)).toBe(first)
        expect(workspaceProperty(properties, page, from)).toBeUndefined()
      }
    },
  )

  it.each(['/inbox', '/inbox/'])(
    'names no property on %s, or on a page opened from it, while a removed one has its reviews there',
    (pathname) => {
      const page = { pathname, search: { queue: 'new' } }
      expect(workspaceProperty([first], page, null, [other])).toBeUndefined()
      for (const next of [profile, notifications, list])
        expect(workspaceProperty([first], next, page, [other])).toBeUndefined()
      expect(workspaceProperty([first], profile, inbox, [other])).toBe(first)
    },
  )

  it('chooses no property for the settings list on a fresh load with several', () => {
    expect(workspaceProperty(properties, list, null)).toBeUndefined()
  })

  it('names a removed property on the list opened from its settings page', () => {
    const page = { pathname: `/properties/${other.id}/settings/danger`, search: {} }
    expect(workspaceProperty([first], list, page, [other])).toBe(other)
    expect(workspaceProperty([first], profile, page, [other])).toBe(first)
  })

  it('does not choose between properties on an organization-wide page or a fresh Profile', () => {
    const all = { pathname: '/properties', search: {} }
    expect(workspaceProperty(properties, all, inbox)).toBeUndefined()
    expect(workspaceProperty(properties, profile, all)).toBeUndefined()
    expect(workspaceProperty(properties, profile, null)).toBeUndefined()
    expect(
      workspaceProperty(properties, { pathname: '/settings/members', search: {} }, inbox),
    ).toBeUndefined()
  })

  it('uses the explicit notification scope only while it is accessible', () => {
    const location = {
      pathname: '/settings/notifications',
      search: { propertyId: other.id },
    }
    expect(workspaceProperty(properties, location, inbox)).toBe(other)
    expect(workspaceProperty([first], location, inbox)).toBeUndefined()
  })
})

describe('destinations shared by the sidebar and page finder', () => {
  const gates = { has: () => false, refusal: () => null }
  it('opens the settings list from a phone menu, and a settings page otherwise', () => {
    const settings = (phone?: boolean) =>
      managerGroups(first.id, 2, '', () => true, gates, phone)
        .flatMap((g) => g.items)
        .find((r) => r.key === 'settings')?.link
    expect(settings(true)).toEqual({ to: '/settings' })
    expect(settings()).toEqual({
      to: '/properties/$propertyId/settings/profile',
      params: { propertyId: first.id },
    })
  })

  it('preserves Inbox search only when reselecting the displayed Inbox', () => {
    const inboxLink = (section: string) =>
      managerGroups(first.id, 2, section, () => true, gates)
        .flatMap((g) => g.items)
        .find((r) => r.key === 'reviews')?.link
    expect(inboxLink('inbox')).toEqual({ to: '/inbox', search: true })
    expect(inboxLink('reviews')).toEqual({
      to: '/properties/$propertyId/reviews',
      params: { propertyId: first.id },
      search: true,
    })
    expect(inboxLink('guests')?.search).toBeUndefined()
  })

  it('keeps the manager directory available without staff accounts and excludes gated destinations', () => {
    const rows = managerGroups(
      first.id,
      2,
      'dashboard',
      (p) => p === 'member.list',
      gates,
    ).flatMap((g) => g.items)
    expect(rows.find((r) => r.key === 'people')?.link).toEqual({
      to: '/properties/$propertyId/people',
      params: { propertyId: first.id },
    })
    expect(rows.filter((r) => !r.link).map((r) => r.key)).toEqual(['goals', 'portals'])
  })
  it('requires both staff access and the feature for a staff-only directory', () => {
    const team = (enabled: boolean) =>
      managerGroups(first.id, 2, 'people', (p) => p === 'staff.read', {
        ...gates,
        has: () => enabled,
      })
        .flatMap((g) => g.items)
        .find((r) => r.key === 'people')?.link
    expect(team(false)).toBeNull()
    expect(team(true)?.params?.propertyId).toBe(first.id)
  })
  it('offers the all-property team link only to authorized administrators of multiple properties', () => {
    const team = (count: number, admin: boolean) =>
      managerGroups(
        undefined,
        count,
        '',
        (p) => p === 'member.list' || (admin && p === 'organization.update'),
        gates,
      )
        .flatMap((g) => g.items)
        .find((r) => r.key === 'people')?.link
    expect(team(1, true)).toBeNull()
    expect(team(2, false)).toBeNull()
    expect(team(2, true)).toEqual({ to: '/settings/members' })
  })
})
