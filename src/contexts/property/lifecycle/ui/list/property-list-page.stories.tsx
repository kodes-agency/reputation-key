// Properties — one table you can sort, filter and search
// (docs/plan/property-list-table.md). The page is presentational, so each story
// holds the URL search in state the way the route holds it in the URL.
// Routing and permissions come from decorators.
import { useState, type MouseEvent } from 'react'
import type { Decorator, Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import {
  withRole,
  withPermissions,
} from '../../../../../../.storybook/AuthedRouterDecorator'
import { playInThemes } from '../../../../../../.storybook/play-in-themes'
import { textLines } from '../../../../../../.storybook/text-box'
import type { PropertySetupStep } from '#/contexts/reporting/public-api'
import {
  PropertyListPage,
  type PropertyComparison,
  type PropertyListPageProps,
  type PropertySetupProgress,
} from './property-list-page'
import { MAX_LIST_SEARCH_LENGTH } from '#/components/ui/list-search-limit'
import {
  propertyListSearchSchema,
  type PropertyListSearch,
} from './property-list-search-schema'
import type { PropertyListProperty } from './property-list-view'

type StoryArgs = Omit<PropertyListPageProps, 'search' | 'onSearchChange'> &
  Readonly<{ initialSearch?: PropertyListSearch }>

function ListStory({ initialSearch, ...props }: StoryArgs) {
  const [search, setSearch] = useState<PropertyListSearch>(initialSearch ?? {})
  // The route holds the search in the URL and a view tab is a link to it. The
  // story router has no such route, so a click on a link to the list itself is
  // turned into the same change of state instead of a navigation.
  const followListLink = (event: MouseEvent<HTMLElement>) => {
    const anchor = (event.target as Element).closest('a')
    if (anchor === null) return
    const url = new URL(anchor.getAttribute('href') ?? '', 'http://story.test')
    if (url.pathname !== '/properties') return
    event.preventDefault()
    setSearch(propertyListSearchSchema.parse(Object.fromEntries(url.searchParams)))
  }
  return (
    <div onClickCapture={followListLink}>
      <PropertyListPage {...props} search={search} onSearchChange={setSearch} />
    </div>
  )
}

const meta: Meta<StoryArgs> = {
  title: 'Property/PropertyListPage',
  component: ListStory,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="min-h-screen w-full bg-background p-6 text-foreground">
        <Story />
      </div>
    ),
  ],
}
export default meta
type Story = StoryObj<StoryArgs>

const property = (
  id: string,
  name: string,
  overrides: Partial<PropertyListProperty> = {},
): PropertyListProperty => ({
  id,
  name,
  address: null,
  countryCode: null,
  googleBindingState: 'active',
  lifecycleState: 'active',
  ...overrides,
})

const properties: PropertyListProperty[] = [
  property('prop-harborline', 'Harborline Suites', {
    address: '1200 Ocean Front Walk, Los Angeles, CA 90291',
    countryCode: 'US',
  }),
  property('prop-elmwood', 'Hotel Elmwood', {
    address: 'улица „Петко Р. Славейков“ 54, Стара Загора, 6000',
    countryCode: 'BG',
  }),
  property('prop-kodes', 'KODES agency', { countryCode: 'BG' }),
  property('prop-initech', 'Initech Campus', {
    countryCode: 'GB',
    googleBindingState: 'unbound',
  }),
  property('prop-studio', 'Studio Poplar', {
    address: 'ul. "General Gurko" 16, Sofia, 1000',
    countryCode: 'BG',
  }),
  property('prop-globex', 'Globex HQ', {
    countryCode: 'US',
    lifecycleState: 'suspended',
  }),
]

const removedProperty = property('prop-lakeside', 'Lakeside Annex', {
  countryCode: 'BG',
  lifecycleState: 'archived',
  // Far enough ahead that the self-service window is open whenever this runs.
  purgeScheduledFor: '2099-10-03T12:00:00.000Z',
})

const expiredProperty = property('prop-riverside', 'Riverside Lodge', {
  lifecycleState: 'archived',
  purgeScheduledFor: '2020-01-15T12:00:00.000Z',
})

const disconnectingProperty = property('prop-hillside', 'Hillside Inn', {
  lifecycleState: 'disconnecting',
})

/** Google's own number and count; none at all is a Property Google never sent numbers for. */
const figures = (
  shows: number | null,
  reviewCount: number,
  attention: Partial<PropertyComparison['attention']> = {},
  ratingGoal: PropertyComparison['ratingGoal'] = { kind: 'none', offered: false },
): PropertyComparison => ({
  timezone: 'Europe/Sofia',
  google:
    shows === null && reviewCount === 0
      ? null
      : { shows, reviewCount, asOf: '2026-10-12T08:00:00.000Z', current: true },
  ratingGoal,
  attention: {
    total: 0,
    overdue: 0,
    oldestOverdueItemId: null,
    itemsToTriage: 0,
    escalated: 0,
    goalsBehindPace: 0,
    ...attention,
  },
})

const comparison: ReadonlyMap<string, PropertyComparison> = new Map([
  [
    'prop-elmwood',
    figures(
      3.9,
      260,
      {
        total: 7,
        overdue: 3,
        oldestOverdueItemId: '30000000-0000-4000-8000-000000000003',
        itemsToTriage: 6,
        escalated: 1,
        goalsBehindPace: 1,
      },
      { kind: 'set', mode: 'climb', target: 4, status: 'below_pace' },
    ),
  ],
  [
    'prop-harborline',
    figures(4.3, 412, { total: 4, itemsToTriage: 4 }, { kind: 'none', offered: true }),
  ],
  [
    'prop-kodes',
    figures(
      5,
      20,
      { total: 1, itemsToTriage: 1 },
      { kind: 'set', mode: 'keep', target: 5, status: 'holding' },
    ),
  ],
  // A week-one property in a fleet of established ones.
  ['prop-initech', figures(null, 0)],
  ['prop-studio', figures(5, 4)],
  ['prop-globex', figures(3.1, 26)],
])

const nextStep = (
  key: PropertySetupStep['key'],
  section: PropertySetupStep['section'],
  status: PropertySetupStep['status'] = 'pending',
): PropertySetupStep => ({ key, section, status, asked: false })

const progress = (
  completedCount: number,
  next: PropertySetupStep | null,
): PropertySetupProgress => ({
  completedCount,
  stepCount: 7,
  nextStep: next,
  nextRequiredStep: null,
})

/** The next step is one of the required ones. */
const requires = (
  completedCount: number,
  next: PropertySetupStep,
): PropertySetupProgress => ({
  ...progress(completedCount, next),
  nextRequiredStep: next,
})

const setup: ReadonlyMap<string, PropertySetupProgress> = new Map([
  ['prop-elmwood', progress(6, nextStep('portal_published', 'portals'))],
  ['prop-harborline', progress(7, null)],
  ['prop-kodes', progress(5, nextStep('portal_published', 'portals'))],
  ['prop-initech', requires(1, nextStep('google_linked', 'google'))],
  ['prop-studio', requires(4, nextStep('responsible_manager', 'people'))],
  ['prop-globex', progress(7, null)],
])

const ready: StoryArgs = {
  properties,
  comparison,
  fleet: 'ready',
  setup,
  setupState: 'ready',
}

const bodyRows = (canvas: ReturnType<typeof within>) =>
  canvas
    .getAllByRole('row')
    .filter((row: HTMLElement) => within(row).queryAllByRole('cell').length > 0)

const names = (links: HTMLElement[]) => links.map((link) => link.textContent)

export const Default: Story = {
  args: ready,
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const p of properties) {
      // One DOM for every width: each name renders exactly once.
      expect(canvas.getByText(p.name)).toBeVisible()
      expect(canvas.getByRole('link', { name: p.name })).toHaveAttribute(
        'href',
        `/properties/${p.id}`,
      )
    }
    // Most urgent first.
    expect(within(bodyRows(canvas)[0]!).getByText('Hotel Elmwood')).toBeVisible()
    expect(canvas.getByText('3.9')).toBeVisible()
    // Google never sent numbers for Initech: a dash, named for a screen reader
    // (owner, 2026-10-14: a dash only when no Google numbers ever existed).
    expect(canvas.getByText('No rating from Google yet')).toBeInTheDocument()
    expect(canvas.getByText('No review count from Google yet')).toBeInTheDocument()
    // The count opens the queue that holds it, and overdue the reply due first.
    const late = properties[1]!
    const open = `/properties/${late.id}/reviews?queue=open`
    expect(
      canvas.getByRole('link', { name: `6 open items at ${late.name}` }),
    ).toHaveAttribute('href', open)
    expect(
      canvas.getByRole('link', {
        name: `3 overdue at ${late.name}: open the most overdue one`,
      }),
    ).toHaveAttribute('href', `${open}&itemId=30000000-0000-4000-8000-000000000003`)
    expect(
      canvas.getByRole('link', {
        name: 'Setup 1 of 7 at Initech Campus. Next: Link the Google Business Profile',
      }),
    ).toHaveAttribute('href', '/properties/prop-initech/settings/google')
    expect(
      canvas.getByRole('link', { name: 'Google not linked for Initech Campus' }),
    ).toHaveAttribute('href', '/properties/prop-initech/settings/google')
    expect(canvas.getByText('Paused')).toBeVisible()
    expect(canvas.getByText('6 properties')).toBeVisible()
    expect(canvas.getByText('1 paused')).toBeVisible()
    expect(
      canvas.getByText('Ratings and review counts are Google’s own.', { exact: false }),
    ).toBeVisible()
    expect(canvas.getByRole('heading', { name: 'All properties' })).toBeVisible()
    expect(canvas.getByText('Average rating 4.1 from 722 Google reviews')).toBeVisible()
    expect(
      canvas.getByText('улица „Петко Р. Славейков“ 54, Стара Загора, 6000'),
    ).toBeVisible()
    // The slug and the IANA timezone left the list.
    expect(canvas.queryByText(/Los_Angeles/)).toBeNull()
    expect(canvas.queryByText('harborline', { exact: true })).toBeNull()
    // Six properties are read at a glance, so there is nothing to search.
    expect(canvas.queryByRole('searchbox')).toBeNull()
    // The org setup banner is gone; per-property setup carries it.
    expect(canvas.queryByText(/^Setup: \d of \d done$/)).toBeNull()
  }),
}

/** The width the table gets beside the app's sidebar on a laptop. */
const besideTheSidebar: Decorator = (Story) => (
  <div style={{ maxWidth: 1000 }}>
    <Story />
  </div>
)

/** The Google goal column (decision 13): a goal's target and status, "Set goal", or a dash. */
export const GoogleGoalColumn: Story = {
  args: ready,
  decorators: [besideTheSidebar],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('columnheader', { name: 'Google goal' })).toBeVisible()
    expect(
      canvas.getByRole('link', {
        name: '4.0 · Below pace: Google rating goal for Hotel Elmwood',
      }),
    ).toHaveAttribute('href', '/properties/prop-elmwood/goals/google-rating')
    expect(
      canvas.getByRole('link', {
        name: '5.0 · Holding: Google rating goal for KODES agency',
      }),
    ).toBeVisible()
    // No goal, ten Google reviews or more, a manager who may set one.
    const setGoal = canvas.getByRole('link', {
      name: 'Set goal: Google rating goal for Harborline Suites',
    })
    expect(setGoal).toHaveAttribute(
      'href',
      '/properties/prop-harborline/goals?start=rating-goal',
    )
    // Its words alone: the arrow beside them has a box of its own.
    expect(textLines(setGoal.firstChild!)).toBe(1)
    // Too few Google reviews, no Google numbers, or paused: nothing to set.
    expect(canvas.getAllByRole('link', { name: /^Set goal:/ })).toHaveLength(1)
  },
}

/** Stacked on a phone, the goal is one quiet line of the row, and a row with no goal says nothing. */
export const GoogleGoalColumnPhone: Story = {
  args: ready,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const elmwood = bodyRows(canvas).find((row: HTMLElement) =>
      within(row).queryByText('Hotel Elmwood'),
    )!
    expect(within(elmwood).getByText('Google goal:')).toBeInTheDocument()
    const goal = within(elmwood).getByRole('link', {
      name: '4.0 · Below pace: Google rating goal for Hotel Elmwood',
    })
    expect(goal).toHaveTextContent('4.0·Below pace')
    expect(goal).toBeVisible()
  },
}

/**
 * The longest statuses at the width the table really gets beside the app's
 * sidebar (about 1000px): the target stays on its line, the status on the next.
 */
export const GoogleGoalLongStatuses: Story = {
  args: {
    ...ready,
    comparison: new Map([
      ...comparison,
      [
        'prop-studio',
        figures(
          4.2,
          140,
          {},
          { kind: 'set', mode: 'climb', target: 4.5, status: 'reviews_too_low' },
        ),
      ],
      [
        'prop-harborline',
        figures(
          4.3,
          412,
          { total: 4, itemsToTriage: 4 },
          { kind: 'set', mode: 'climb', target: 4.8, status: 'waiting_for_google' },
        ),
      ],
    ]),
    setup: new Map([
      ...setup,
      ['prop-elmwood', progress(6, nextStep('rating_goal', 'goals'))],
    ]),
  },
  decorators: [besideTheSidebar],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('link', {
        name: '4.5 · New reviews too low: Google rating goal for Studio Poplar',
      }),
    ).toBeVisible()
    expect(
      canvas.getByRole('link', {
        name: '4.8 · Waiting for Google: Google rating goal for Harborline Suites',
      }),
    ).toBeVisible()
    // The setup's next step opens the rating goal wizard on the Goals page.
    expect(
      canvas.getByRole('link', { name: /Next: Set a Google rating goal/ }),
    ).toHaveAttribute('href', '/properties/prop-elmwood/goals?start=rating-goal')
  },
}

/** Google's numbers more than a day old: the last ones, with their date, never a dash. */
export const StaleGoogleNumbers: Story = {
  args: {
    ...ready,
    comparison: new Map([
      ...comparison,
      [
        'prop-harborline',
        {
          ...comparison.get('prop-harborline')!,
          google: {
            shows: 4.3,
            reviewCount: 412,
            asOf: '2025-10-12T08:00:00.000Z',
            current: false,
          },
        },
      ],
    ]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const harborline = bodyRows(canvas).find((row: HTMLElement) =>
      within(row).queryByText('Harborline Suites'),
    )!
    expect(within(harborline).getByText('4.3')).toBeVisible()
    expect(within(harborline).getByText('as of Oct 12, 2025')).toBeVisible()
    expect(within(harborline).getByText('412')).toBeVisible()
  },
}

/** A reader who may not set goals sees each goal and no "Set goal". */
export const GoogleGoalColumnReadOnly: Story = {
  args: ready,
  decorators: [withPermissions(['property.read', 'dashboard.read'])],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('link', { name: /^Set goal:/ })).toBeNull()
  },
}

export const FiguresPending: Story = {
  args: {
    ...ready,
    comparison: new Map(),
    fleet: 'loading',
    setup: undefined,
    setupState: 'loading',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The order waits for the figures: name order until they arrive.
    expect(within(bodyRows(canvas)[0]!).getByText('Globex HQ')).toBeVisible()
    expect(canvas.getByRole('button', { name: 'Sort: Needs attention' })).toBeVisible()
    expect(canvas.queryByText(/Google’s own/)).toBeNull()
  },
}

export const FleetReadUnavailable: Story = {
  args: { ...ready, comparison: undefined, fleet: 'unavailable' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Still the list a manager came for, not a broken page — and no zeros.
    expect(canvas.getByText('Harborline Suites')).toBeVisible()
    expect(canvas.queryByRole('button', { name: /^Rating/ })).toBeNull()
    expect(canvas.queryByText('Needs attention')).toBeNull()
    expect(canvas.getByRole('button', { name: 'Sort: Name' })).toBeVisible()
    expect(canvas.queryByText(/Ratings and review counts/)).toBeNull()
  },
}

export const SetupUnavailable: Story = {
  args: { ...ready, setup: undefined, setupState: 'unavailable' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('button', { name: /^Setup/ })).toBeNull()
    expect(canvas.queryByText('Setup to finish')).toBeNull()
  },
}

export const SortByRating: Story = {
  args: ready,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const rating = canvas.getByRole('button', { name: /^Rating/ })

    await userEvent.click(rating)
    expect(rating.closest('th')).toHaveAttribute('aria-sort', 'descending')
    // Two 5.0 ratings: the larger sample first.
    expect(within(bodyRows(canvas)[0]!).getByText('KODES agency')).toBeVisible()

    await userEvent.click(rating)
    expect(rating.closest('th')).toHaveAttribute('aria-sort', 'ascending')
    expect(within(bodyRows(canvas)[0]!).getByText('Globex HQ')).toBeVisible()
    // A property without ratings stays last either way.
    expect(within(bodyRows(canvas).at(-1)!).getByText('Initech Campus')).toBeVisible()
  },
}

// The default sort is not in the URL; reversing it must still hold.
export const ReverseNeedsAttention: Story = {
  args: ready,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const header = canvas.getByRole('button', { name: /^Needs attention/ })
    expect(header.closest('th')).toHaveAttribute('aria-sort', 'descending')

    await userEvent.click(header)
    expect(header.closest('th')).toHaveAttribute('aria-sort', 'ascending')
    // Nothing waiting first, least set up first among those.
    expect(within(bodyRows(canvas)[0]!).getByText('Initech Campus')).toBeVisible()
    expect(bodyRows(canvas)[0]).toHaveTextContent('Nothing needs attention')
    expect(within(bodyRows(canvas).at(-1)!).getByText('Hotel Elmwood')).toBeVisible()
  },
}

export const ShowNeedsAttention: Story = {
  args: ready,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const views = within(canvas.getByRole('navigation', { name: 'Which properties' }))
    expect(names(views.getAllByRole('link'))).toEqual([
      'All properties6',
      'Needs attention3',
      'Setup to finish4',
      'Google not linked1',
    ])
    const tab = views.getByRole('link', { name: /Needs attention\s*3/ })
    expect(tab).toHaveAttribute('href', '/properties?show=attention')
    await userEvent.click(tab)
    expect(tab).toHaveAttribute('aria-current', 'page')
    expect(bodyRows(canvas)).toHaveLength(3)
    expect(canvas.getByText('3 of 6')).toBeVisible()

    // Only a filter is in force, so the one Clear control says "filters".
    await userEvent.click(canvas.getByRole('button', { name: 'Clear filters' }))
    expect(bodyRows(canvas)).toHaveLength(6)
  },
}

export const ViewsPreserveSearchAndSort: Story = {
  args: {
    ...ready,
    properties: [...properties, removedProperty],
    initialSearch: { q: 'hotel', sort: 'rating', dir: 'asc' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const views = within(canvas.getByRole('navigation', { name: 'Which properties' }))
    const setup = views.getByRole('link', { name: /Setup to finish\s*4/ })
    expect(setup).toHaveAttribute(
      'href',
      '/properties?q=hotel&show=setup&sort=rating&dir=asc',
    )
    await userEvent.click(setup)
    const removed = views.getByRole('link', { name: /Removed\s*1/ })
    expect(removed).toHaveAttribute(
      'href',
      '/properties?tab=removed&q=hotel&show=setup&sort=rating&dir=asc',
    )
    await userEvent.click(removed)
    expect(canvas.getByText(removedProperty.name)).toBeVisible()
    await userEvent.click(setup)
    expect(canvas.getByRole('searchbox')).toHaveValue('hotel')
    expect(canvas.getByText('Hotel Elmwood')).toBeVisible()
    expect(bodyRows(canvas)).toHaveLength(1)
    expect(canvas.getByRole('button', { name: /^Rating/ }).closest('th')).toHaveAttribute(
      'aria-sort',
      'ascending',
    )
  },
}

export const PartialFigures: Story = {
  args: { ...ready, comparison: new Map(), setup: new Map() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Some figures are unavailable')).toBeVisible()
    expect(canvas.queryByText(/Average rating/)).toBeNull()
    const views = within(canvas.getByRole('navigation', { name: 'Which properties' }))
    // A count not yet known is not zero: those views stay, without a number.
    expect(names(views.getAllByRole('link'))).toEqual([
      'All properties6',
      'Needs attention',
      'Setup to finish',
      'Google not linked1',
    ])
    await userEvent.click(views.getByRole('link', { name: /Google not linked\s*1/ }))
    expect(canvas.getByText('Initech Campus')).toBeVisible()
    expect(bodyRows(canvas)).toHaveLength(1)
  },
}

export const SearchByAddress: Story = {
  args: { ...ready, initialSearch: { q: 'стара загора' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(bodyRows(canvas)).toHaveLength(1)
    expect(canvas.getByText('Hotel Elmwood')).toBeVisible()
  },
}

/** The field stops where the URL schema does, instead of resetting on the 101st character. */
export const SearchStopsAtItsLimit: Story = {
  args: {
    ...ready,
    // A list long enough to be searched.
    properties: [
      ...properties,
      property('prop-hillside', 'Hillside Inn'),
      property('prop-riverside', 'Riverside Lodge'),
    ],
  },
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('searchbox', {
      name: 'Search properties',
    })
    await userEvent.click(box)
    await userEvent.paste('a'.repeat(MAX_LIST_SEARCH_LENGTH + 20))
    expect(box).toHaveValue('a'.repeat(MAX_LIST_SEARCH_LENGTH))
  },
}

export const SearchNoMatch: Story = {
  args: { ...ready, initialSearch: { q: 'no such hotel' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('No properties match')).toBeVisible()
    // The toolbar's Clear and the empty result's are the same control in the same
    // words; the panel's is the one this story presses.
    const panel = within(
      canvasElement.querySelector<HTMLElement>('[data-slot="empty-state"]')!,
    )
    await userEvent.click(panel.getByRole('button', { name: 'Clear search and filters' }))
    expect(bodyRows(canvas)).toHaveLength(6)
  },
}

export const SetupWaitingOnAdmin: Story = {
  args: {
    ...ready,
    setup: new Map([
      ...setup,
      ['prop-initech', requires(1, nextStep('google_linked', 'google', 'needs_admin'))],
    ]),
  },
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Nothing the manager can do, so it says who can — and is not a link.
    expect(canvas.getByText('Waiting on an account admin')).toBeVisible()
    expect(canvas.queryByRole('link', { name: /Setup 1 of 7 at Initech/ })).toBeNull()
    expect(canvas.queryByRole('link', { name: /import/i })).not.toBeInTheDocument()
  },
}

export const Compact390: Story = {
  args: ready,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const p of properties) expect(canvas.getAllByText(p.name)).toHaveLength(1)
  },
}

export const Compact320: Story = {
  args: ready,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

// A single property: nothing to compare, so no summary and no controls.
export const SingleProperty: Story = {
  args: { ...ready, properties: [properties[1]!] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Hotel Elmwood')).toBeVisible()
    expect(canvas.queryByRole('navigation', { name: 'Which properties' })).toBeNull()
    expect(canvas.queryByRole('searchbox', { name: 'Search properties' })).toBeNull()
  },
}

// First run — Google import is the only way a property is created (decision 7).
export const Empty: Story = {
  args: { ...ready, properties: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/no properties yet/i)).toBeVisible()
    expect(
      canvas.getByRole('link', { name: 'Import your first property from Google' }),
    ).toHaveAttribute('href', '/properties/import-google')
  },
}

// The call to action is long: on the narrowest phone it wraps onto two balanced lines.
export const EmptyAt320: Story = {
  args: { ...ready, properties: [] },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

// A manager who cannot import is not sent to a flow that turns them away.
export const EmptyWithoutImportPermission: Story = {
  args: { ...ready, properties: [] },
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/no properties yet/i)).toBeVisible()
    expect(canvas.getByText(/ask an account admin to import a property/i)).toBeVisible()
    expect(canvas.queryByRole('link', { name: /import/i })).not.toBeInTheDocument()
  },
}

// A removed property leaves the working list for its own tab.
export const WithRemovedProperty: Story = {
  args: { ...ready, properties: [...properties, removedProperty] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The views are links to the list, the current one marked, not a tablist.
    expect(canvas.queryByRole('tablist')).toBeNull()
    const views = within(canvas.getByRole('navigation', { name: 'Which properties' }))
    expect(views.getByRole('link', { name: /All properties\s*6/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(views.getByRole('link', { name: /Removed\s*1/ })).toHaveAttribute(
      'href',
      '/properties?tab=removed',
    )
    // The other view is not rendered, so the table holds only the workspace.
    expect(canvas.queryByText(removedProperty.name)).toBeNull()
    expect(bodyRows(canvas)).toHaveLength(6)

    await userEvent.click(canvas.getByRole('link', { name: /Removed\s*1/ }))
    expect(canvas.getByRole('link', { name: /Removed\s*1/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(canvas.getByRole('link', { name: removedProperty.name })).toHaveAttribute(
      'href',
      `/properties/${removedProperty.id}`,
    )
    expect(canvas.getByText('Archived')).toBeVisible()
    expect(canvas.getByText('Restore before Oct 3, 2099')).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Restore Lakeside Annex' })).toHaveAttribute(
      'href',
      `/properties/${removedProperty.id}/settings/danger`,
    )
    expect(canvas.queryByText('Harborline Suites')).toBeNull()
  },
}

// Past the self-service window, or on the way out, the list says who restores.
export const RemovedTab: Story = {
  args: {
    ...ready,
    properties: [...properties, removedProperty, expiredProperty, disconnectingProperty],
    initialSearch: { tab: 'removed' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(bodyRows(canvas)).toHaveLength(3)
    expect(canvas.getByText('Ask support to restore')).toBeVisible()
    expect(canvas.getByText('Disconnecting')).toBeVisible()
    expect(canvas.getAllByRole('link', { name: /^Restore / })).toHaveLength(1)
  },
}

// Only an account admin restores; a manager sees the window without the action.
export const RemovedTabForPropertyManager: Story = {
  args: {
    ...ready,
    properties: [...properties, removedProperty],
    initialSearch: { tab: 'removed' },
  },
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Restore before Oct 3, 2099')).toBeVisible()
    expect(canvas.queryByRole('link', { name: /^Restore / })).toBeNull()
  },
}

async function openRowActions(canvasElement: HTMLElement, name: string) {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: `More actions for ${name}` }),
  )
  // The menu renders in a portal, outside the story's canvas.
  return within(await within(document.body).findByRole('menu'))
}

export const RowActions: Story = {
  args: ready,
  play: async ({ canvasElement }) => {
    const menu = await openRowActions(canvasElement, 'Hotel Elmwood')
    expect(menu.getByRole('menuitem', { name: 'Open overview' })).toHaveAttribute(
      'href',
      '/properties/prop-elmwood',
    )
    expect(menu.getByRole('menuitem', { name: 'Reviews' })).toHaveAttribute(
      'href',
      '/properties/prop-elmwood/reviews',
    )
    expect(menu.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/properties/prop-elmwood/settings',
    )
    // Removal is never done from the list: it opens the danger zone.
    expect(menu.getByRole('menuitem', { name: 'Archive or remove…' })).toHaveAttribute(
      'href',
      '/properties/prop-elmwood/settings/danger',
    )
  },
}

export const RowActionsForPropertyManager: Story = {
  args: ready,
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const menu = await openRowActions(canvasElement, 'Hotel Elmwood')
    expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeVisible()
    expect(menu.queryByRole('menuitem', { name: /Archive or remove/ })).toBeNull()
  },
}

// Every property removed — the first-run call to action would be wrong here.
export const AllRemoved: Story = {
  args: { ...ready, properties: [removedProperty] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/no active properties/i)).toBeVisible()
    expect(
      canvas.queryByRole('link', { name: /import your first property/i }),
    ).not.toBeInTheDocument()
    expect(canvas.getByRole('link', { name: /Removed\s*1/ })).toBeVisible()
  },
}
