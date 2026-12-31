import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NotificationsSettingsPage } from '#/contexts/feed/preferences/ui/notifications-settings-page'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { createKeys, propertyKeys, portalKeys } from '#/shared/queries/query-keys'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { createRouteHarness } from '#/routes/route-harness'
import {
  notificationUserSettingsQuery,
  propertiesQuery,
} from '#/routes/-queries/route-queries'

type SettingsPageProps = ComponentProps<typeof NotificationsSettingsPage>
const settingsPage = vi.hoisted(() => ({ props: null as SettingsPageProps | null }))

vi.mock('#/contexts/feed/server/notifications', () => ({
  getNotificationUserSettingsFn: vi.fn(),
  getNotificationPreferencesFn: vi.fn(),
  updateNotificationPreferenceFn: vi.fn(),
  updateNotificationDefaultFn: vi.fn(),
  updateNotificationQuietHoursFn: vi.fn(),
  resetNotificationPropertyCategoryFn: vi.fn(),
}))
vi.mock('#/contexts/feed/preferences/ui/notifications-settings-page', () => ({
  NotificationsSettingsPage: (props: SettingsPageProps) => {
    settingsPage.props = props
    return props.recipients ?? null
  },
}))
vi.mock('#/shared/auth/controlled-route-check', () => ({
  checkControlledRoute: vi.fn(),
}))

import {
  resetNotificationPropertyCategoryFn,
  updateNotificationQuietHoursFn,
} from '#/contexts/feed/server/notifications'
import { Route } from './notifications'

afterEach(() => {
  vi.restoreAllMocks()
})

const PROPERTY_ID = '0b9d7c1a-3e5f-4b2a-8c6d-1e2f3a4b5c6d'

/** The route's search reader, as the router calls it. */
const readSearch = Route.options.validateSearch as (
  search: Record<string, unknown>,
) => Readonly<{ propertyId?: string }>

describe('Notification settings address', () => {
  it('reads the property whose preferences are being edited', () => {
    expect(readSearch({ propertyId: PROPERTY_ID })).toEqual({ propertyId: PROPERTY_ID })
  })

  // The router reads `?propertyId=42` as a number, and a Property's id is a
  // UUID. The page then opens on personal defaults, as it does for an id
  // that is not in the list.
  it('drops a property it cannot read instead of failing the page', () => {
    expect(readSearch({ propertyId: 42 })).toEqual({})
    expect(readSearch({ propertyId: 'property-1' })).toEqual({})
  })
})

describe('Who receives alerts for the selected property', () => {
  async function renderRecipients({
    propertyId = PROPERTY_ID,
    reviewIds = ['user-1', 'former'],
    missingManager = false,
    memberList = true,
    portalRead = true,
    portalEnabled = true,
    propertyRead = true,
    failed = '',
    admin = true,
  } = {}) {
    const { provide, context, queryClient } = await createRouteHarness({
      authz: {
        effectivePermissions: [
          'notification.read',
          ...(propertyRead ? ['property.read' as const] : []),
          ...(memberList ? ['member.list' as const] : []),
          ...(portalRead ? ['portal.read' as const] : []),
        ],
        scopeByPermission: {},
      },
      capabilities: { allowed: portalEnabled ? ['portal.read'] : [], refused: [] },
    })
    const scope = tenantScope(context)
    const { notificationKeys, identityKeys } = createKeys(scope)
    queryClient.setQueryData([...propertiesQuery.queryKey], {
      properties: [{ id: PROPERTY_ID, name: 'Riverside', lifecycleState: 'active' }],
    })
    queryClient.setQueryData([...notificationKeys.preferences('organization-1')], {
      preferences: [],
      categoryDefaults: [],
      propertyWindows: [],
    })
    queryClient.setQueryData([...notificationUserSettingsQuery(scope).queryKey], {
      timezone: 'UTC',
    })
    queryClient.setQueryData([...identityKeys.members()], {
      members: [
        {
          userId: 'user-1',
          name: 'Ana',
          role: admin ? 'AccountAdmin' : 'PropertyManager',
        },
        ...(missingManager
          ? []
          : [{ userId: 'manager', name: 'Sam', role: 'PropertyManager' }]),
        { userId: 'former', name: 'Retired manager', role: 'PropertyManager' },
      ],
    })
    const managerKey = propertyKeys.responsibleManagers(PROPERTY_ID)
    queryClient.setQueryData([...managerKey], {
      assignments: reviewIds.map((userId) => ({ userId })),
      eligibleManagers: [
        { userId: 'user-1', role: admin ? 'AccountAdmin' : 'PropertyManager' },
        { userId: 'manager', role: 'PropertyManager' },
      ],
    })
    const portal = {
      propertyId: PROPERTY_ID,
      publicationState: 'published',
      skipPrivateRating: false,
      responsibleManagerUserIds: ['manager', 'former'],
    }
    queryClient.setQueryData([...portalKeys.overview(PROPERTY_ID)], {
      portals: [
        { ...portal, portalId: 'one', name: 'Front desk' },
        {
          ...portal,
          portalId: 'two',
          name: 'Entrance',
          responsibleManagerUserIds: ['former'],
        },
        { ...portal, portalId: 'three', name: 'Elsewhere', propertyId: 'another' },
        { ...portal, portalId: 'four', name: 'Old code', publicationState: 'archived' },
        {
          ...portal,
          portalId: 'five',
          name: 'Courtyard',
          responsibleManagerUserIds: ['user-1'],
        },
      ],
    })
    if (failed) {
      await queryClient.prefetchQuery({
        queryKey: failed === 'portals' ? portalKeys.overview(PROPERTY_ID) : managerKey,
        queryFn: async () => {
          throw new Error('Access lost')
        },
      })
    }
    vi.spyOn(Route, 'useSearch').mockReturnValue({ propertyId })
    const component = Route.options.component
    if (!component) throw new Error('Missing notification settings page')
    return renderToStaticMarkup(provide(createElement(component)))
  }

  it('distinguishes personal review alerts, eligible portal recipients and admin fallback', async () => {
    const html = await renderRecipients()
    expect(html).toMatch(/Review alerts<\/dt><dd[^>]*>You</)
    expect(html).toMatch(/Front desk<\/dt><dd[^>]*>Sam</)
    expect(html).toMatch(
      /Entrance<\/dt><dd[^>]*>Account admins by default \(including you\)</,
    )
    expect(html).toMatch(/Courtyard<\/dt><dd[^>]*>You</)
    expect(html).not.toMatch(/Retired manager|Elsewhere|Old code/)
    expect(html).toContain('View Team')
  })

  it('shows admin fallback for reviews even with a former manager still assigned', async () => {
    expect(await renderRecipients({ reviewIds: ['former'] })).toMatch(
      /Review alerts<\/dt><dd[^>]*>Account admins by default \(including you\)</,
    )
  })

  it('keeps eligible review and portal recipients missing from the directory', async () => {
    const html = await renderRecipients({ reviewIds: ['manager'], missingManager: true })
    expect(html).toMatch(/Review alerts<\/dt><dd[^>]*>Another manager</)
    expect(html).toMatch(/Front desk<\/dt><dd[^>]*>Another manager</)
    expect(html).not.toContain('Retired manager')
  })

  it('does not count an unassigned property manager as an admin recipient', async () => {
    const html = await renderRecipients({ reviewIds: [], admin: false })
    expect(html).toMatch(/Review alerts<\/dt><dd[^>]*>Account admins by default</)
    expect(html).not.toContain('including you')
  })

  it('shows other recipients when the reader is eligible but unassigned', async () => {
    expect(await renderRecipients({ reviewIds: ['manager'] })).toMatch(
      /Review alerts<\/dt><dd[^>]*>Sam</,
    )
  })

  it('withholds cached names and Team when the member directory is unavailable to this role', async () => {
    const html = await renderRecipients({ memberList: false })
    expect(html).toContain('Front desk')
    expect(html).not.toMatch(/Sam|View Team/)
  })

  it.each([{ portalRead: false }, { portalEnabled: false }])(
    'hides cached portal details when %o',
    async (access) => {
      const html = await renderRecipients(access)
      expect(html).toContain('Review alerts')
      expect(html).not.toMatch(/Front desk|Sam|Courtyard/)
    },
  )

  it.each([{ propertyRead: false }, { propertyId: 'stale' }])(
    'hides assignments outside the visible property scope when %o',
    async (access) => {
      expect(await renderRecipients(access)).not.toMatch(
        /Review alerts|Front desk|Sam|View Team/,
      )
    },
  )

  it('withholds stale assignments and fallback after a failed eligibility read', async () => {
    const html = await renderRecipients({ failed: 'managers' })
    expect(html).toContain('Try again')
    expect(html).not.toMatch(/Account admins|Front desk|Sam/)
  })

  it('keeps review alerts visible while a failed portal read hides cached portal names', async () => {
    const html = await renderRecipients({ failed: 'portals' })
    expect(html).toMatch(/Review alerts<\/dt><dd[^>]*>You</)
    expect(html).toContain('Try again')
    expect(html).not.toMatch(/Front desk|Sam|Courtyard/)
  })
})

// Both send the versions the person reviewed, so a refusal means this page is behind:
// a choice made from the bell, an email link or another tab. Without a new read, every
// later confirmation repeats the same versions and is refused again.
describe('a refused reset to the personal defaults', () => {
  const refused = new ServerFunctionError(
    'NotificationError',
    'Your choices changed. Refresh and review them again.',
    'invalid_input',
    400,
  )

  async function openSettings() {
    const { provide, context, queryClient } = await createRouteHarness()
    const scope = tenantScope(context)
    const preferencesKey =
      createKeys(scope).notificationKeys.preferences('organization-1')
    const userSettingsKey = notificationUserSettingsQuery(scope).queryKey
    queryClient.setQueryData([...propertiesQuery.queryKey], { properties: [] })
    queryClient.setQueryData([...preferencesKey], {
      preferences: [],
      categoryDefaults: [],
      propertyWindows: [],
    })
    queryClient.setQueryData([...userSettingsKey], { timezone: 'UTC' })
    vi.spyOn(Route, 'useSearch').mockReturnValue({})
    const component = Route.options.component
    if (!component) throw new Error('Missing notification settings page')
    renderToStaticMarkup(provide(createElement(component)))
    if (!settingsPage.props) throw new Error('The settings page did not render')
    return {
      page: settingsPage.props,
      isStale: (key: readonly unknown[]) =>
        queryClient.getQueryState([...key])?.isInvalidated,
      preferencesKey,
      userSettingsKey,
    }
  }

  it('reads the choices again after a refused channel reset', async () => {
    vi.mocked(resetNotificationPropertyCategoryFn).mockRejectedValue(refused)
    const { page, isStale, preferencesKey } = await openSettings()

    await expect(
      page.resetPropertyCategory({
        data: {
          propertyId: PROPERTY_ID,
          category: 'low_ratings',
          channel: 'email',
          preferenceId: PROPERTY_ID,
          updatedAt: '2026-12-01T00:00:00.000Z',
          defaultUpdatedAt: null,
        },
      }),
    ).rejects.toBe(refused)

    expect(isStale(preferencesKey)).toBe(true)
  })

  it('reads both quiet-hours records again after a refused save', async () => {
    vi.mocked(updateNotificationQuietHoursFn).mockRejectedValue(refused)
    const { page, isStale, preferencesKey, userSettingsKey } = await openSettings()

    await expect(
      page.updateQuietHours({ data: {} } as Parameters<typeof page.updateQuietHours>[0]),
    ).rejects.toBe(refused)

    expect(isStale(preferencesKey)).toBe(true)
    expect(isStale(userSettingsKey)).toBe(true)
  })
})
