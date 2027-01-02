// Overview with no review waiting for a reply: one sentence and no rows.
// `property-overview.stories.tsx` has the page with reviews that do wait.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { noDataDashboard } from '#/contexts/reporting/property-overview/ui/property-dashboard-stories-data'
import { AuthedRouterDecorator } from '../../../../.storybook/AuthedRouterDecorator'
import { overviewArgs } from '../../../../.storybook/property-overview-fixtures'
import { PropertyOverview } from './property-overview'

const DESKTOP = { viewport: { defaultViewport: 'desktopManager' } }
const PHONE = { viewport: { defaultViewport: 'mobileStaff' } }

const meta: Meta<typeof PropertyOverview> = {
  title: 'Property/PropertyOverviewWaiting',
  component: PropertyOverview,
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
  args: { ...overviewArgs, awaitingReply: [] },
}
export default meta
type Story = StoryObj<typeof PropertyOverview>

/** The section says this sentence, and its only link is the way to every review. */
const saysOnly =
  (sentence: string): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    const section = within(canvasElement).getByRole('region', {
      name: 'Waiting for a reply',
    })
    expect(within(section).getByText(sentence)).toBeVisible()
    expect(
      within(section)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['All reviews'])
  }

export const NothingWaiting: Story = {
  parameters: DESKTOP,
  play: saysOnly('No new review is waiting for a reply.'),
}

export const NothingWaitingPhone: Story = { ...NothingWaiting, parameters: PHONE }

export const NoReviewsYet: Story = {
  args: { lifetime: noDataDashboard, pulse: noDataDashboard, google: null },
  parameters: DESKTOP,
  play: saysOnly('No reviews yet. They appear here as soon as Google sends them.'),
}

/** RepKey may no longer serve the copies it held; Google still counts the reviews. */
export const OnlyGoogleCountsReviews: Story = {
  args: { lifetime: noDataDashboard, pulse: noDataDashboard },
  parameters: DESKTOP,
  play: async (context) => {
    expect(within(context.canvasElement).getByText('412 reviews on Google')).toBeVisible()
    await saysOnly('No new review is waiting for a reply.')(context)
  },
}

/** The Inbox was not read for this person, so the page does not say that nothing waits. */
export const InboxNotReadable: Story = {
  args: { awaitingReply: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('heading', { name: 'Performance' })).toBeVisible()
    expect(canvas.queryByRole('region', { name: 'Waiting for a reply' })).toBeNull()
    expect(canvas.queryByText(/waiting for a reply/u)).toBeNull()
  },
}
