// The All properties page (board 10): the Organization's results strip, every
// Property headed by its own subtotal with its Portals under it, and what the
// page says while the results load, fail or are not offered to this reader.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  PortalAllPropertiesPage,
  type PortalAllPropertiesPageProps,
} from './portal-all-properties-page'
import {
  AVELA,
  FORMA,
  HARBOR,
  allPropertiesMembers,
  allPropertiesProperties,
  allPropertiesResults,
  allPropertiesRows,
} from './portal-overview/portal-all-properties-fixtures'
import { overviewRow } from './portal-overview/portal-overview-fixtures'
import { COLLAPSED_PROPERTIES_STORAGE_KEY } from './portal-overview/collapsed-properties-store'
import {
  indexOverviewResults,
  type PortalOverviewResultsState,
} from './portal-overview/portal-overview-results'
import type { AllPropertiesSearch } from './portal-overview/portal-overview-search-schema'
import type { Action } from '#/components/hooks/use-action'
import { AuthedRouterDecorator } from '../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../.storybook/PageGutterDecorator'
import { textBox } from '../../../../.storybook/text-box'

const action = <TInput,>(): Action<TInput> =>
  Object.assign(async (_input: TInput) => undefined, {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  })

// The page is presentational: the route owns the URL. A story keeps the search in
// state so the toolbar and the pager behave as they do in the route.
function ControlledPage(
  props: Omit<PortalAllPropertiesPageProps, 'search' | 'onSearchChange'>,
) {
  const [search, setSearch] = useState<AllPropertiesSearch>({})
  return <PortalAllPropertiesPage {...props} search={search} onSearchChange={setSearch} />
}

const meta: Meta<typeof ControlledPage> = {
  title: 'Portal/PortalAllPropertiesPage',
  component: ControlledPage,
  parameters: { layout: 'fullscreen' },
  // The route sits in the shell's padded `<main>`; the page pads nothing of its own.
  decorators: [AuthedRouterDecorator, PageGutterDecorator],
}
export default meta
type Story = StoryObj<typeof ControlledPage>

const READY: PortalOverviewResultsState = {
  status: 'ready',
  index: indexOverviewResults(allPropertiesResults()),
}

const controls = (state: PortalOverviewResultsState) => ({
  state,
  timeRange: '28d' as const,
  onTimeRangeChange: fn(),
  onRetry: fn(),
})

const baseArgs = {
  rows: allPropertiesRows(),
  properties: allPropertiesProperties,
  newPortalProperties: allPropertiesProperties.map(({ id, name }) => ({ id, name })),
  members: allPropertiesMembers,
  organizationName: 'Avela Hospitality',
  organizationWide: true,
  archiveMutation: action<{ data: { portalId: string } }>(),
  restoreMutation: action<{ data: { portalId: string } }>(),
  disableMutation: action<{ data: { portalId: string } }>(),
}
const withResults = { ...baseArgs, results: controls(READY) }

const tableOf = (canvas: ReturnType<typeof within>) =>
  within(canvas.getByRole('table', { name: 'Portals at all properties' }))

/** A Property's head row, found by its fold button. */
const headOf = (canvas: ReturnType<typeof within>, property: string) => {
  const row = tableOf(canvas)
    .getByRole('button', { name: `Portals in ${property}` })
    .closest('tr')
  if (!row) throw new Error(`No head row for ${property}`)
  return within(row)
}

export const Default: Story = { args: withResults }

/** On a phone the portals come before the Organization's results. */
export const PortalsFirstOnAPhone: Story = {
  args: withResults,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const list = canvas.getByRole('region', { name: 'All portals, by property' })
    const results = canvas.getByRole('region', { name: 'Results' })
    expect(results.getBoundingClientRect().top).toBeGreaterThan(
      list.getBoundingClientRect().bottom,
    )
    expect(list.compareDocumentPosition(results)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  },
}

export const SaysWhatTheOrganizationHolds: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Two facts in the header's meta line, which puts the dot between them.
    await expect(
      canvas.getByText('All 3 properties in Avela Hospitality'),
    ).toBeInTheDocument()
    await expect(canvas.getByText('11 portals')).toBeInTheDocument()
  },
}

/** The list ends where it ends: "Showing 1–11 of 11" would say nothing more. */
export const AListOfOnePageHasNoPager: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('link', { name: 'Terrace' })).toBeInTheDocument()
    await expect(canvas.queryByText(/^Showing/)).toBeNull()
  },
}

/** Staff and archived portals are not counted in "portals", on the page or on a head. */
export const StaffAndArchivedPortalsAreCountedApart: Story = {
  args: {
    ...baseArgs,
    rows: [
      overviewRow('a-reception', { propertyId: AVELA, name: 'Reception' }),
      overviewRow('a-ana', { propertyId: AVELA, name: 'Ana Jones', kind: 'personal' }),
      overviewRow('f-old', {
        propertyId: FORMA,
        name: 'Old kitchen',
        publicationState: 'archived',
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('1 portal, 1 staff portal, 1 archived'),
    ).toBeInTheDocument()
    await expect(
      headOf(canvas, 'Avela Resort').getByText('· 1 portal, 1 staff portal'),
    ).toBeVisible()
    await expect(headOf(canvas, 'Forma Kitchen').getByText('· 1 archived')).toBeVisible()

    await userEvent.type(
      canvas.getByRole('searchbox', { name: 'Search portals or properties' }),
      'reception',
    )
    await expect(
      await headOf(canvas, 'Avela Resort').findByText('· 1 of 2'),
    ).toBeVisible()
  },
}

/** The table clips what sticks out of it, so the longest count has to wrap on a card. */
export const ALongCountIsReadWholeOnAPhone: Story = {
  args: {
    ...baseArgs,
    rows: [
      overviewRow('h-rooms', { propertyId: HARBOR, name: 'Rooms' }),
      ...['Ana Jones', 'Ben Stone', 'Cara Reed', 'Dan Moss'].map((name) =>
        overviewRow(name, { propertyId: HARBOR, name, kind: 'personal' }),
      ),
      overviewRow('h-old', {
        propertyId: HARBOR,
        name: 'Old terrace',
        publicationState: 'archived',
      }),
    ],
  },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const count = headOf(canvas, 'The Harbor Hotel').getByText(
      '· 1 portal, 4 staff portals, 1 archived',
    )
    const table = canvas.getByRole('table', { name: 'Portals at all properties' })
    await expect(textBox(count).right).toBeLessThanOrEqual(
      table.getBoundingClientRect().right,
    )
    // What wraps stands under the name, not under the fold button beside it.
    const fold = canvas.getByRole('button', { name: 'Portals in The Harbor Hotel' })
    await expect(textBox(count).left).toBeGreaterThanOrEqual(
      fold.getBoundingClientRect().right,
    )
  },
}

export const StripIsTheOrganizationTotal: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const strip = within(canvas.getByLabelText('Portal results'))
    for (const text of [
      'Scans',
      '3,420',
      '+212',
      '951',
      '28% of scans',
      'Average rating',
      '498',
      '15% of scans',
      '71',
    ]) {
      await expect(strip.getByText(text)).toBeInTheDocument()
    }
    await expect(
      canvas.getByText('all properties · compared with the 30 days before'),
    ).toBeInTheDocument()
    await expect(
      canvas.getByText(
        /Last 30 days · each property’s local time · an average needs 5 ratings · collapsed properties stay collapsed for you/,
      ),
    ).toBeInTheDocument()
    // Google's own review average is not part of these totals.
    await expect(strip.queryByText(/google review/i)).toBeNull()
  },
}

export const PropertyHeadsCarryTheirOwnSubtotals: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const avela = headOf(canvas, 'Avela Resort')
    for (const figure of ['1,607', '450', '4.4', '236', '36']) {
      await expect(avela.getByText(figure)).toBeInTheDocument()
    }
    await expect(avela.getByText(/6 portals/)).toBeInTheDocument()
    await expect(
      headOf(canvas, 'The Harbor Hotel').getByText('1,108'),
    ).toBeInTheDocument()
    await expect(headOf(canvas, 'Forma Kitchen').getByText('705')).toBeInTheDocument()
  },
}

export const PropertyNameOpensItsOwnPortals: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const link = headOf(within(canvasElement), 'Avela Resort').getByRole('link', {
      name: 'Avela Resort',
    })
    await expect(link).toHaveAttribute(
      'href',
      expect.stringMatching(/\/properties\/prop-avela\/portals$/),
    )
  },
}

export const SaysWhenAGoogleLinkNeedsReconnecting: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Once for the stacked layout, once for the table: CSS shows one of them.
    await expect(
      headOf(canvas, 'The Harbor Hotel').getAllByText('Google link needs reconnecting'),
    ).not.toHaveLength(0)
    await expect(headOf(canvas, 'Avela Resort').queryByText(/google link/i)).toBeNull()
  },
}

export const PortalRowsKeepTheirOwnLinks: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const table = tableOf(within(canvasElement))
    const row = table.getByRole('link', { name: 'Rooms' }).closest('tr')
    if (!row) throw new Error('No row for Rooms')
    // Rooms is The Harbor Hotel's, not Avela Resort's.
    await expect(within(row).getByRole('link', { name: 'Edit Rooms' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/properties\/prop-harbor\/portals\/h-rooms/),
    )
    await expect(within(row).getByText('4.5')).toBeInTheDocument()
  },
}

export const OnlyAPropertyHeadsItsWholeBody: Story = {
  args: {
    ...withResults,
    rows: allPropertiesRows({ harborGroups: true }),
    results: controls({
      status: 'ready',
      index: indexOverviewResults(allPropertiesResults({ harborGroups: true })),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // A rowgroup header covers the whole `<tbody>`: the Property's head is one;
    // its groups' heads (Harbor's "Front of house") head only their own row, so a
    // cell is not also described by the name of another group in the Property.
    const headerOf = (name: string) =>
      tableOf(canvas)
        .getByRole('button', { name: `Portals in ${name}` })
        .closest('th')
    await expect(headerOf('The Harbor Hotel')).toHaveAttribute('scope', 'rowgroup')
    await expect(headerOf('Front of house')).toHaveAttribute('scope', 'row')
  },
}

// As cards there is no shaded row to tell a Property from a group: the Property's
// head has a building, its group's head is set in and has a folder.
export const PropertyAndGroupHeadsAreToldApartAsCards: Story = {
  args: {
    ...withResults,
    rows: allPropertiesRows({ harborGroups: true }),
    results: controls({
      status: 'ready',
      index: indexOverviewResults(allPropertiesResults({ harborGroups: true })),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const headOfRow = (name: string) =>
      tableOf(canvas)
        .getByRole('button', { name: `Portals in ${name}` })
        .closest('tr')!
    const property = headOfRow('The Harbor Hotel')
    await expect(property.querySelector('svg.lucide-building-2')).not.toBeNull()
    await expect(property.querySelector('svg.lucide-folder')).toBeNull()
    const group = headOfRow('Front of house')
    await expect(group.querySelector('svg.lucide-folder')).not.toBeNull()
    await expect(group.className).toContain('ml-4')
    await expect(property.className).not.toMatch(/(^| )ml-4( |$)/)
    // A rule above a Property that has another above it, and not above the first.
    const rules = tableOf(canvas)
      .getAllByRole('button', { name: /^Portals in (Avela|Forma|The Harbor)/ })
      .map((button) => button.closest('th')!.querySelector(':scope > span.border-t'))
    await expect(rules.map((rule) => rule !== null)).toEqual([false, true, true])
  },
}

// The same "Needs attention" as the Portals page of one Property, over every
// Property: its count says how many, and it keeps only those, under their own head.
export const NeedsAttentionFilterKeepsOnlyThosePortals: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const toggle = canvas.getByRole('button', { name: /needs attention/i })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle)
    await waitFor(() =>
      expect(canvas.queryByRole('link', { name: 'Reception' })).toBeNull(),
    )
    await expect(canvas.getByRole('link', { name: 'Pool bar' })).toBeInTheDocument()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    // The count is of the whole Organization, so it does not shrink with the filter.
    await expect(toggle).toHaveTextContent(/needs attention\s*\d+/i)
    await userEvent.click(toggle)
    await expect(
      await canvas.findByRole('link', { name: 'Reception' }),
    ).toBeInTheDocument()
  },
}

// Spa & thermal pools has an older code: its scans are a dash with a reason, and
// the Organization's strip says its total leaves them out.
export const OlderCodeScansAreLeftOutAndSaid: Story = {
  args: {
    ...withResults,
    rows: allPropertiesRows().map((row) =>
      row.name === 'Spa & thermal pools'
        ? { ...row, token: { ...row.token, qualifiedScanReady: false } }
        : row,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('button', { name: 'Scans: Not counted: older code' }),
    ).toBeInTheDocument()
    await expect(canvas.getByText(/aren’t in these figures/)).toBeInTheDocument()
  },
}

export const FoldingAPropertyHidesItsPortalsAndIsRemembered: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    try {
      localStorage.removeItem(COLLAPSED_PROPERTIES_STORAGE_KEY)
      await expect(canvas.getByRole('link', { name: 'Dining room' })).toBeInTheDocument()
      await userEvent.click(
        canvas.getByRole('button', { name: 'Portals in Forma Kitchen' }),
      )
      await expect(canvas.queryByRole('link', { name: 'Dining room' })).toBeNull()
      // The Property's own subtotal stays: that is what a folded head is for.
      await expect(headOf(canvas, 'Forma Kitchen').getByText('705')).toBeInTheDocument()
      await expect(localStorage.getItem(COLLAPSED_PROPERTIES_STORAGE_KEY)).toContain(
        'prop-forma',
      )
      await userEvent.click(
        canvas.getByRole('button', { name: 'Portals in Forma Kitchen' }),
      )
      await expect(canvas.getByRole('link', { name: 'Dining room' })).toBeInTheDocument()
    } finally {
      localStorage.removeItem(COLLAPSED_PROPERTIES_STORAGE_KEY)
    }
  },
}

export const SearchFindsAPropertyByName: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(
      canvas.getByRole('searchbox', { name: 'Search portals or properties' }),
      'forma',
    )
    await expect(canvas.getByRole('link', { name: 'Dining room' })).toBeInTheDocument()
    await expect(canvas.getByRole('link', { name: 'Takeaway' })).toBeInTheDocument()
    await expect(canvas.queryByRole('link', { name: 'Reception' })).toBeNull()
    await expect(canvas.getByText('2 of 11')).toBeInTheDocument()
  },
}

export const SearchFindsAPortalWhicheverPropertyHasIt: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(
      canvas.getByRole('searchbox', { name: 'Search portals or properties' }),
      'bar',
    )
    await expect(canvas.getByRole('link', { name: 'Pool bar' })).toBeInTheDocument()
    await expect(canvas.getByRole('link', { name: 'Harbour bar' })).toBeInTheDocument()
    await expect(
      canvas.queryByRole('button', { name: 'Portals in Forma Kitchen' }),
    ).toBeNull()
  },
}

export const NothingMatches: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(
      canvas.getByRole('searchbox', { name: 'Search portals or properties' }),
      'zzz',
    )
    await expect(canvas.getByText('No portals match')).toBeInTheDocument()
    const panel = within(
      canvasElement.querySelector<HTMLElement>('[data-slot="empty-state"]')!,
    )
    // Portals need attention here, so there is a filter to clear as well as the search.
    await userEvent.click(panel.getByRole('button', { name: 'Clear search and filters' }))
    await expect(canvas.getByRole('link', { name: 'Reception' })).toBeInTheDocument()
  },
}

export const SortsPropertiesByQualifiedScans: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const order = () =>
      canvas
        .getAllByRole('button', { name: /^Portals in / })
        .map((button) => button.getAttribute('aria-label'))
    // Name order first: Forma Kitchen before The Harbor Hotel.
    await expect(order()).toEqual([
      'Portals in Avela Resort',
      'Portals in Forma Kitchen',
      'Portals in The Harbor Hotel',
    ])
    await userEvent.click(canvas.getByRole('button', { name: /sort: name/i }))
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', {
        name: 'Scans',
      }),
    )
    await expect(order()).toEqual([
      'Portals in Avela Resort',
      'Portals in The Harbor Hotel',
      'Portals in Forma Kitchen',
    ])
  },
}

export const OffersNeitherFilterNorGrouping: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: /^show:/i })).toBeNull()
    await expect(canvas.queryByRole('button', { name: /^group by:/i })).toBeNull()
    await expect(canvas.getByRole('button', { name: /^sort:/i })).toBeInTheDocument()
  },
}

/** One Property has a group: its head holds the group, and the Portals in none, under it. */
export const AGroupShowsUnderItsProperty: Story = {
  args: {
    ...withResults,
    rows: allPropertiesRows({ harborGroups: true }),
    results: controls({
      status: 'ready',
      index: indexOverviewResults(allPropertiesResults({ harborGroups: true })),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const group = within(
      tableOf(canvas)
        .getByRole('button', { name: 'Portals in Front of house' })
        .closest('tr')!,
    )
    await expect(group.getByText('888')).toBeInTheDocument()
    await expect(group.getByText(/2 portals/)).toBeInTheDocument()
    const rest = within(
      tableOf(canvas)
        .getByRole('button', { name: 'Portals in Not in a group' })
        .closest('tr')!,
    )
    await expect(rest.getByText('220')).toBeInTheDocument()
    // Avela Resort has no groups, so its Portals sit straight under its head.
    await expect(
      tableOf(canvas).getAllByRole('button', { name: 'Portals in Not in a group' }),
    ).toHaveLength(1)
  },
}

/** On the table a name stands right of the name of what holds it. */
export const NamesAreSetInUnderTheirHeads: Story = {
  args: AGroupShowsUnderItsProperty.args,
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  play: async ({ canvasElement }) => {
    const table = tableOf(within(canvasElement))
    const left = (name: string) =>
      table.getByRole('link', { name }).getBoundingClientRect().left
    await expect(
      left('Front of house') - left('The Harbor Hotel'),
    ).toBeGreaterThanOrEqual(16)
    await expect(left('Rooms') - left('Front of house')).toBeGreaterThanOrEqual(16)
  },
}

export const NewPortalAsksWhichProperty: Story = {
  args: withResults,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /new portal/i }))
    const menu = within(document.body)
    for (const name of ['Avela Resort', 'The Harbor Hotel', 'Forma Kitchen']) {
      await expect(await menu.findByRole('menuitem', { name })).toHaveAttribute(
        'href',
        expect.stringMatching(/\/portals\/new$/),
      )
    }
  },
}

export const NewPortalGoesStraightToTheOnlyProperty: Story = {
  args: {
    ...withResults,
    newPortalProperties: [{ id: 'prop-avela', name: 'Avela Resort' }],
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('link', { name: /new portal/i }),
    ).toHaveAttribute('href', '/properties/prop-avela/portals/new')
  },
}

export const Loading: Story = {
  args: { ...baseArgs, results: controls({ status: 'loading' }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The list does not wait for the figures.
    await expect(canvas.getByRole('link', { name: 'Reception' })).toBeInTheDocument()
    await expect(canvas.queryByText('3,420')).toBeNull()
  },
}

export const Failed: Story = {
  args: { ...baseArgs, results: controls({ status: 'failed' }) },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/results couldn’t be loaded/i)).toBeInTheDocument()
    await expect(canvas.getByRole('link', { name: 'Reception' })).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: /try again/i }))
    await expect(args.results?.onRetry).toHaveBeenCalled()
  },
}

export const NotOfferedToThisReader: Story = {
  args: baseArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByLabelText('Portal results')).toBeNull()
    await expect(canvas.queryByRole('columnheader', { name: /scans/i })).toBeNull()
    // Each Property head is still a head, with its count and no figures.
    await expect(
      headOf(canvas, 'Avela Resort').getByText(/6 portals/),
    ).toBeInTheDocument()
    await expect(headOf(canvas, 'Avela Resort').queryByText('1,607')).toBeNull()
  },
}

export const NoPortalsAnywhere: Story = {
  args: { ...baseArgs, rows: [] },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('No portals yet')).toBeInTheDocument()
  },
}

/** The longest line under a name wraps in its column and does not reach the card's edge. */
export const AnOlderCodeIsReadWholeOnAPhone: Story = {
  args: {
    ...baseArgs,
    rows: [
      overviewRow('a-pool', {
        propertyId: AVELA,
        name: 'Pool',
        token: { ...overviewRow('x').token, qualifiedScanReady: false },
      }),
    ],
  },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const line = canvas.getByRole('link', { name: /open Share for Pool/ })
    const menu = canvas.getByRole('button', { name: 'More actions for Pool' })
    await expect(textBox(line).right).toBeLessThanOrEqual(
      menu.getBoundingClientRect().left + 1,
    )
  },
}

export const Phone: Story = {
  args: withResults,
  decorators: [
    (Story) => (
      <div style={{ width: '100%', maxWidth: 390 }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Both lines are in the document whatever the width: the Vitest story runner
    // compiles no Tailwind.
    await expect(canvas.getByText('1,607 scans · 4.4 ★ from 450')).toBeVisible()
    await expect(canvas.getByText('412 scans · 4.4 ★ from 118')).toBeVisible()
  },
}
