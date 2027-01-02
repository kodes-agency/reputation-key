// What the stories of the manager sidebar and those of its phone bar share: the
// properties, a router parked on any address, and the frame a sidebar needs.
import type { Decorator } from '@storybook/react'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router'
import { useRef, useState, type ReactNode } from 'react'
import { userEvent, within } from 'storybook/test'
import type { getLastVisitCountFn } from '#/contexts/reputation/server/inbox'
import type { Role } from '#/shared/domain/roles'
import { SidebarStoryProvider } from './SidebarStoryProvider'

export const organizationName = 'Avela Hospitality'
export const manager = {
  id: 'manager',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: null,
}

export const acmeHotelId = '10000000-0000-4000-8000-000000000001'

export const globexId = '10000000-0000-4000-8000-000000000002'
/** A property that is not there: an old link, or one of another organization. */
export const unknownId = '10000000-0000-4000-8000-00000000dead'
export const properties = [
  {
    id: acmeHotelId,
    name: 'Acme Hotel',
    slug: 'acme-hotel',
  },
  {
    id: globexId,
    name: 'Globex HQ',
    slug: 'globex-hq',
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    name: 'Initech Offices',
    slug: 'initech-offices',
  },
]

// InboxNewBadge calls useActionMutation(useServerFn(getNewCount)); a plain callable cast
// to the server-fn brand resolves identically to the inbox page story.
export const lastVisitCountZero = (async () => 0) as unknown as typeof getLastVisitCountFn

export const oneProperty = {
  properties: properties.slice(0, 1),
  organizationName,
  getLastVisitCount: lastVisitCountZero,
}

export const oneRemovedProperty = {
  ...oneProperty,
  properties: properties.slice(1),
  removed: properties.slice(0, 1),
}

export const inSidebar: Decorator = (Story, context) => (
  <SidebarStoryProvider
    initiallyOpen={context.parameters.sidebarDefaultOpen !== false}
    style={{ minHeight: '100vh' }}
  >
    <Story />
  </SidebarStoryProvider>
)

// withRole, but the memory router boots on a custom URL — lets usePropertyId()
// resolve a property via the ?propertyId= search param while the index route
// still mounts the story. Identical structure to withRole (only initialEntries
// differs), so it composes with the global RouterDecorator the same way.
export function withRoleAt(role: Role, initialUrl: string) {
  return function AuthedRouterAt(Story: () => ReactNode) {
    const storyRef = useRef(Story)
    storyRef.current = Story
    const [router] = useState(() => {
      const root = createRootRouteWithContext<{
        role: Role
        user: typeof manager
        activeOrganization: { id: string }
      }>()({
        component: Outlet,
      })
      const authed = createRoute({
        getParentRoute: () => root,
        id: '/_authenticated',
        component: Outlet,
      })
      function StorySurface() {
        const location = useRouterState({
          select: (state) => `${state.location.pathname}${state.location.searchStr}`,
        })
        return (
          <>
            <output data-testid="story-location" className="sr-only">
              {location}
            </output>
            {storyRef.current()}
          </>
        )
      }
      const index = createRoute({
        getParentRoute: () => authed,
        path: '/',
        component: StorySurface,
      })
      const inbox = createRoute({
        getParentRoute: () => authed,
        path: '/inbox',
        component: StorySurface,
      })
      const overview = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId',
        component: StorySurface,
      })
      const guests = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/guests',
        component: StorySurface,
      })
      const reviews = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/reviews',
        component: StorySurface,
      })
      const portals = createRoute({
        getParentRoute: () => authed,
        path: '/portals',
        component: StorySurface,
      })
      const propertyList = createRoute({
        getParentRoute: () => authed,
        path: '/properties',
        component: StorySurface,
      })
      const propertyPortals = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/portals',
        component: StorySurface,
      })
      const propertyPortal = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/portals/$portalId',
        component: StorySurface,
      })
      const propertyLook = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/portals/look',
        component: StorySurface,
      })
      const propertyPeople = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/people',
        component: StorySurface,
      })
      const propertySettings = createRoute({
        getParentRoute: () => authed,
        path: '/properties/$propertyId/settings/danger',
        component: StorySurface,
      })
      const notifications = createRoute({
        getParentRoute: () => authed,
        path: '/notifications',
        component: StorySurface,
      })
      const settingsList = createRoute({
        getParentRoute: () => authed,
        path: '/settings',
        component: StorySurface,
      })
      const profile = createRoute({
        getParentRoute: () => authed,
        path: '/settings/profile',
        component: StorySurface,
      })
      const members = createRoute({
        getParentRoute: () => authed,
        path: '/settings/members',
        component: StorySurface,
      })
      const notificationSettings = createRoute({
        getParentRoute: () => authed,
        path: '/settings/notifications',
        component: StorySurface,
      })
      const tree = root.addChildren([
        authed.addChildren([
          index,
          inbox,
          overview,
          guests,
          reviews,
          portals,
          propertyList,
          propertyPortals,
          propertyPortal,
          propertyLook,
          propertyPeople,
          propertySettings,
          notifications,
          settingsList,
          profile,
          members,
          notificationSettings,
        ]),
      ])
      return createRouter({
        routeTree: tree,
        history: createMemoryHistory({ initialEntries: [initialUrl] }),
        context: { role, user: manager, activeOrganization: { id: 'avela' } },
      })
    })
    return <RouterProvider router={router} />
  }
}

/** Opens the app tile (named by the property in view) and chooses a property. */
export async function chooseFromTile(
  canvasElement: HTMLElement,
  tile: RegExp,
  property: RegExp,
) {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('button', { name: tile }))
  const page = within(canvasElement.ownerDocument.body)
  await userEvent.click(await page.findByRole('menuitem', { name: property }))
  return { canvas, page }
}
