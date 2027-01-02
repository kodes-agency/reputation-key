// The Ratings check-in at the widths a manager reads it: desktop, 390 and 320,
// with the Compare switch off (the default) and on, and the thin, quiet,
// loading and no-earlier-records states.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import {
  BUSY,
  BUSY_COMPARING,
  MONTH_AGAINST_SHORTER,
  QUIET,
  THIN,
  THIN_COMPARING,
  WITHOUT_REPLIES,
  YOUNG_COMPARING,
} from '../../ratings-check-in/ui/ratings-check-in-fixtures'
import type { RatingsCheckInResult } from '../../ratings-check-in/contracts'
import { property } from './property-dashboard-stories-data'
import { PropertyRatingsPage } from './property-ratings-page'

const ready = (report: typeof BUSY): RatingsCheckInResult => ({ status: 'ready', report })

const meta: Meta<typeof PropertyRatingsPage> = {
  title: 'Property/PropertyRatingsPage',
  component: PropertyRatingsPage,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    viewport: { defaultViewport: 'desktopManager' },
  },
  decorators: [AuthedRouterDecorator],
  args: {
    property,
    result: ready({ ...BUSY, written: 17, privateRatings: 32 }),
    selection: { period: '28d', compare: 'off' },
    onSelectionChange: () => {},
  },
}
export default meta
type Story = StoryObj<typeof PropertyRatingsPage>

const PHONE_390 = { viewport: { defaultViewport: 'mobileStaff' } }
const PHONE_320 = { viewport: { defaultViewport: 'mobileNarrow' } }

const BAND_TITLES = [
  'New Google reviews',
  'New reviews each week',
  'Reviews by stars',
  'Replies on Google',
  'Public Google rating',
] as const

export const CompareOff: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('heading', { name: 'Ratings', level: 1 })).toBeVisible()
    const trail = within(canvas.getByRole('navigation', { name: 'breadcrumb' }))
    expect(trail.getAllByRole('listitem').at(-1)).toHaveTextContent(/^Ratings$/u)
    for (const title of BAND_TITLES) {
      expect(canvas.getByRole('heading', { name: title })).toBeVisible()
    }
    // Compare is a switch, off by default: plain numbers, no change anywhere.
    expect(canvas.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    const totals = within(canvas.getByRole('region', { name: 'Review totals' }))
    expect(totals.getByText('4.1')).toBeVisible()
    expect(totals.getByText('27')).toBeVisible()
    expect(totals.getByText('24 replied')).toBeVisible()
    expect(totals.getByText('17 written')).toBeVisible()
    const goals = canvas.getByRole('link', { name: 'See portal goals' })
    expect(goals).toBeVisible()
    // It stands under the text, so its words start where the text starts.
    expect(getComputedStyle(goals).paddingLeft).toBe('0px')
    expect(canvas.getByText('Replied to 24 of 27')).toBeVisible()
    const open = canvas.getByRole('link', { name: 'Open reviews from this period' })
    const url = new URL(open.getAttribute('href') ?? '', document.baseURI)
    expect(url.pathname).toBe('/inbox')
    expect(url.searchParams.get('queue')).toBe('open')
    expect(url.searchParams.get('sourceType')).toBe('review')
    expect(url.searchParams.get('since')).toBe('2026-11-04')
    expect(url.searchParams.get('until')).toBe('2026-12-01')
    expect(canvasElement.querySelector('[data-slot="metric-delta"]')).toBeNull()
    expect(canvas.getByText('4.4★, up from 4.3★ on Nov 12')).toBeVisible()
    expect(canvas.getByText('Reviews through Dec 1')).toBeVisible()
    expect(
      canvas.getByText('Today so far: 1 new review (1★) · counted from tomorrow'),
    ).toBeVisible()
    expect(canvas.getByRole('group', { name: /^New reviews each week/ })).toBeVisible()
  },
}

/** The opener says it opens: an arrow beside the words. */
export const AboutTheNumbers: Story = {
  play: async ({ canvasElement }) => {
    const summary = within(canvasElement).getByText('About these numbers')
    expect(summary.querySelectorAll('svg')).toHaveLength(1)
    await userEvent.click(summary)
    expect(summary.closest('details')).toHaveAttribute('open')
  },
}

export const CompareOff390: Story = { ...CompareOff, parameters: PHONE_390 }
export const CompareOff320: Story = { ...CompareOff, parameters: PHONE_320 }

// A published reply still counts when a manager reopens the review in Inbox.
export const AllReplied: Story = {
  args: {
    result: ready({
      ...BUSY,
      replies: {
        status: 'ready',
        targetMinutes: 2880,
        current: {
          reviews: 27,
          replied: 27,
          timedReplies: 27,
          medianReplyHours: 4,
          onTime: { status: 'measured', onTime: 27, late: 0 },
        },
        comparison: null,
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const open = canvas.getByRole('link', { name: 'Open reviews from this period' })
    const url = new URL(open.getAttribute('href') ?? '', document.baseURI)
    expect(url.searchParams.get('queue')).toBe('open')
    expect(url.searchParams.get('propertyId')).toBe(property.id)
    expect(url.searchParams.get('until')).toBe(BUSY.period.current.endLocalDate)
  },
}

export const CompareOn: Story = {
  args: {
    result: ready(BUSY_COMPARING),
    selection: { period: '28d', compare: 'previous' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('switch', { name: 'Compare' })).toBeChecked()
    expect(canvas.getByText('15 more reviews than the 28 days before')).toBeVisible()
    expect(canvas.getByText(/Against 3\.4★ from 12 reviews/)).toBeVisible()
    expect(
      canvasElement.querySelectorAll('[data-slot="metric-delta"]').length,
    ).toBeGreaterThan(3)
    // Colour is the period you picked, grey the one you compare it with, named by dates.
    const keys = canvasElement.querySelectorAll('[data-slot="compare-key"]')
    expect(keys.length).toBeGreaterThanOrEqual(3)
    for (const key of keys) {
      expect(key.querySelector('[data-period="shown"]')).toHaveTextContent(
        'Nov 4 – Dec 1',
      )
    }
    expect(
      canvas.getAllByText(/4\.3★ at the end of Oct 7 – Nov 3/).length,
    ).toBeGreaterThan(0)
    expect(canvas.queryByText('Earlier')).toBeNull()
    const rows = canvasElement.querySelectorAll('[data-slot="paired-bars-row"]')
    expect(rows).toHaveLength(5)
    expect(rows[0]).toHaveTextContent('12 (44%)')
    expect(rows[0]).toHaveTextContent('3 (25%)')
    expect(canvasElement.querySelectorAll('[data-pair]')).toHaveLength(4)
  },
}

export const CompareOn390: Story = { ...CompareOn, parameters: PHONE_390 }
export const CompareOn320: Story = { ...CompareOn, parameters: PHONE_320 }

/** March against the shorter February: both lengths printed, the per-day rate leads. */
export const MonthAgainstShorterMonth: Story = {
  args: {
    result: ready(MONTH_AGAINST_SHORTER),
    selection: { period: '2026-03', compare: 'month_before' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('About 81% more reviews a day than February')).toBeVisible()
    expect(canvas.getByText(/Reviews a day: 1\.9 against 1\.1/)).toBeVisible()
    expect(canvas.getAllByText('Mar 1 – 31 · 31 days').length).toBeGreaterThan(0)
    expect(canvas.getAllByText('Feb 1 – 28 · 28 days').length).toBeGreaterThan(0)
  },
}

export const MonthAgainstShorterMonth390: Story = {
  ...MonthAgainstShorterMonth,
  parameters: PHONE_390,
}
export const MonthAgainstShorterMonth320: Story = {
  ...MonthAgainstShorterMonth,
  parameters: PHONE_320,
}

/** A typical Property: 4 reviews in 28 days, so counts, stars and dates, never an average. */
export const ThinCountsOnly: Story = {
  args: { result: ready(THIN) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('4 new reviews (5★, 5★, 5★, 4★)')).toBeVisible()
    expect(canvas.getByText('3 of 4 replied')).toBeVisible()
    expect(canvas.getByText(/They came on Nov 6 \(5★\)/)).toBeVisible()
    expect(canvas.queryByRole('img', { name: /New reviews each/ })).toBeNull()
    expect(canvas.getByText('Today so far: no new reviews')).toBeVisible()
  },
}

export const ThinCountsOnly390: Story = { ...ThinCountsOnly, parameters: PHONE_390 }
export const ThinCountsOnly320: Story = { ...ThinCountsOnly, parameters: PHONE_320 }

/** Thin, comparing, and Google has nothing recorded that early. */
export const ThinComparingNoEarlierRecords: Story = {
  args: {
    result: ready(THIN_COMPARING),
    selection: { period: '28d', compare: 'previous' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByText(/Recorded since Nov 10: nothing earlier to compare with yet/),
    ).toBeVisible()
    expect(canvas.getByText(/The 28 days before had 2 reviews/)).toBeVisible()
  },
}

export const ThinComparingNoEarlierRecords390: Story = {
  ...ThinComparingNoEarlierRecords,
  parameters: PHONE_390,
}
export const ThinComparingNoEarlierRecords320: Story = {
  ...ThinComparingNoEarlierRecords,
  parameters: PHONE_320,
}

/** A first review 3 months old: "last year" is disabled, with its reason. */
export const YoungPropertyNoLastYear: Story = {
  args: {
    result: ready(YOUNG_COMPARING),
    selection: { period: '28d', compare: 'previous' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('combobox', { name: 'Compare with' }))
    const lastYear = await within(canvasElement.ownerDocument.body).findByRole('option', {
      name: /Same weekdays last year/,
    })
    expect(lastYear).toHaveAttribute('aria-disabled', 'true')
    expect(
      within(lastYear).getByText('A year of history does not exist yet'),
    ).toBeVisible()
  },
}

/** A month with no reviews, replies not measured and nothing recorded. */
export const Quiet: Story = {
  args: { result: ready(QUIET) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('No new reviews in these days')).toBeVisible()
    expect(canvas.getByText('No reviews needed a reply')).toBeVisible()
    expect(canvas.getByText('Not measured yet')).toBeVisible()
    expect(canvas.getByText('Not recorded for these dates')).toBeVisible()
  },
}

export const Quiet320: Story = { ...Quiet, parameters: PHONE_320 }

/** The next period is being read: the report stays, dimmed, and says what loads. */
export const Loading: Story = {
  args: { busy: true, selection: { period: '91d', compare: 'off' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/Loading the last 3 months/)).toBeVisible()
    expect(canvasElement.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(canvas.getByRole('heading', { name: 'Ratings', level: 1 })).toBeVisible()
  },
}

export const Loading320: Story = { ...Loading, parameters: PHONE_320 }

export const ReaderWithoutReplies: Story = {
  args: { result: ready(WITHOUT_REPLIES) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Shown to people who reply')).toBeVisible()
    expect(canvas.queryByText('Typical reply time')).toBeNull()
  },
}

export const OutOfRange: Story = {
  args: {
    result: {
      status: 'out_of_range',
      throughLocalDate: '2026-12-01',
      dataStartLocalDate: '2025-03-10',
    },
    selection: { period: '2027-01', compare: 'off' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('These dates are not available')).toBeVisible()
  },
}

/** Opening the weekly table is a tap, not a navigation. */
export const WeeklyTable: Story = {
  parameters: PHONE_390,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Table' }))
    expect(canvas.getByRole('table', { name: 'New reviews by week' })).toBeVisible()
  },
}
