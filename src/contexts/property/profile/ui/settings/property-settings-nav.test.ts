import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { WorkspaceSettingsNav } from '#/components/layout/workspace-settings-nav'
import { propertySettingsNavItems } from './property-settings-nav'
import { visiblePropertySettingsSections } from './property-settings-sections'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000101'
const SECTIONS = visiblePropertySettingsSections(() => true)

// The nav reads the section of the page ON SCREEN, so the router must have
// presented a match for the address: a splat route answers every address.
async function renderAt(section: string): Promise<string> {
  const root = createRootRoute()
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
    beforeLoad: () => ({
      role: 'AccountAdmin',
      authz: {
        effectivePermissions: [
          'property.read',
          'organization.update',
          'member.list',
          'ai.manage',
        ],
        scopeByPermission: {},
      },
    }),
  })
  const page = createRoute({ getParentRoute: () => authenticated, path: '$' })
  const router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([page])]),
    history: createMemoryHistory({
      initialEntries: [`/properties/${PROPERTY_ID}/settings/${section}`],
    }),
  })
  await router.load()
  return renderToStaticMarkup(
    createElement(RouterContextProvider, {
      router,
      children: createElement(WorkspaceSettingsNav, {
        property: { id: PROPERTY_ID, name: 'Harbor' },
        propertyCount: 2,
      }),
    }),
  )
}

describe('propertySettingsNavItems', () => {
  const items = propertySettingsNavItems(PROPERTY_ID, SECTIONS)

  it('is one item per visible section, in setup order, with its description', () => {
    expect(items.map((item) => item.key)).toEqual(SECTIONS.map((s) => s.key))
    expect(items.map((item) => item.summary)).toEqual(SECTIONS.map((s) => s.description))
  })

  it('links each section to its own route for this property', () => {
    expect(items.find((item) => item.key === 'ai')).toMatchObject({
      to: '/properties/$propertyId/settings/ai',
      params: { propertyId: PROPERTY_ID },
    })
  })

  it('sets the Danger zone apart in a group of its own', () => {
    const grouped = items.filter((item) => item.group !== undefined)

    expect(grouped.map((item) => item.key)).toEqual(['danger'])
  })
})

describe('Property settings in the workspace menu', () => {
  it('marks the open section current, from the page on screen', async () => {
    const html = await renderAt('ai')

    expect(html.match(/aria-current="page"/gu)).toHaveLength(1)
    const open = /<a [^>]*aria-current="page"[^>]*>/u.exec(html)?.[0] ?? ''
    expect(open).toContain(`href="/properties/${PROPERTY_ID}/settings/ai"`)
  })

  it('draws the same layout whichever section is open, so no row moves when one is chosen', async () => {
    // The Danger zone used to lose its 16px offset while it was the open section.
    // Layout cannot depend on the open section if the markup differs only by the
    // attribute the styles read.
    const withoutCurrent = (html: string) => html.replace(/ aria-current="page"/gu, '')

    expect(withoutCurrent(await renderAt('danger'))).toBe(
      withoutCurrent(await renderAt('profile')),
    )
  })

  it('keeps the property Team separate from the account directory and personal settings', async () => {
    const html = await renderAt('profile')

    expect(html).toContain(`href="/properties/${PROPERTY_ID}/people"`)
    expect(html).toContain('href="/settings/members"')
    expect(html).toContain('href="/settings/profile"')
    expect(html).toContain('Harbor')
    expect(html).toContain('Only you')
    expect(html).toContain('All properties')
  })
})
