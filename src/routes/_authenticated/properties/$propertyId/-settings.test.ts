import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceSettingsNav } from '#/components/layout/workspace-settings-nav'
import { createRouteHarness, runRouteHook } from '#/routes/route-harness'
import {
  propertiesQuery,
  propertyQuery,
  propertySetupQuery,
} from '#/routes/-queries/route-queries'
import type { Permission } from '#/shared/domain/permissions'
import { Route } from './settings'
import { Route as Google } from './settings/google'
import { Route as SettingsIndex } from './settings/index'

const leaf = vi.hoisted(() => ({ pathname: '/' }))

// The layout has no matched child here, so the leaf on screen is each test's to
// name. Its Google section is rendered separately.
vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  Outlet: () => null,
  useMatches: ({ select }: { select: (matches: readonly unknown[]) => unknown }) =>
    select([leaf]),
}))
vi.mock('#/components/layout/workspace-settings-nav', () => ({
  WorkspaceSettingsNav: ({
    property,
    propertyCount,
  }: Parameters<typeof WorkspaceSettingsNav>[0]) =>
    `sections:${property?.id ?? 'none'}:${property?.name ?? 'none'} count:${propertyCount}`,
}))

afterEach(() => {
  leaf.pathname = '/'
  vi.restoreAllMocks()
})

it('opens Property settings on Profile when only the Team step is open', async () => {
  const { queryClient } = await createRouteHarness()
  const params = { propertyId: 'a' }
  queryClient.setQueryData([...propertySetupQuery(params.propertyId).queryKey], {
    propertyId: params.propertyId,
    steps: [
      { key: 'responsible_manager', status: 'pending', section: 'people', asked: true },
    ],
  })

  await expect(
    runRouteHook(SettingsIndex.options.beforeLoad, { params, context: { queryClient } }),
  ).rejects.toMatchObject({
    options: { to: '/properties/$propertyId/settings/profile', params, replace: true },
  })
})

it.each(['failed read', 'incomplete status'])(
  'keeps the busy Google retry button after a %s',
  async (first) => {
    const { provide, queryClient } = await createRouteHarness()
    const propertyId = 'a'
    vi.spyOn(Google, 'useParams').mockReturnValue({ propertyId })
    const component = Google.options.component
    if (!component) throw new Error('Missing Google settings')
    const render = () => renderToStaticMarkup(provide(createElement(component)))
    queryClient.setQueryData([...propertyQuery(propertyId).queryKey], {
      property: {
        id: propertyId,
        lifecycleState: 'active',
        googleBindingState: 'active',
      },
    })
    const { queryKey } = propertySetupQuery(propertyId)
    const error = new Error('Setup unavailable')
    const held = Promise.withResolvers<never>()
    const queryFn = vi.fn<() => Promise<never>>().mockReturnValue(held.promise)
    if (first === 'failed read') {
      queryFn.mockRejectedValueOnce(error)
      await expect(queryClient.fetchQuery({ queryKey, queryFn })).rejects.toBe(error)
    } else {
      queryClient.setQueryData([...queryKey], {
        propertyId,
        steps: [{ key: 'google_linked', status: 'pending' }],
      })
    }
    const retry = queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 })
    try {
      const pending = render()
      expect(pending).toContain('Try again')
      expect(pending).toContain('aria-busy="true"')
      expect(pending).not.toContain('Checking…')
    } finally {
      held.reject(error)
      await expect(retry).rejects.toBe(error)
    }
  },
)

it('shows only this property’s Google readiness and keeps account management out of the manager view', async () => {
  const { provide, queryClient } = await createRouteHarness({
    role: 'PropertyManager',
    authz: { effectivePermissions: ['property.read'], scopeByPermission: {} },
  })
  const component = Google.options.component
  if (!component) throw new Error('Missing Google settings')
  const params = vi.spyOn(Google, 'useParams')
  const render = (propertyId: string) => {
    params.mockReturnValue({ propertyId })
    return renderToStaticMarkup(provide(createElement(component)))
  }
  for (const id of ['a', 'b']) {
    queryClient.setQueryData([...propertyQuery(id).queryKey], {
      property: { id, name: id, lifecycleState: 'active', googleBindingState: 'active' },
    })
    queryClient.setQueryData([...propertySetupQuery(id).queryKey], {
      propertyId: id,
      steps: [
        id === 'a'
          ? {
              key: 'google_linked',
              status: 'needs_admin',
              googleIssue: 'reauth_required',
            }
          : { key: 'google_linked', status: 'complete' },
      ],
    })
  }
  const reconnect = render('a')
  expect(reconnect).toContain('Reconnect needed')
  expect(reconnect).toMatch(/account admin/i)
  expect(reconnect).not.toContain('href="/settings/integrations"')
  expect(reconnect).not.toContain('Reviews sync from')
  const healthy = render('b')
  expect(healthy).toContain('Linked to Google')
  expect(healthy).not.toContain('Reconnect needed')
})

it('shows where the Inbox starts once a property was linked, and the choice only to an editor', async () => {
  const component = Google.options.component
  if (!component) throw new Error('Missing Google settings')
  vi.spyOn(Google, 'useParams').mockReturnValue({ propertyId: 'a' })
  const render = async (googleBindingState: string, permissions: Permission[]) => {
    const { provide, queryClient } = await createRouteHarness({
      role: 'PropertyManager',
      authz: { effectivePermissions: permissions, scopeByPermission: {} },
    })
    queryClient.setQueryData([...propertyQuery('a').queryKey], {
      property: {
        id: 'a',
        lifecycleState: 'active',
        googleBindingState,
        timezone: 'America/New_York',
        createdAt: new Date('2026-08-12T12:00:00.000Z'),
        inboxStartsAt: new Date('2026-07-13T04:00:00.000Z'),
        inboxHistory: null,
      },
    })
    return renderToStaticMarkup(provide(createElement(component)))
  }

  const reader = await render('disconnected', ['property.read'])
  expect(reader).toContain('The Inbox starts on July 13, 2026.')
  expect(reader).not.toContain('Save Inbox start')
  expect(await render('active', ['property.read', 'property.update'])).toContain(
    'Save Inbox start',
  )
  expect(await render('unbound', ['property.read', 'property.update'])).not.toContain(
    'Inbox start',
  )
})

it.each([
  ['replies', true],
  ['profile', false],
  ['danger', false],
] as const)(
  'names an open setup step only on the page that finishes it: %s',
  async (section, shown) => {
    const { provide, queryClient } = await createRouteHarness()
    const property = { id: 'a', name: 'Harbor', lifecycleState: 'active' }
    queryClient.setQueryData([...propertyQuery('a').queryKey], { property })
    queryClient.setQueryData([...propertiesQuery.queryKey], { properties: [property] })
    queryClient.setQueryData([...propertySetupQuery('a').queryKey], {
      propertyId: 'a',
      steps: [
        { key: 'google_linked', status: 'complete', section: 'google' },
        { key: 'reply_language', status: 'pending', section: 'replies' },
      ],
    })
    leaf.pathname = `/properties/a/settings/${section}`
    vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
    const component = Route.options.component
    if (!component) throw new Error('Missing property settings page')

    const page = renderToStaticMarkup(provide(createElement(component)))

    expect(page.includes('Finish setting up this property')).toBe(shown)
    expect(page.includes('Choose a reply language')).toBe(shown)
    // It is the only open step, so there are no others to go and see.
    expect(page).not.toContain('open steps')
  },
)

it.each(['active', 'archived', 'disconnected'])(
  'keeps the open property’s own sections in the menu while it is %s',
  async (lifecycleState) => {
    const { provide, queryClient } = await createRouteHarness()
    const property = { id: 'a', name: 'Harbor', lifecycleState }
    queryClient.setQueryData([...propertyQuery('a').queryKey], { property })
    queryClient.setQueryData([...propertiesQuery.queryKey], {
      properties: [property, { id: 'b', name: 'Bayside', lifecycleState: 'active' }],
    })
    vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
    const component = Route.options.component
    if (!component) throw new Error('Missing property settings page')

    const page = renderToStaticMarkup(provide(createElement(component)))

    expect(page).toContain('sections:a:Harbor')
    // A removed property is not one of the workspace's own.
    expect(page).toContain(`count:${lifecycleState === 'active' ? 2 : 1}`)
  },
)
