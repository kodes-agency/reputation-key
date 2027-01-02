// A Property's row stacked on a phone: the name and its rating, one line for what
// waits and the Google goal, and setup only while a required step is open.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../../../.storybook/PageGutterDecorator'
import {
  linkedProperty,
  propertyFigures,
} from '../../../../../../.storybook/property-list-fixtures'
import type { PropertySetupStep } from '#/contexts/reporting/public-api'
import {
  PropertyListPage,
  type PropertyComparison,
  type PropertyListPageProps,
  type PropertySetupProgress,
} from './property-list-page'

type Row = Readonly<{
  waiting?: Partial<PropertyComparison['attention']>
  ratingGoal?: PropertyComparison['ratingGoal']
  required?: PropertySetupStep
}>

const PORTAL_STEP: PropertySetupStep = {
  key: 'portal_published',
  section: 'portals',
  status: 'pending',
  asked: false,
}

const GOAL_BELOW_PACE = {
  kind: 'set',
  mode: 'climb',
  target: 4.5,
  status: 'below_pace',
} as const

/** Rows by name. Each has four open items and a portal, which is optional, to publish. */
function listOf(rows: Readonly<Record<string, Row>>): PropertyListPageProps {
  const entries = Object.entries(rows)
  const figures = propertyFigures(4)
  return {
    properties: entries.map(([name]) => ({
      ...linkedProperty(name),
      address: '1200 Ocean Front Walk, Los Angeles, CA 90291',
    })),
    comparison: new Map(
      entries.map(([name, { waiting, ratingGoal = figures.ratingGoal }]) => [
        name,
        { ...figures, ratingGoal, attention: { ...figures.attention, ...waiting } },
      ]),
    ),
    fleet: 'ready',
    setup: new Map<string, PropertySetupProgress>(
      entries.map(([name, { required = null }]) => [
        name,
        {
          completedCount: 5,
          stepCount: 7,
          nextStep: PORTAL_STEP,
          nextRequiredStep: required,
        },
      ]),
    ),
    setupState: 'ready',
    search: {},
    onSearchChange: () => {},
  }
}

const meta: Meta<typeof PropertyListPage> = {
  title: 'Property/PropertyListPhone',
  component: PropertyListPage,
  parameters: {
    layout: 'fullscreen',
    viewport: { defaultViewport: 'mobileStaff' },
  },
  decorators: [PageGutterDecorator, withRole('PropertyManager')],
}
export default meta
type Story = StoryObj<typeof PropertyListPage>

const rowOf = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).getByRole('link', { name }).closest('tr')!

const middle = (element: Element) => {
  const { top, height } = element.getBoundingClientRect()
  return top + height / 2
}

const WORK_AND_GOAL = listOf({
  'Harborline Suites': { ratingGoal: GOAL_BELOW_PACE },
  'Hotel Elmwood': { waiting: { overdue: 1 }, ratingGoal: GOAL_BELOW_PACE },
})

export const WorkAndGoalShareALine: Story = {
  args: WORK_AND_GOAL,
  play: async ({ canvasElement }) => {
    for (const property of ['Harborline Suites', 'Hotel Elmwood']) {
      const row = rowOf(canvasElement, property)
      const line = within(row)
      const name = middle(line.getByRole('link', { name: property }))
      const menu = line.getByRole('button', { name: `More actions for ${property}` })
      for (const beside of [line.getByText('4.2'), menu]) {
        expect(Math.abs(name - middle(beside))).toBeLessThanOrEqual(2)
      }

      const open = line.getByRole('link', { name: `4 open items at ${property}` })
      const goal = line.getByRole('link', { name: /^4\.5 · Below pace:/ })
      expect(Math.abs(middle(open) - middle(goal))).toBeLessThanOrEqual(2)
      const label = line.getByText('Goal:')
      expect(Math.abs(middle(label) - middle(goal))).toBeLessThanOrEqual(1)
      // The address and the review count are one line of small print.
      const address = line.getByText(/^1200 Ocean Front Walk/)
      const reviews = line.getByText(/reviews$/)
      expect(Math.abs(middle(address) - middle(reviews))).toBeLessThanOrEqual(1)
      expect(goal.getBoundingClientRect().left).toBeGreaterThan(
        open.getBoundingClientRect().right,
      )
      // A label or a fact on a second line makes the row taller than this.
      expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(150)
      expect(label).toBeVisible()
      // Only the portal is left, which nothing else waits for.
      expect(line.getByText('5 of 7')).not.toBeVisible()
    }
  },
}

/** With nothing waiting the goal has the line to itself, under the same name as in any row. */
export const GoalAlone: Story = {
  args: listOf({
    'Harborline Suites': {
      waiting: { total: 0, itemsToTriage: 0 },
      ratingGoal: GOAL_BELOW_PACE,
    },
  }),
  play: async ({ canvasElement }) => {
    const row = within(rowOf(canvasElement, 'Harborline Suites'))
    expect(row.getByText('Goal:')).toBeVisible()
  },
}

/** The placeholder would leave again for most rows, so it is not drawn. */
export const SetupStillLoading: Story = {
  args: { ...WORK_AND_GOAL, setup: undefined, setupState: 'loading' },
  play: async ({ canvasElement }) => {
    const placeholders = canvasElement.querySelectorAll('[data-slot="skeleton"]')
    expect(placeholders.length).toBeGreaterThan(0)
    for (const placeholder of placeholders) expect(placeholder).not.toBeVisible()
  },
}

export const RequiredStepOpen: Story = {
  args: listOf({
    'Harborline Suites': {
      required: {
        key: 'responsible_manager',
        section: 'people',
        status: 'pending',
        asked: true,
      },
    },
    'Hotel Elmwood': {
      required: {
        key: 'google_linked',
        section: 'google',
        status: 'needs_admin',
        asked: false,
      },
    },
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const manager = canvas.getByRole('link', {
      name: 'Setup 5 of 7 at Harborline Suites. Next: Choose who gets review alerts',
    })
    expect(manager).toBeVisible()
    expect(manager).toHaveAttribute('href', '/properties/Harborline%20Suites/people')
    const elmwood = within(rowOf(canvasElement, 'Hotel Elmwood'))
    expect(elmwood.getByText('Waiting on an account admin')).toBeVisible()
    expect(elmwood.queryByRole('link', { name: /^Setup/ })).toBeNull()
  },
}

/** This view is the list of what is left, so optional steps show in it too. */
export const SetupToFinishView: Story = {
  args: { ...WORK_AND_GOAL, search: { show: 'setup' } },
  play: async ({ canvasElement }) => {
    expect(
      within(canvasElement).getByRole('link', {
        name: 'Setup 5 of 7 at Harborline Suites. Next: Publish a portal',
      }),
    ).toBeVisible()
  },
}

/** Ordered by setup, every row says how far it is, or the order would look random. */
export const SortedBySetup: Story = {
  args: { ...WORK_AND_GOAL, search: { sort: 'setup' } },
  play: SetupToFinishView.play,
}

const EAST = 'Harborline Suites by the Old Harbor, East Wing'
const WEST = 'Harborline Suites by the Old Harbor, West Wing'

/** Long words on both sides of the line wrap in place: the name above loses nothing. */
export const LongestGoalStatus: Story = {
  args: listOf({
    [EAST]: {
      waiting: { overdue: 2, escalated: 1 },
      ratingGoal: { ...GOAL_BELOW_PACE, status: 'reviews_too_low' },
    },
    [WEST]: {},
  }),
  play: async ({ canvasElement }) => {
    const nameWidth = (name: string) =>
      within(rowOf(canvasElement, name)).getByRole('link', { name }).clientWidth
    expect(nameWidth(EAST)).toBe(nameWidth(WEST))
    expect(
      within(canvasElement).getByRole('link', { name: /^4\.5 · New reviews too low:/ }),
    ).toBeVisible()
  },
}
