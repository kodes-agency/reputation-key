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
  tabs = false,
}: {
  add: () => void
  failed: boolean
  retry: () => void
  /** The Google section draws its Active and History tabs. */
  tabs?: boolean
}) {
  const { propertyId, name } = SEAVIEW
  const { now, timezone } = GOALS_THIS_MONTH
  const calendar = goalsCalendar(now, timezone)
  return (
    <PageShell tier="standard">
      <PageHeader
        title={calendar.title}
        meta={calendar.meta}
        actions={
          <PortalGoalResultsLinks
            header
            propertyId={propertyId}
            programs={GOALS_THIS_MONTH.goals}
          />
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
            <RatingGoalViews compact={!tabs} propertyId={propertyId} view="active">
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
        footer={
          <Button variant="link" size="inline" touch className="self-start" onClick={add}>
            Add a portal goal
          </Button>
        }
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
    await expect(table.getAllByRole('link')).toHaveLength(6)
    // The monthly goal is the card above: its figure stands once on the page.
    await expect(table.queryByRole('link', { name: /Monthly portal goal/ })).toBeNull()
    await expect(canvas.getAllByText('23 of 40')).toHaveLength(1)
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
    const section = within(canvas.getByRole('region', { name: 'Portal goals' }))
    await expect(section.getByRole('button', { name: 'Add a portal goal' })).toBeVisible()
    await expect(
      canvas.getAllByRole('button', { name: 'Add a portal goal' }),
    ).toHaveLength(1)
    // The two cards stand side by side, so their links read at one size.
    for (const link of canvas.getAllByRole('link', { name: 'View goal' }))
      await expect(link).toHaveStyle({ fontSize: '14px' })
  },
}

async function cardEdges(canvasElement: HTMLElement) {
  await within(canvasElement).findByRole('table', { name: 'Portal goals' })
  const edges = (slot: string) => {
    const card = canvasElement.querySelector(`[data-slot="${slot}"]`)
    if (card === null) throw new Error(`no ${slot}`)
    return card.getBoundingClientRect()
  }
  return { google: edges('rating-goal-card'), portal: edges('portal-goal-card') }
}

/** Side by side, Google is on the left and both cards start at one height. */
async function expectLevelColumns({ canvasElement }: { canvasElement: HTMLElement }) {
  const { google, portal } = await cardEdges(canvasElement)
  await expect(google.right).toBeLessThan(portal.left)
  await expect(Math.abs(google.top - portal.top)).toBeLessThanOrEqual(1)
}

export const Desktop: Story = {
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  play: expectLevelColumns,
}

export const DesktopWithTabs: Story = {
  ...Desktop,
  args: { tabs: true },
  play: async (context) => {
    await expect(
      await within(context.canvasElement).findByRole('navigation', {
        name: 'Google rating goal views',
      }),
    ).toBeVisible()
    await expectLevelColumns(context)
  },
}

/** One above the other, the cards stand apart and no empty tabs row pushes the first down. */
export const Phone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const { google, portal } = await cardEdges(canvasElement)
    await expect(portal.top - google.bottom).toBeGreaterThanOrEqual(16)
    const section = within(canvasElement).getByRole('region', {
      name: 'Google rating goal',
    })
    await expect(google.top - section.getBoundingClientRect().top).toBeLessThanOrEqual(1)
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
