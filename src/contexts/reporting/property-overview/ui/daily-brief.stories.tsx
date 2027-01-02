// The Daily brief alone: what a manager does next on one property, in one list.
// `property-overview.stories.tsx` draws it in its page.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Link } from '@tanstack/react-router'
import { expect, userEvent, within } from 'storybook/test'
import { inboxItemId } from '#/shared/domain/ids'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { DailyBrief } from './daily-brief'
import { calmSignals, property } from './property-dashboard-stories-data'

const PHONE = { viewport: { defaultViewport: 'mobileStaff' } }
/** The least a tap target may be tall, in px. */
const TAP_TARGET = 44

const OVERDUE_ITEM = inboxItemId('30000000-0000-4000-8000-000000000002')
/** One open escalation. Its instant is already the next day on the property's clock. */
const escalatedItem = {
  inboxItemId: inboxItemId('30000000-0000-4000-8000-000000000003'),
  rating: 3,
  escalatedAt: new Date('2026-12-19T22:30:00.000Z'),
}
const oneEscalated = { ...calmSignals, escalated: 1, itemsToTriage: 1, escalatedItem }

const meta: Meta<typeof DailyBrief> = {
  title: 'Property/DailyBrief',
  component: DailyBrief,
  parameters: {
    layout: 'padded',
    viewport: { defaultViewport: 'desktopManager' },
  },
  decorators: [AuthedRouterDecorator],
  args: {
    propertyId: property.id,
    timeZone: property.timezone,
    signals: calmSignals,
    blockedPortals: 0,
    report: 'none',
  },
}
export default meta
type Story = StoryObj<typeof DailyBrief>

const briefOf = (canvasElement: HTMLElement) => {
  const region = within(canvasElement).getByRole('region', { name: 'Today’s priority' })
  return {
    ...within(region),
    /** The rows under the first action, by their words. */
    rows: () =>
      within(region)
        .queryAllByRole('listitem')
        .map((row) => row.textContent),
    filledButtons: () =>
      [...region.querySelectorAll('[data-slot="button"]')].filter(
        (button) => button.getAttribute('data-variant') === 'default',
      ),
  }
}

const searchOf = (link: HTMLElement) =>
  Object.fromEntries(
    new URL(link.getAttribute('href') ?? '', 'https://example.test').searchParams,
  )

const seriousReport = {
  report: { title: 'Guests report bed bugs', count: 1, latest: '2026-06-30' },
  evidence: (
    <Link to="/properties/$propertyId/guests" params={{ propertyId: property.id }}>
      Check report
    </Link>
  ),
}

/** A serious report leads; the overdue replies and the goal follow in their order. */
export const ThreeActions: Story = {
  args: {
    ...seriousReport,
    signals: {
      ...calmSignals,
      overdue: 7,
      oldestOverdueItemId: OVERDUE_ITEM,
      itemsToTriage: 12,
      goalsBehindPace: 1,
    },
  },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: 'Guests report bed bugs' })).toBeVisible()
    expect(brief.rows()).toEqual(['7 replies are overdue', 'One goal is below pace'])
    expect(brief.filledButtons()).toEqual([
      brief.getByRole('link', { name: 'Check report' }),
    ])
    expect(
      searchOf(brief.getByRole('link', { name: '7 replies are overdue' })),
    ).toMatchObject({ queue: 'open', sourceType: 'review', itemId: OVERDUE_ITEM })
    expect(
      searchOf(brief.getByRole('link', { name: 'All 12 open items' })),
    ).toMatchObject({ propertyId: property.id, queue: 'open' })
    expect(brief.queryByRole('button', { name: /^More/u })).toBeNull()
  },
}

/** One late reply: the button opens it, and so does the row of the one escalated item. */
export const OneOverdue: Story = {
  args: {
    signals: { ...oneEscalated, overdue: 1, oldestOverdueItemId: OVERDUE_ITEM },
  },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: 'One reply is overdue' })).toBeVisible()
    expect(brief.getByText('The response target has passed.')).toBeVisible()
    expect(searchOf(brief.getByRole('link', { name: 'Open the reply' }))).toEqual({
      propertyId: property.id,
      queue: 'open',
      sourceType: 'review',
      itemId: OVERDUE_ITEM,
    })
    const row = brief.getByRole('link', { name: '1 escalated item is still open' })
    expect(searchOf(row)).toMatchObject({
      queue: 'escalated',
      itemId: escalatedItem.inboxItemId,
    })
  },
}

/** Several late replies on a phone: the words say which one the button opens. */
export const ThreeOverdue: Story = {
  parameters: PHONE,
  args: {
    signals: {
      ...calmSignals,
      overdue: 3,
      oldestOverdueItemId: OVERDUE_ITEM,
      itemsToTriage: 3,
    },
  },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: '3 replies are overdue' })).toBeVisible()
    expect(
      brief.getByText('The response target has passed. This opens the most overdue one.'),
    ).toBeVisible()
    expect(
      searchOf(brief.getByRole('link', { name: 'Open the most overdue' })),
    ).toMatchObject({ queue: 'open', sourceType: 'review', itemId: OVERDUE_ITEM })
  },
}

/** The one escalated item is named by its stars and the property's own date. */
export const OneEscalatedItem: Story = {
  args: { signals: oneEscalated },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(
      brief.getByRole('heading', { name: '1 escalated item is still open' }),
    ).toBeVisible()
    expect(brief.getByText('3 stars · escalated Dec 20, 2026.')).toBeVisible()
    expect(searchOf(brief.getByRole('link', { name: 'Open it' }))).toEqual({
      propertyId: property.id,
      queue: 'escalated',
      itemId: escalatedItem.inboxItemId,
    })
  },
}

/** What is known of the one item decides its words; each still opens it. */
export const OneEscalatedItemPartlyKnown: Story = {
  parameters: PHONE,
  render: (args) => (
    <>
      {[
        { ...escalatedItem, rating: 1 },
        { ...escalatedItem, rating: null },
        { ...escalatedItem, escalatedAt: null },
      ].map((item, index) => (
        <DailyBrief
          key={index}
          {...args}
          signals={{ ...oneEscalated, escalatedItem: item }}
        />
      ))}
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('1 star · escalated Dec 20, 2026.')).toBeVisible()
    expect(canvas.getByText('Escalated Dec 20, 2026.')).toBeVisible()
    expect(canvas.getByText('Your team flagged it for attention.')).toBeVisible()
    expect(canvas.getAllByRole('link', { name: 'Open it' })).toHaveLength(3)
  },
}

/** Five lines on a phone: three in sight, and the closed escalation last of all. */
export const MoreThanThree: Story = {
  parameters: PHONE,
  args: {
    signals: {
      ...calmSignals,
      overdue: 2,
      escalated: 1,
      privateFeedback: 3,
      itemsToTriage: 9,
      goalsBehindPace: 1,
      closedEscalated: 1,
    },
  },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    const inSight = ['1 escalated item is still open', 'Read 3 private messages']
    expect(brief.getByRole('heading', { name: '2 replies are overdue' })).toBeVisible()
    expect(brief.rows()).toEqual(inSight)
    // No item came with either count, so both open their list.
    expect(
      searchOf(brief.getByRole('link', { name: 'Check reviews' })),
    ).not.toHaveProperty('itemId')
    expect(
      searchOf(brief.getByRole('link', { name: '1 escalated item is still open' })),
    ).not.toHaveProperty('itemId')
    await userEvent.click(brief.getByRole('button', { name: 'More (2)' }))
    expect(brief.rows()).toEqual([
      ...inSight,
      'One goal is below pace',
      '1 closed item is still marked escalated',
    ])
    for (const row of brief.getAllByRole('listitem')) {
      const link = within(row).getByRole('link')
      expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(TAP_TARGET)
    }
    expect(brief.filledButtons()).toHaveLength(1)
  },
}

/** Nothing is waiting: the mark left on a closed item is a line, never an action. */
export const ClosedEscalationOnly: Story = {
  args: { signals: { ...calmSignals, closedEscalated: 1 } },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByText('No urgent actions')).toBeVisible()
    expect(
      brief.queryByText('No open tasks were flagged in the latest check.'),
    ).toBeNull()
    expect(brief.rows()).toEqual(['1 closed item is still marked escalated'])
    expect(searchOf(brief.getByRole('link'))).toMatchObject({ queue: 'escalated' })
    expect(brief.filledButtons()).toEqual([])
  },
}

/** An action leads, whatever it is, and the closed escalation stays last. */
export const GoalBeforeClosedEscalation: Story = {
  args: { signals: { ...calmSignals, goalsBehindPace: 1, closedEscalated: 1 } },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: 'One goal is below pace' })).toBeVisible()
    expect(brief.rows()).toEqual(['1 closed item is still marked escalated'])
  },
}

/** The overdue line already names every open item, so no link repeats the number. */
export const OverdueIsEverything: Story = {
  args: { signals: { ...calmSignals, overdue: 3, itemsToTriage: 3 } },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: '3 replies are overdue' })).toBeVisible()
    expect(brief.queryByRole('link', { name: /open items?$/u })).toBeNull()
  },
}

/** Nothing more specific is waiting: the open items themselves are the action. */
export const OpenItemsOnly: Story = {
  args: { signals: { ...calmSignals, itemsToTriage: 8 } },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByText('Start here')).toBeVisible()
    expect(brief.getByRole('heading', { name: '8 open items' })).toBeVisible()
    expect(brief.getAllByRole('link')).toEqual([
      brief.getByRole('link', { name: 'Open Inbox' }),
    ])
  },
}
