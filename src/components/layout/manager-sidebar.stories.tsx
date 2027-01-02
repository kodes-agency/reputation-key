// Storybook stories for ManagerSidebar — the PropertyManager+ app chrome.
// ManagerSidebar does not check the role itself (the authenticated route picks
// it for PropertyManager+ via hasRole), but it is stateful: usePropertyId()
// resolves the active property from the URL (a /properties/$id segment OR a
// ?propertyId= search param) and useActiveSection() highlights the matching
// nav entry. With no property selected, the property-scoped entries ask which
// property, Reviews opens the organization-wide Inbox, and the switcher shows
// the "Select property" prompt.
//
// To exercise the property-selected state we park the memory router on
// /?propertyId=<id> — usePropertyId's search-param fallback resolves it, so the
// index route still mounts the story (no splat route needed).
//
// getNewCount is a prop (Phase-1 fn-as-prop channel) consumed by InboxNewBadge
// via useActionMutation(useServerFn(...)). useServerFn just invokes the fn directly, so
// a plain callable cast to the fn brand resolves without RPC — the same
// double-cast every inbox story uses. No value import from #/contexts/*/server/**.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { useEffect } from 'react'
import { useSidebar } from '#/components/ui/sidebar'
import { withRole } from '../../../.storybook/AuthedRouterDecorator'
import type { getLastVisitCountFn } from '#/contexts/reputation/server/inbox'
import { ManagerSidebar } from './manager-sidebar'
import {
  acmeHotelId,
  chooseFromTile,
  inSidebar,
  lastVisitCountZero,
  oneProperty,
  oneRemovedProperty,
  organizationName,
  properties,
  unknownId,
  withRoleAt,
} from '../../../.storybook/manager-sidebar-story-kit'
import { appLocationStore } from './shell-continuity'

// A count of its own, cast as the one in the kit is.
const lastVisitCountWithBadge = (async () => 5) as unknown as typeof getLastVisitCountFn

const meta: Meta<typeof ManagerSidebar> = {
  title: 'Layout/ManagerSidebar',
  component: ManagerSidebar,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [inSidebar],
}
export default meta
type Story = StoryObj<typeof ManagerSidebar>

// A property is selected (?propertyId=) → switcher shows it, nav enabled, and
// the new-count badge (mocked to 5) mounts on the Reviews entry.
export const AsPropertyManager: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountWithBadge },
  decorators: [withRoleAt('PropertyManager', `/?propertyId=${properties[0].id}`)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Property switcher shows the active property.
    expect(await canvas.findByText(/acme hotel/i)).toBeInTheDocument()
    // Nav entries render enabled (propertyId is set). Use findBy to tolerate async render.
    for (const entry of [
      /^overview$/i,
      /^reviews inbox$/i,
      /^team$/i,
      /^portals$/i,
      /^goals$/i,
    ]) {
      expect(await canvas.findByText(entry)).toBeInTheDocument()
    }
    expect(canvas.queryByText(/^leaderboard$/i)).toBeNull()
    // New-count badge resolves from the mock (async) → "5".
    expect(await canvas.findByText(/^5$/)).toBeInTheDocument()
  },
}

// AccountAdmin also sees this sidebar (route renders it for PropertyManager+).
// Identical chrome — documents the role reaches the same nav.
export const AsAccountAdmin: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('AccountAdmin', `/?propertyId=${properties[0].id}`)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText(/acme hotel/i)).toBeInTheDocument()
    expect(await canvas.findByText(/^overview$/i)).toBeInTheDocument()
  },
}

export const PersonalPageWithOneProperty: Story = {
  args: oneProperty,
  decorators: [withRoleAt('PropertyManager', '/notifications')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('button', { name: /acme hotel/i })).toBeVisible()
    const overview = canvas.getByRole('link', { name: 'Overview' })
    expect(overview).toHaveAttribute('href', `/properties/${acmeHotelId}`)
    expect(overview).not.toHaveAttribute('aria-current')
    expect(canvas.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      `/properties/${acmeHotelId}/settings/profile`,
    )
  },
}

export const AllPropertiesFromNotifications: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', '/notifications')],
  play: async ({ canvasElement }) => {
    const { canvas } = await chooseFromTile(
      canvasElement,
      /all properties/i,
      /^all properties/i,
    )
    await waitFor(() =>
      expect(canvas.getByTestId('story-location')).toHaveTextContent('/properties'),
    )
  },
}

export const RemovedPropertySettings: Story = {
  args: oneRemovedProperty,
  decorators: [withRoleAt('AccountAdmin', `/properties/${acmeHotelId}/settings/danger`)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('link', { name: /^overview$/i })).toHaveAttribute(
      'href',
      `/properties/${acmeHotelId}`,
    )
    await userEvent.click(canvas.getByRole('button', { name: /acme hotel/i }))
    const menu = within(canvasElement.ownerDocument.body)
    expect(await menu.findByRole('menuitem', { name: /globex hq/i })).toBeVisible()
    expect(menu.queryByRole('menuitem', { name: /acme hotel/i })).toBeNull()
  },
}

/** No property in the URL: the switcher prompts for one. */
async function expectNoPropertyChrome(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(await canvas.findByText(/^select property$/i)).toBeInTheDocument()
  expect(await canvas.findByText(/^overview$/i)).toBeInTheDocument()
  return canvas
}

const PROPERTY_ROWS = [
  'Overview',
  'Customer voice',
  'Ratings',
  'Google profile',
  'Goals',
  'Team',
]

/** Every row that needs a property opens the same question, and Escape leaves it. */
async function expectRowsAskWhichProperty(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const page = within(canvasElement.ownerDocument.body)
  for (const name of PROPERTY_ROWS) {
    await userEvent.click(await canvas.findByRole('button', { name }))
    const question = await page.findByRole('dialog', { name: 'Which property?' })
    expect(within(question).getAllByRole('option')).toHaveLength(properties.length)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(question).not.toBeInTheDocument())
  }
}

// Landed without a property in the URL (e.g. on /properties index) → switcher
// shows "Select property", the property-scoped entries ask which property, and
// Reviews opens the Inbox at the only scope there is: All properties.
export const NoPropertySelected: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', '/')],
  play: async ({ canvasElement }) => {
    const canvas = await expectNoPropertyChrome(canvasElement)
    const reviews = await canvas.findByRole('link', { name: /^reviews inbox$/i })
    expect(reviews).toHaveAttribute('href', '/inbox')
    expect(canvas.queryByRole('link', { name: /^team$/i })).toBeNull()
    // Portals opens All properties, the Organization's Portals grouped by Property.
    expect(await canvas.findByRole('link', { name: /^portals$/i })).toHaveAttribute(
      'href',
      '/portals',
    )
    await expectRowsAskWhichProperty(canvasElement)
  },
}

// The All properties page has no property id by design. Portals is the active
// entry and links to itself; the entries that need one ask which. The tile
// names the Organization with "All properties" under it (board 10).
export const PortalsAllProperties: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', '/portals')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText(/^overview$/i)).toBeInTheDocument()
    expect(
      await canvas.findByRole('button', {
        name: 'Avela Hospitality, all properties. Switch to a property',
      }),
    ).toBeInTheDocument()
    expect(canvas.getByText('All properties')).toBeInTheDocument()
    expect(canvas.queryByText(/^select property$/i)).toBeNull()
    const portals = await canvas.findByRole('link', { name: /^portals$/i })
    expect(portals).toHaveAttribute('data-active', 'true')
    expect(portals).toHaveAttribute('href', '/portals')
    expect(
      await canvas.findByRole('link', { name: /^reviews inbox$/i }),
    ).not.toHaveAttribute('data-active', 'true')
    expect(canvas.queryByRole('link', { name: /^team$/i })).toBeNull()
    expect(canvas.queryByRole('link', { name: /^goals$/i })).toBeNull()
    await expectRowsAskWhichProperty(canvasElement)

    // The scope in view is marked, and the property list stays one click away.
    await userEvent.click(canvas.getByRole('button', { name: /all properties/i }))
    const page = within(canvasElement.ownerDocument.body)
    const all = await page.findByRole('menuitem', { name: /^all properties/i })
    expect(all).toHaveTextContent('Active')
    expect(page.getByRole('menuitem', { name: /view all properties/i })).toBeVisible()
  },
}

// Reaching All properties from inside a property: the Portals section opens the
// Portals of the whole Organization. Before this the page was reachable only
// when no property was in scope.
export const PortalsReachAllProperties: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', `/properties/${acmeHotelId}/portals`)],
  play: async ({ canvasElement }) => {
    const { canvas } = await chooseFromTile(
      canvasElement,
      /acme hotel/i,
      /^all properties/i,
    )

    await waitFor(() =>
      expect(canvas.getByTestId('story-location')).toHaveTextContent(/^\/portals$/),
    )
    expect(
      await canvas.findByRole('button', {
        name: 'Avela Hospitality, all properties. Switch to a property',
      }),
    ).toBeInTheDocument()
  },
}

// A section with no view over the whole Organization falls back to the one place
// "all my properties" lives, the property list. The tile there still names the
// Organization, and the menu does not offer the same destination twice.
export const DashboardReachAllProperties: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', `/properties/${acmeHotelId}/people`)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /acme hotel/i }))
    const page = within(canvasElement.ownerDocument.body)
    expect(page.queryByRole('menuitem', { name: /view all properties/i })).toBeNull()
    await userEvent.click(await page.findByRole('menuitem', { name: /^all properties/i }))

    await waitFor(() =>
      expect(canvas.getByTestId('story-location')).toHaveTextContent(/^\/properties$/),
    )
    expect(
      await canvas.findByRole('button', {
        name: 'Avela Hospitality, all properties. Switch to a property',
      }),
    ).toBeInTheDocument()
  },
}

// No properties at all (new account) → switcher prompt + fully disabled nav, where each
// row says why: to the mouse, and to the keyboard, which stops there as well.
export const EmptyProperties: Story = {
  args: { properties: [], organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRole('AccountAdmin')],
  play: async ({ canvasElement }) => {
    const canvas = await expectNoPropertyChrome(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    for (const name of PROPERTY_ROWS)
      expect(canvas.getByRole('button', { name })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
    const overview = canvas.getByRole('button', { name: 'Overview' })
    await userEvent.hover(overview)
    const reason = await page.findByRole('tooltip')
    expect(reason).toHaveTextContent('Import a property first')
    await waitFor(() =>
      expect(reason.closest('[data-slot=tooltip-content]')).toBeVisible(),
    )
    await userEvent.unhover(overview)
    await waitFor(() => expect(page.queryByRole('tooltip')).toBeNull())

    canvas.getByRole('button', { name: 'Find a page or property' }).focus()
    await userEvent.tab()
    expect(overview).toHaveFocus()
    await waitFor(() => expect(overview).toHaveAccessibleDescription(/Import a property/))
    await userEvent.keyboard('{Enter}')
    expect(page.queryByRole('dialog')).toBeNull()
  },
}

// The organization-wide inbox has no property id by design. The app tile names
// the Organization with "All properties", and Reviews stays the active entry.
export const InboxAllProperties: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', '/inbox')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const reviews = await canvas.findByRole('link', { name: /^reviews inbox$/i })
    expect(reviews).toHaveAttribute('data-active', 'true')

    await userEvent.click(
      await canvas.findByRole('button', {
        name: 'Avela Hospitality, all properties. Switch to a property',
      }),
    )
    const page = within(canvasElement.ownerDocument.body)
    expect(await page.findByRole('menuitem', { name: /globex hq/i })).toBeInTheDocument()
    expect(
      await page.findByRole('menuitem', { name: /^all properties/i }),
    ).toHaveTextContent('Active')
  },
}

// All properties from inside a property's Inbox goes to the organization-wide
// Inbox through the same hook as the rail: queue and filters stay, the opened
// item does not.
export const InboxReachAllProperties: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [
    withRoleAt(
      'PropertyManager',
      `/properties/${acmeHotelId}/reviews?queue=closed&itemId=20000000-0000-4000-8000-000000000001`,
    ),
  ],
  play: async ({ canvasElement }) => {
    const { canvas } = await chooseFromTile(
      canvasElement,
      /acme hotel/i,
      /^all properties/i,
    )

    await waitFor(() =>
      expect(canvas.getByTestId('story-location')).toHaveTextContent(
        '/inbox?queue=closed',
      ),
    )
    expect(canvas.getByTestId('story-location')).not.toHaveTextContent('itemId=')
  },
}

// Every property destination remains a direct link on the collapsed rail.
export const Collapsed: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', '/?propertyId=' + properties[0].id)],
  parameters: { sidebarDefaultOpen: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const name of [
      'Overview',
      'Customer voice',
      'Ratings',
      'Google profile',
      'Goals',
      'Team',
      'Portals',
    ]) {
      expect(await canvas.findByRole('link', { name })).toBeInTheDocument()
    }
    expect(canvas.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  },
}

export const FindProperty: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', '/properties')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    const trigger = await canvas.findByRole('button', { name: 'Find a page or property' })
    await userEvent.click(trigger)
    const search = await page.findByRole('combobox', {}, { timeout: 10_000 })
    await userEvent.type(search, 'glob')
    expect(await page.findByRole('option', { name: /globex hq/i })).toBeInTheDocument()
    expect(page.queryByRole('option', { name: /acme hotel/i })).toBeNull()
    expect(search).toHaveFocus()
  },
}

// Changing scope inside the inbox stays in the same work surface. It keeps the
// queue/filter state, but an item opened under the old scope cannot survive.
export const InboxPropertySwitch: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [
    withRoleAt(
      'PropertyManager',
      `/inbox?queue=closed&itemId=20000000-0000-4000-8000-000000000001&propertyId=${properties[0].id}`,
    ),
  ],
  play: async ({ canvasElement }) => {
    const { canvas } = await chooseFromTile(canvasElement, /acme hotel/i, /globex hq/i)

    await waitFor(() =>
      expect(canvas.getByTestId('story-location')).toHaveTextContent(
        `/properties/${properties[1].id}/reviews?queue=closed`,
      ),
    )
    expect(canvas.getByTestId('story-location')).not.toHaveTextContent('itemId=')
    expect(canvas.getByTestId('story-location')).not.toHaveTextContent('propertyId=')
  },
}

// Choosing the property already in view changes no scope, so it keeps the open
// item and the URL exactly as they are — the same rule the queue rail and the
// compact scope menu follow, because all three go through one navigation hook.
export const InboxActivePropertyKeepsTheOpenItem: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [
    withRoleAt(
      'PropertyManager',
      `/properties/${properties[0].id}/reviews?queue=closed&itemId=20000000-0000-4000-8000-000000000001`,
    ),
  ],
  play: async ({ canvasElement }) => {
    const location = within(canvasElement).getByTestId('story-location')
    const before = location.textContent

    const { page } = await chooseFromTile(canvasElement, /acme hotel/i, /^acme hotel/i)
    await waitFor(() => expect(page.queryByRole('menu')).toBeNull())
    // A navigation would have committed by the next task.
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(location.textContent).toBe(before)
    expect(location).toHaveTextContent('itemId=')
  },
}

// The router matches a link by prefix, so every link above the open page used to
// announce itself as the current one while one row was drawn active. One row is
// the current page, and it is the one that is drawn.
export const OneCurrentPage: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', `/properties/${acmeHotelId}/reviews`)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const reviews = await canvas.findByRole('link', { name: /^reviews inbox$/i })
    const nav = canvas.getByRole('navigation', { name: 'Primary navigation' })
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')

    expect(current).toEqual([reviews])
    expect(reviews).toHaveAttribute('data-active', 'true')
    expect(
      within(nav)
        .getAllByRole('link')
        .filter((link) => link.getAttribute('data-active') === 'true'),
    ).toEqual([reviews])
  },
}

/** What the menu says is the page on screen. */
async function currentRows(canvasElement: HTMLElement) {
  const nav = await within(canvasElement).findByRole('navigation', {
    name: 'Primary navigation',
  })
  await within(nav).findByRole('link', { name: 'Team' })
  return within(nav)
    .queryAllByRole('link', { current: 'page' })
    .map((row) => row.textContent)
}

// Opened from All properties, Members has no property in view. Team opens the only
// property there is, so the page on screen belongs to Settings, as the top bar says.
export const MembersFromAllPropertiesWithOneProperty: Story = {
  args: oneProperty,
  decorators: [withRoleAt('AccountAdmin', '/settings/members')],
  beforeEach: () => {
    appLocationStore.remember({ pathname: '/properties', search: {} }, 'manager:avela')
    return () => appLocationStore.remember({ pathname: '/', search: {} })
  },
  play: async ({ canvasElement }) => {
    expect(await currentRows(canvasElement)).toEqual(['Settings'])
  },
}

export const MembersOfSeveralProperties: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('AccountAdmin', '/settings/members')],
  play: async ({ canvasElement }) => {
    expect(await currentRows(canvasElement)).toEqual(['Team'])
  },
}

// An address of a property that is not there: Customer voice opens the one there is.
export const UnknownPropertyWithOneProperty: Story = {
  args: oneProperty,
  decorators: [withRoleAt('AccountAdmin', `/properties/${unknownId}/guests`)],
  play: async ({ canvasElement }) => {
    expect(await currentRows(canvasElement)).toEqual([])
    expect(
      within(canvasElement).getByRole('link', { name: 'Customer voice' }),
    ).toHaveAttribute('href', `/properties/${acmeHotelId}/guests`)
  },
}

/** Opens the phone drawer, which is closed until a person asks for it. */
function OpenDrawer() {
  const { setOpenMobile } = useSidebar()
  useEffect(() => setOpenMobile(true), [setOpenMobile])
  return null
}

const phoneDrawer = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [
    (Story) => (
      <>
        <OpenDrawer />
        <Story />
      </>
    ),
    withRoleAt('PropertyManager', `/?propertyId=${acmeHotelId}`),
  ],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
} satisfies Story

// On a phone the sidebar is a sheet over the page. Choosing a link changes the
// page behind it, so the sheet leaves with the click instead of hiding the page
// the person just chose.
export const MobileDrawerClosesOnNavigation: Story = {
  ...phoneDrawer,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const drawer = await page.findByRole('dialog')

    await userEvent.click(within(drawer).getByRole('link', { name: /^reviews inbox$/i }))

    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(page.getByTestId('story-location')).toHaveTextContent(/reviews$/),
    )
  },
}

export const MobileSettingsOpensTheList: Story = {
  ...phoneDrawer,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const drawer = await page.findByRole('dialog')
    expect(within(drawer).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    )
  },
}
