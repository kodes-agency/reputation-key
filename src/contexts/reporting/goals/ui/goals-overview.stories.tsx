import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { Button } from '#/components/ui/button'
import { PortalGoalSection } from '../../monthly-goals/ui/portal-goal-section'
import { PortalGoalTable } from '../../monthly-goals/ui/portal-goal-table'
import { PortalGoalResultsLinks } from '../../monthly-goals/ui/portal-goal-results-links'
import { goalsCalendar } from '../../monthly-goals/ui/portal-goal-table-view'
import { GOALS_THIS_MONTH } from '../../monthly-goals/ui/portal-goal-table.stories.fixtures'
import { SEAVIEW } from '../../monthly-goals/ui/portal-goal-results.stories.fixtures'
import { CARD_RUNNING } from '../../monthly-goals/ui/portal-goal-running.stories.fixtures'
import { RatingGoalViews } from '../../rating-goals/ui/rating-goal-views'
import { RatingGoalSection } from '../../rating-goals/ui/rating-goal-section'
import { CARD_GETTING_STARTED } from '../../rating-goals/ui/rating-goal-tracking.stories.fixtures'

const read = <T,>(data: T) => ({ data, failed: false, retrying: false, retry: fn() })

function Overview({
  add,
  failed,
  retry,
}: {
  add: () => void
  failed: boolean
  retry: () => void
}) {
  const { propertyId, name } = SEAVIEW
  const { now, timezone } = GOALS_THIS_MONTH
  const calendar = goalsCalendar(now, timezone)
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={calendar.title}
        meta={calendar.meta}
        actions={
          <>
            <PortalGoalResultsLinks
              header
              propertyId={propertyId}
              programs={GOALS_THIS_MONTH.goals}
            />
            <Button onClick={add}>Add a portal goal</Button>
          </>
        }
      />
      <PortalGoalSection
        propertyId={propertyId}
        card={read(CARD_RUNNING)}
        canCreatePortal
        commands={{ setMonthlyPortalGoalFn: fn(), onSet: fn() }}
        overview={{
          propertyName: name,
          rating: (
            <RatingGoalViews compact propertyId={propertyId} view="active">
              <RatingGoalSection
                summary
                now={now}
                timezone={timezone}
                propertyId={propertyId}
                card={{ ...read(CARD_GETTING_STARTED), readAt: now }}
                setup={read(undefined)}
                history={read([])}
                onStart={fn()}
                hasPortals
              />
            </RatingGoalViews>
          ),
        }}
        extras={
          <PortalGoalTable
            propertyId={propertyId}
            {...GOALS_THIS_MONTH}
            month={calendar.month}
            progress={failed ? [] : GOALS_THIS_MONTH.progress}
            failure={failed ? { onRetry: retry, retrying: false } : undefined}
          />
        }
      />
    </PageShell>
  )
}

const meta = {
  title: 'Goals/Overview',
  component: Overview,
  parameters: { layout: 'fullscreen', theme: 'light' },
  args: { add: fn(), failed: false, retry: fn() },
} satisfies Meta<typeof Overview>
export default meta
type Story = StoryObj<typeof meta>

export const November: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const table = within(await canvas.findByRole('table', { name: 'Portal goals' }))
    await expect(table.getAllByRole('link')).toHaveLength(7)
    await expect(table.getByRole('link', { name: /Dining rooms/ })).toHaveAttribute(
      'href',
      '/properties/property-seaview/goals/dining',
    )
    await expect(table.getByText('1 below pace')).toBeVisible()
    await expect(table.getByText('6 more needed')).toBeVisible()
    await expect(table.getByText('Starts Dec 1')).toBeVisible()
    await expect(canvas.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      '23 of 40',
    )
  },
}

export const Plans: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Review plan' }))
    await expect(
      within(canvas.getByRole('region', { name: 'Google rating goal' })).getByRole(
        'link',
        { name: 'View details' },
      ),
    ).toHaveAttribute('href', '/properties/property-seaview/goals/google-rating')
    await userEvent.click(canvas.getByRole('button', { name: 'Progress and counts' }))
    await expect(canvas.getByRole('list', { name: 'From your portals' })).toBeVisible()
  },
}

export const ProgressUnavailable: Story = {
  args: { failed: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Try again' }))
    await expect(args.retry).toHaveBeenCalledOnce()
    await expect(
      canvas.getByRole('table', { name: 'Portal goals' }),
    ).not.toHaveTextContent('0 of 40')
  },
}
