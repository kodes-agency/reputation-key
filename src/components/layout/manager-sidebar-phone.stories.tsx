// The manager's phone bar: which links it offers, where they lead, and what the
// drawer behind More does. The sidebar itself is in `manager-sidebar.stories.tsx`.
import type { Meta, StoryObj } from '@storybook/react'
import { Link, useRouterState } from '@tanstack/react-router'
import { useRef, type ComponentProps, type ReactNode } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { BetaFeedbackLauncher } from '#/contexts/identity/feedback/ui/beta-feedback-launcher'
import { AccountMenu } from './app-top-bar'
import { ManagerPhoneNav, ManagerSidebar } from './manager-sidebar'
import {
  acmeHotelId,
  chooseFromTile,
  globexId,
  inSidebar,
  lastVisitCountZero,
  manager,
  oneProperty,
  oneRemovedProperty,
  organizationName,
  properties,
  unknownId,
  withRoleAt,
} from '../../../.storybook/manager-sidebar-story-kit'
import { appLocationStore, useRememberAppLocation } from './shell-continuity'

const meta: Meta<typeof ManagerSidebar> = {
  title: 'Layout/ManagerSidebar on a phone',
  component: ManagerSidebar,
  parameters: { layout: 'fullscreen' },
  decorators: [inSidebar],
}
export default meta
type Story = StoryObj<typeof ManagerSidebar>

function PhoneShell({
  children,
  ...props
}: ComponentProps<typeof ManagerSidebar> & { children?: ReactNode }) {
  const feedbackTrigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <ManagerSidebar
        {...props}
        account={
          <AccountMenu
            rail
            user={manager}
            workspace={{
              propertyCount: props.properties.length,
              propertyName: undefined,
              title: 'Reviews Inbox',
              mayReport: true,
              feedbackTrigger,
            }}
            getProductUpdatesClient={undefined}
          />
        }
      />
      <main>
        {children}
        <BetaFeedbackLauncher
          triggerRef={feedbackTrigger}
          submitFeedback={async () => ({ reference: 'test' })}
        />
        <ManagerPhoneNav properties={props.properties} removed={props.removed} />
      </main>
    </>
  )
}

async function expectPhoneLinks(
  canvasElement: HTMLElement,
  propertyId = acmeHotelId,
  inboxHref = `/properties/${propertyId}/reviews`,
) {
  const property = `/properties/${propertyId}`
  const bar = await within(canvasElement).findByRole('navigation', {
    name: 'Quick navigation',
  })
  expect(bar).toBeVisible()
  const nav = within(bar)
  for (const [name, href] of [
    ['Overview', property],
    ['Voice', `${property}/guests`],
    ['Inbox', inboxHref],
  ] as const) {
    const link = nav.getByRole('link', { name })
    expect(link).toBeVisible()
    expect(link).toHaveAttribute('href', href)
  }
  expect(nav.getByRole('button', { name: 'More' })).toBeVisible()
}

export const MobileSinglePropertyNotifications: Story = {
  args: oneProperty,
  decorators: [withRoleAt('PropertyManager', '/notifications')],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: (args) => <PhoneShell {...args} />,
  play: ({ canvasElement }) => expectPhoneLinks(canvasElement),
}

/** Portals has no place of its own in the bar: More leads there, and says so. */
export const MobilePortalsList: Story = {
  args: oneProperty,
  decorators: [withRoleAt('PropertyManager', `/properties/${acmeHotelId}/portals`)],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: (args) => <PhoneShell {...args} />,
  play: async ({ canvasElement }) => {
    await expectPhoneLinks(canvasElement)
    expect(within(canvasElement).getByRole('button', { name: 'More' })).toHaveAttribute(
      'data-selected',
      'true',
    )
  },
}

const withoutPhoneBar = (path: string): Story => ({
  ...MobilePortalsList,
  decorators: [withRoleAt('PropertyManager', `/properties/${acmeHotelId}${path}`)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByTestId('story-location')).toHaveTextContent(path)
    // The phone layout is in force once the sidebar has gone into its sheet.
    await waitFor(() =>
      expect(canvas.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull(),
    )
    expect(canvas.queryByRole('navigation', { name: 'Quick navigation' })).toBeNull()
  },
})
export const MobilePortalWorkspace = withoutPhoneBar(
  '/portals/30000000-0000-4000-8000-000000000001',
)
export const MobilePropertyLook = withoutPhoneBar('/portals/look')

/** With one property the Inbox has one scope, so its phone links open that property. */
export const MobileSinglePropertyInbox: Story = {
  ...MobileSinglePropertyNotifications,
  decorators: [withRoleAt('PropertyManager', '/inbox')],
  play: async ({ canvasElement }) => {
    await expectPhoneLinks(canvasElement, acmeHotelId, '/inbox')
    expect(
      within(canvasElement).getByRole('link', { name: 'Inbox', current: 'page' }),
    ).toBeVisible()
  },
}

/** An address of a property that is not there: the bar opens the one there is. */
export const MobileUnknownProperty: Story = {
  ...MobileSinglePropertyNotifications,
  decorators: [withRoleAt('PropertyManager', `/properties/${unknownId}/guests`)],
  play: async ({ canvasElement }) => {
    await expectPhoneLinks(canvasElement, acmeHotelId, '/inbox')
    expect(
      within(canvasElement).queryByRole('link', { name: 'Voice', current: 'page' }),
    ).toBeNull()
  },
}

function OpenNotifications({ property }: { property: string | undefined }) {
  useRememberAppLocation()
  return (
    <Button asChild>
      <Link to="/notifications" search={property ? { property } : {}}>
        Open notifications
      </Link>
    </Button>
  )
}

const phoneFromInbox = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('PropertyManager', `/properties/${acmeHotelId}/reviews`)],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  beforeEach: () => () => appLocationStore.remember({ pathname: '/', search: {} }),
} satisfies Story

function notificationsFromInbox(property?: string): Story {
  return {
    ...phoneFromInbox,
    render: (args) => (
      <PhoneShell {...args}>
        <OpenNotifications property={property} />
      </PhoneShell>
    ),
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      await userEvent.click(
        await canvas.findByRole('link', { name: 'Open notifications' }),
      )
      const path = property ? `/notifications?property=${property}` : '/notifications'
      await waitFor(() =>
        expect(canvas.getByTestId('story-location').textContent).toBe(path),
      )
      await expectPhoneLinks(canvasElement)
    },
  }
}

export const MobileNotificationsFromInbox = notificationsFromInbox()
export const MobilePropertyNotifications = notificationsFromInbox(globexId)

function NotificationScope() {
  useRememberAppLocation()
  const inSettings = useRouterState({
    select: (state) => state.location.pathname === '/settings/notifications',
  })
  if (!inSettings)
    return (
      <Button asChild>
        <Link to="/settings/notifications" search={{}}>
          My notifications
        </Link>
      </Button>
    )
  return (
    <>
      <Button asChild>
        <Link to="/settings/notifications" search={{ propertyId: globexId }} replace>
          Globex HQ
        </Link>
      </Button>
      <Button asChild>
        <Link to="/settings/notifications" search={{}} replace>
          My default
        </Link>
      </Button>
      <Button asChild>
        <Link to="/settings/profile">Open Profile</Link>
      </Button>
    </>
  )
}

// Resetting the picker and returning from Profile have the same address.
// The phone links must follow the property shown at each step.
export const MobileMyDefaultRestoresTheProperty: Story = {
  ...phoneFromInbox,
  render: (args) => (
    <PhoneShell {...args}>
      <NotificationScope />
    </PhoneShell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const scoped = `/settings/notifications?propertyId=${globexId}`
    for (const [name, path, propertyId] of [
      ['My notifications', '/settings/notifications', acmeHotelId],
      ['Globex HQ', scoped, globexId],
      ['My default', '/settings/notifications', acmeHotelId],
      ['Globex HQ', scoped, globexId],
      ['Open Profile', '/settings/profile', globexId],
      ['My notifications', '/settings/notifications', globexId],
    ] as const) {
      await userEvent.click(await canvas.findByRole('link', { name }))
      await waitFor(() =>
        expect(canvas.getByTestId('story-location').textContent).toBe(path),
      )
      await expectPhoneLinks(canvasElement, propertyId)
    }
  },
}

export const MobileRemovedPropertyOverview: Story = {
  args: oneRemovedProperty,
  decorators: [withRoleAt('AccountAdmin', `/properties/${acmeHotelId}`)],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: (args) => <PhoneShell {...args} />,
  play: ({ canvasElement }) => expectPhoneLinks(canvasElement),
}

export const MobileDrawerMenuChoices: Story = {
  args: { properties, organizationName, getLastVisitCount: lastVisitCountZero },
  decorators: [withRoleAt('AccountAdmin', `/properties/${acmeHotelId}/reviews`)],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: (args) => <PhoneShell {...args} />,
  play: async ({ canvasElement }) => {
    const body = canvasElement.ownerDocument.body
    const page = within(body)
    async function openDrawer() {
      await userEvent.click(await page.findByRole('button', { name: 'More' }))
      return page.findByRole('dialog', { name: 'Sidebar' })
    }

    const switcher = await openDrawer()
    await chooseFromTile(body, /acme hotel/i, /globex hq/i)
    await waitFor(() => expect(switcher).not.toBeInTheDocument())
    await waitFor(() =>
      expect(page.getByTestId('story-location')).toHaveTextContent(
        `/properties/${globexId}/reviews`,
      ),
    )

    const feedback = await openDrawer()
    await userEvent.click(within(feedback).getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await page.findByRole('menuitem', { name: 'Send feedback' }))
    await waitFor(() => expect(feedback).not.toBeInTheDocument())
    const dialog = await page.findByRole('dialog', { name: 'Help shape RepKey' })
    await within(dialog).findByRole(
      'radiogroup',
      { name: /what would you like to tell us/i },
      { timeout: 10_000 },
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())

    const account = await openDrawer()
    await userEvent.click(within(account).getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await page.findByRole('menuitem', { name: 'Profile' }))
    await waitFor(() => expect(account).not.toBeInTheDocument())
    await waitFor(() =>
      expect(page.getByTestId('story-location')).toHaveTextContent('/settings/profile'),
    )
  },
}
