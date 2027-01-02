// The Reply rate tile says what Ratings says about the same 28 days: a whole percent
// and the typical reply time, or the counts alone while there are too few for either.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import type { DashboardData } from '#/contexts/reporting/public-api'
import { populatedDashboard } from '#/contexts/reporting/property-overview/ui/property-dashboard-stories-data'
import { AuthedRouterDecorator } from '../../../../.storybook/AuthedRouterDecorator'
import { overviewArgs } from '../../../../.storybook/property-overview-fixtures'
import { PropertyOverview } from './property-overview'

const meta: Meta<typeof PropertyOverview> = {
  title: 'Property/PropertyOverviewReplyTile',
  component: PropertyOverview,
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
  args: overviewArgs,
}
export default meta
type Story = StoryObj<typeof PropertyOverview>

const pulseWith = (
  replyPerformance: DashboardData['replyPerformance'],
): DashboardData => ({ ...populatedDashboard, replyPerformance })

const replyTile = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('link', { name: 'Reply rate — open Ratings' })

export const WholePercent: Story = {
  args: {
    pulse: pulseWith({
      reviews: 7,
      replied: 5,
      medianReplyHours: 1,
      timedReplies: 5,
    }),
  },
  play: async ({ canvasElement }) => {
    const tile = replyTile(canvasElement)
    expect(within(tile).getByText('71%')).toBeVisible()
    expect(tile).toHaveTextContent('in the last 28 days · typically about 1 hour')
  },
}

/** Below five reviews one reply moves a share too far, so the tile counts them. */
export const TooFewForAPercentage: Story = {
  args: {
    pulse: pulseWith({
      reviews: 3,
      replied: 2,
      medianReplyHours: 1,
      timedReplies: 2,
    }),
  },
  play: async ({ canvasElement }) => {
    const tile = replyTile(canvasElement)
    expect(within(tile).getByText('2 of 3')).toBeVisible()
    expect(tile).toHaveTextContent('in the last 28 days')
    expect(tile).not.toHaveTextContent(/%|typically/u)
  },
}
