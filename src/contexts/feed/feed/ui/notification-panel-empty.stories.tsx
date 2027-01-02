// The bell with nothing under Needs you: what it says, on screen and to a screen
// reader, and where focus goes when a notice arrives while the reader is on the
// link to the reviews that need a reply.
import type { Meta, StoryObj } from '@storybook/react'
import { focusManager } from '@tanstack/react-query'
import { expect, waitFor, within } from 'storybook/test'
import {
  makeNotification,
  makeStatefulNotificationFns,
  needsReplyCountsFixture,
} from './notification.stories.fixtures'
import { NotificationPanel } from './notification-panel'
import { openBell } from './notification.stories.bell'
import type { NotificationServerFns } from './types'

const publishedReply = (status: 'unread' | 'read') =>
  makeNotification({
    id: '72000000-0000-4000-8000-000000000001',
    type: 'reply.published',
    status,
    payload: { propertyName: 'Riverside Hotel', platform: 'google' },
  })

const meta: Meta<typeof NotificationPanel> = {
  title: 'Notification/NotificationPanel empty',
  component: NotificationPanel,
  parameters: { layout: 'centered' },
  args: {
    notificationFns: makeStatefulNotificationFns([publishedReply('unread')]),
    organizationId: '22222222-2222-4222-8222-222222222222',
    scope: { userId: 'user-1', organizationId: 'org-1' },
  },
}
export default meta
type Story = StoryObj<typeof NotificationPanel>

/** Opens the bell on its one update, and answers what each of its lists holds. */
async function openOnTheUpdate(canvasElement: HTMLElement) {
  const popover = await openBell(canvasElement)
  const updates = await popover.findByRole('region', { name: 'Updates' })
  return {
    needsYou: within(popover.getByRole('group', { name: 'Needs you' })),
    update: within(updates).getByRole('listitem'),
  }
}

/**
 * Unread news raises no badge, but it is new. Neither the list above it nor the
 * live region (the only words outside the popover) may say there are no new
 * notices.
 */
export const UnreadUpdateIsStillNew: Story = {
  play: async ({ canvasElement }) => {
    const { needsYou, update } = await openOnTheUpdate(canvasElement)
    expect(update).toHaveAttribute('data-notification-state', 'unread')
    expect(needsYou.getByText('No new notices need you')).toBeInTheDocument()

    const canvas = within(canvasElement)
    expect(canvas.getByText('No new notices need you')).toBeInTheDocument()
    expect(canvas.getByRole('button', { name: 'Notifications' })).toBeInTheDocument()
  },
}

/** With everything read, a screen reader hears that there is nothing new at all. */
export const EverythingRead: Story = {
  args: { notificationFns: makeStatefulNotificationFns([publishedReply('read')]) },
  play: async ({ canvasElement }) => {
    const { needsYou, update } = await openOnTheUpdate(canvasElement)
    expect(update).toHaveAttribute('data-notification-state', 'read')
    expect(needsYou.getByText('No new notices need you')).toBeInTheDocument()
    expect(within(canvasElement).getByText('No new notices')).toBeInTheDocument()
  },
}

type HeadRead = Parameters<NotificationServerFns['getFeedHead']>[0]
const beforeTheRequest = makeStatefulNotificationFns([])
const afterTheRequest = makeStatefulNotificationFns([
  makeNotification({
    id: '72000000-0000-4000-8000-000000000002',
    type: 'inbox.assigned',
    payload: { propertyName: 'Harbour View Suites' },
  }),
])
let requestArrived = false

/**
 * A notice arriving replaces the empty list, and the link to the replies goes with
 * it. A reader on that link lands on the list, not on <body> outside the
 * non-modal popover, from where Tab would start at the top of the page.
 */
export const ArrivalUnderTheReplyLinkFocusesTheList: Story = {
  args: {
    notificationFns: makeStatefulNotificationFns([], {
      getFeedHead: ((input: HeadRead) =>
        (requestArrived ? afterTheRequest : beforeTheRequest).getFeedHead(
          input,
        )) as unknown as NotificationServerFns['getFeedHead'],
      getInboxPropertyCounts: async () => needsReplyCountsFixture(292),
    }),
  },
  // Reset before render, so a replay starts from the empty list too.
  beforeEach: () => {
    requestArrived = false
  },
  play: async ({ canvasElement }) => {
    const popover = await openBell(canvasElement)
    const link = await popover.findByRole('link', { name: '292 reviews need a reply' })
    link.focus()
    expect(link).toHaveFocus()

    requestArrived = true
    // The tab coming back into view reads the head again, as a poll would.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await popover.findByRole('heading', { name: 'Needs you' })
    expect(link).not.toBeInTheDocument()
    await waitFor(() =>
      expect(popover.getByRole('group', { name: 'Needs you' })).toHaveFocus(),
    )
  },
}
