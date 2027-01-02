// Where the bell's count sits on a phone, where the button is much larger than its glyph.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import {
  makeStatefulNotificationFns,
  notificationFixtures,
} from './notification.stories.fixtures'
import { NotificationPanel } from './notification-panel'
import { needsReader } from './notification-filters'

const needsYouCount = notificationFixtures.filter(needsReader).length

const meta: Meta<typeof NotificationPanel> = {
  title: 'Notification/NotificationPanel badge',
  component: NotificationPanel,
  parameters: { layout: 'centered', viewport: { defaultViewport: 'mobileStaff' } },
  args: {
    notificationFns: makeStatefulNotificationFns(notificationFixtures),
    organizationId: '22222222-2222-4222-8222-222222222222',
    scope: { userId: 'user-1', organizationId: 'org-1' },
  },
}
export default meta
type Story = StoryObj<typeof NotificationPanel>

export const OnTheBell: Story = {
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole('button', {
      name: `Notifications, ${needsYouCount} need you`,
    })
    const bell = button.querySelector('svg')!.getBoundingClientRect()
    const badge = within(button).getByText(String(needsYouCount)).getBoundingClientRect()
    const outer = button.getBoundingClientRect()

    const fromCorner = Math.hypot(
      badge.left + badge.width / 2 - bell.right,
      badge.top + badge.height / 2 - bell.top,
    )
    expect(fromCorner).toBeLessThanOrEqual(10)
    expect(badge.left).toBeLessThan(bell.right)
    expect(badge.bottom).toBeGreaterThan(bell.top)
    // Inside the button, so the badge cannot reach the edge of the bar.
    expect(badge.top).toBeGreaterThan(outer.top)
    expect(badge.right).toBeLessThanOrEqual(outer.right)
    expect(badge.left).toBeGreaterThanOrEqual(outer.left)
    expect(badge.bottom).toBeLessThanOrEqual(outer.bottom)
  },
}
