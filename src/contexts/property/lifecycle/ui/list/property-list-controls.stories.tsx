// The controls above the Properties list: a quiet import, only the views that
// narrow the list, and a search only where the list is long.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import {
  linkedProperty,
  propertyFigures,
} from '../../../../../../.storybook/property-list-fixtures'
import {
  PropertyListPage,
  type PropertyListPageProps,
  type PropertySetupProgress,
} from './property-list-page'
import type { PropertyListProperty } from './property-list-view'

const six = [
  'Harborline Suites',
  'Hotel Elmwood',
  'Globex HQ',
  'Initech Campus',
  'Studio Poplar',
  'Lakeside Annex',
].map(linkedProperty)

const done: PropertySetupProgress = {
  completedCount: 7,
  stepCount: 7,
  nextStep: null,
  nextRequiredStep: null,
}

/** The first `waiting` rows have work; the first `unfinished` have setup left. */
function reads(
  properties: ReadonlyArray<PropertyListProperty>,
  waiting: number,
  unfinished: number,
): PropertyListPageProps {
  return {
    properties,
    comparison: new Map(
      properties.map((p, i) => [p.id, propertyFigures(i < waiting ? 2 : 0)] as const),
    ),
    fleet: 'ready',
    setup: new Map(
      properties.map(
        (p, i) => [p.id, i < unfinished ? { ...done, completedCount: 5 } : done] as const,
      ),
    ),
    setupState: 'ready',
    search: {},
    onSearchChange: () => {},
  }
}

/** Keeps the search, as the address does. */
function SearchedList({ search: first, ...props }: PropertyListPageProps) {
  const [search, setSearch] = useState(first)
  return <PropertyListPage {...props} search={search} onSearchChange={setSearch} />
}

/** The list is drawn first; its figures and its setup arrive when asked for. */
function LateReads(props: PropertyListPageProps) {
  const [arrived, setArrived] = useState(false)
  const pending = {
    comparison: undefined,
    fleet: 'loading',
    setup: undefined,
    setupState: 'loading',
  } as const
  return (
    <>
      <PropertyListPage {...props} {...(arrived ? {} : pending)} />
      <Button onClick={() => setArrived(true)}>Deliver the reads</Button>
    </>
  )
}

const meta: Meta<typeof PropertyListPage> = {
  title: 'Property/PropertyListControls',
  component: PropertyListPage,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="min-h-screen w-full bg-background px-4 py-5 text-foreground">
        <Story />
      </div>
    ),
  ],
}
export default meta
type Story = StoryObj<typeof PropertyListPage>

const viewNames = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole('navigation', { name: 'Which properties' }))
    .getAllByRole('link')
    .map((link) => link.textContent)

/** No label is cut: the row of views has nothing to scroll to. */
function expectViewsToFit(canvasElement: HTMLElement) {
  const views = within(canvasElement).getByRole('navigation', {
    name: 'Which properties',
  })
  expect(views.scrollWidth).toBeLessThanOrEqual(views.clientWidth)
}

export const SixLinkedOnAPhone: Story = {
  // Every Property has setup left, so that view narrows nothing.
  args: reads(six, 5, 6),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('link', { name: 'Import from Google' })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    expect(canvasElement.querySelector('[data-variant="default"]')).toBeNull()
    expect(viewNames(canvasElement)).toEqual(['All properties6', 'Needs attention5'])
    expectViewsToFit(canvasElement)
    expect(canvas.queryByRole('searchbox')).toBeNull()
  },
}

/** Some properties have work and some have setup left: both views narrow the list. */
export const ThreeViewsOnAPhone: Story = {
  args: reads(six, 5, 4),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    expect(viewNames(canvasElement)).toEqual([
      'All properties6',
      'Needs attention5',
      'Setup to finish4',
    ])
    expectViewsToFit(canvasElement)
    // The first view is cut to one word on screen, and named in full.
    expect(
      within(canvasElement).getByRole('link', { name: 'All properties 6' }),
    ).toBeVisible()
  },
}

/** A view that holds every property, or none, narrows nothing: with only All left, no row. */
export const NoViewNarrows: Story = {
  args: reads(six, 6, 0),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('navigation', { name: 'Which properties' })).toBeNull()
    expect(canvas.getByRole('button', { name: 'Sort: Needs attention' })).toBeVisible()
  },
}

/**
 * A view drawn before its count was known keeps its place when the count turns out
 * to be every property, or none: taking it away would move the list under a finger.
 */
export const ViewsStayOnceDrawn: Story = {
  args: reads(six, 6, 0),
  render: (args) => <LateReads {...args} />,
  play: async ({ canvasElement }) => {
    expect(viewNames(canvasElement)).toEqual([
      'All properties6',
      'Needs attention',
      'Setup to finish',
    ])
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Deliver the reads' }),
    )
    expect(viewNames(canvasElement)).toEqual([
      'All properties6',
      'Needs attention6',
      'Setup to finish0',
    ])
  },
}

/** A shared link to an empty view keeps its tab, so the way back is in sight. */
export const CurrentViewStays: Story = {
  args: { ...reads(six, 0, 0), search: { show: 'google' } },
  play: async ({ canvasElement }) => {
    expect(viewNames(canvasElement)).toEqual(['All properties6', 'Google not linked0'])
    // Beside a table there is room for both words of the first view.
    const word = within(canvasElement).getByText('properties')
    expect(word.getBoundingClientRect().width).toBeGreaterThan(1)
  },
}

export const LongListHasSearch: Story = {
  args: reads(
    [...six, linkedProperty('Hillside Inn'), linkedProperty('Riverside Lodge')],
    3,
    4,
  ),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    expect(
      within(canvasElement).getByRole('searchbox', { name: 'Search properties' }),
    ).toBeVisible()
  },
}

/** A short list opened by a link with a search: clearing it is how the next one starts. */
export const ShortListKeepsItsSearch: Story = {
  args: { ...reads(six, 3, 4), search: { q: 'Hotel' } },
  render: (args) => <SearchedList {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const box = canvas.getByRole('searchbox', { name: 'Search properties' })
    await userEvent.clear(box)
    expect(box).toHaveFocus()
    await userEvent.type(box, 'Harbor')
    expect(box).toHaveValue('Harbor')
    expect(canvas.getByRole('link', { name: 'Harborline Suites' })).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'Hotel Elmwood' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Clear search' }))
    expect(box).toHaveFocus()
  },
}

export const OnePropertyKeepsItsSearch: Story = {
  ...ShortListKeepsItsSearch,
  args: { ...reads(six.slice(0, 1), 1, 1), search: { q: 'Hotel' } },
}
