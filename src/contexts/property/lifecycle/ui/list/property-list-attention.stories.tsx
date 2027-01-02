// What waits at each Property: the open items, the late replies with a link of
// their own, and the facts beside them, in the table and stacked on a phone.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'
import { expectNoLineStartsWithADot } from '../../../../../../.storybook/expect-dot-lanes'
import {
  PropertyListPage,
  type PropertyComparison,
  type PropertyListPageProps,
} from './property-list-page'

const OVERDUE_ITEM = '30000000-0000-4000-8000-000000000003'

type Signals = Partial<Omit<PropertyComparison['attention'], 'total'>>

/** A list whose Properties differ in nothing but the work that waits. */
function listOf(
  ...waiting: ReadonlyArray<readonly [id: string, name: string, signals: Signals]>
): PropertyListPageProps {
  const comparison = waiting.map(([id, , signals]) => {
    const { itemsToTriage = 0, goalsBehindPace = 0 } = signals
    const figures: PropertyComparison = {
      timezone: 'Europe/Sofia',
      google: null,
      ratingGoal: null,
      attention: {
        overdue: 0,
        oldestOverdueItemId: null,
        escalated: 0,
        ...signals,
        itemsToTriage,
        goalsBehindPace,
        total: itemsToTriage + goalsBehindPace,
      },
    }
    return [id, figures] as const
  })
  return {
    properties: waiting.map(([id, name]) => ({
      id,
      name,
      address: null,
      countryCode: 'BG',
      googleBindingState: 'active',
      lifecycleState: 'active',
    })),
    comparison: new Map(comparison),
    fleet: 'ready',
    setup: new Map(),
    setupState: 'ready',
    search: {},
    onSearchChange: () => {},
  }
}

const meta: Meta<typeof PropertyListPage> = {
  title: 'Property/PropertyListAttention',
  component: PropertyListPage,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="min-h-screen w-full bg-background p-6 text-foreground">
        <Story />
      </div>
    ),
    withRole('PropertyManager'),
  ],
}
export default meta
type Story = StoryObj<typeof PropertyListPage>

export const ManyQualifiers320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: listOf([
    'prop-ambiance',
    'Hotel Ambiance',
    {
      overdue: 113,
      oldestOverdueItemId: OVERDUE_ITEM,
      itemsToTriage: 120,
      escalated: 11,
      goalsBehindPace: 4,
    },
  ]),
  play: async ({ canvasElement }) => {
    const facts = within(canvasElement)
      .getByRole('link', { name: '120 open items at Hotel Ambiance' })
      .closest('td')!
    expect(facts).toHaveTextContent(
      '120 open items · 113 overdue · 11 escalated · 4 portal goals below pace',
    )
    expect(expectNoLineStartsWithADot(facts).started).toBeGreaterThan(0)
  },
}

export const OverdueOnAPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  args: listOf([
    'prop-ambiance',
    'Hotel Ambiance',
    { overdue: 1, oldestOverdueItemId: OVERDUE_ITEM, itemsToTriage: 4, escalated: 1 },
  ]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const count = canvas.getByRole('link', { name: '4 open items at Hotel Ambiance' })
    const overdue = canvas.getByRole('link', {
      name: '1 overdue at Hotel Ambiance: open the reply',
    })
    expect(overdue).toHaveAttribute(
      'href',
      `/properties/prop-ambiance/reviews?queue=open&itemId=${OVERDUE_ITEM}`,
    )
    expect(count.contains(overdue)).toBe(false)
    const box = overdue.getBoundingClientRect()
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.left).toBeGreaterThanOrEqual(count.getBoundingClientRect().right)
    // Late and escalated are both red; the count keeps the text's ink.
    const ink = (element: Element) => getComputedStyle(element).color
    expect(ink(overdue)).toBe(ink(canvas.getByText('1 escalated')))
    expect(ink(overdue)).not.toBe(ink(count))
  },
}

/** With no late item named, both links open the queue; their names still differ. */
export const OverdueWithoutAnItem: Story = {
  args: listOf(['prop-ambiance', 'Hotel Ambiance', { overdue: 1, itemsToTriage: 1 }]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const name of [
      '1 open item at Hotel Ambiance',
      '1 overdue at Hotel Ambiance: open the reply',
    ]) {
      expect(canvas.getByRole('link', { name })).toHaveAttribute(
        'href',
        '/properties/prop-ambiance/reviews?queue=open',
      )
    }
  },
}

export const OnlyAGoalBelowPace: Story = {
  args: listOf(
    ['prop-ambiance', 'Hotel Ambiance', { goalsBehindPace: 1 }],
    ['prop-harborline', 'Harborline Suites', { goalsBehindPace: 2 }],
  ),
  play: async ({ canvasElement }) => {
    const goal = within(canvasElement).getByRole('link', {
      name: 'Portal goal below pace at Hotel Ambiance',
    })
    expect(goal).toHaveAttribute(
      'href',
      '/properties/prop-ambiance/goals?view=active#portal-goals',
    )
    const cell = goal.closest('td')!
    // The words alone: no number in front, and nothing else to open.
    expect(cell).toHaveTextContent(/^Portal goal below pace$/)
    expect(within(cell).getAllByRole('link')).toHaveLength(1)
    expect(
      within(canvasElement).getByRole('link', {
        name: '2 portal goals below pace at Harborline Suites',
      }),
    ).toBeVisible()
  },
}

const calm = listOf(
  ['prop-ambiance', 'Hotel Ambiance', {}],
  ['prop-harborline', 'Harborline Suites', { itemsToTriage: 2 }],
)

/** About the width the table has beside the sidebar: the words stay on one line. */
export const NothingWaiting: Story = {
  args: calm,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 1000 }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const words = within(canvasElement).getByText('Nothing needs attention')
    expect(words.getClientRects()).toHaveLength(1)
  },
}

export const OrderedByUrgency: Story = {
  args: calm,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Sort: Needs attention' }),
    )
    // The menu renders in a portal, outside the story's canvas.
    const menu = within(await within(document.body).findByRole('menu'))
    expect(menu.getByRole('menuitemradio', { name: 'Most urgent first' })).toBeChecked()
    expect(
      menu.getByRole('menuitemradio', { name: 'Least urgent first' }),
    ).not.toBeChecked()
  },
}
