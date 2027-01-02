import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { phoneWidthFindings } from '#/shared/testing/phone-width'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { PortalAnalyticsContent } from './portal-analytics-content'
import {
  RESULTS_COMPARE_OFF,
  RESULTS_HEALTHY as healthy,
  RESULTS_MATCHED,
  RESULTS_MATCHED_MONTH,
  RESULTS_SHORTER_MONTH,
  RESULTS_NOTHING_EARLIER,
  RESULTS_THIN,
  RESULTS_WEEKS,
  resultsCount,
  resultsEvidence,
} from './portal-results-stories-data'
import { playInThemes } from '../../../../../.storybook/play-in-themes'

const place = {
  propertyId: '22222222-2222-4222-8222-222222222222',
  portalId: '11111111-1111-4111-8111-111111111111',
  isLive: true,
  scansCounted: true,
  canOpenInbox: true,
}
const meta = {
  title: 'Portal/Analytics/Results',
  component: PortalAnalyticsContent,
  decorators: [AuthedRouterDecorator],
  parameters: { layout: 'padded', theme: 'light' },
  args: { data: healthy, onSelectionChange: fn(), place },
} satisfies Meta<typeof PortalAnalyticsContent>
export default meta
type Story = StoryObj<typeof meta>

const NARROW = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE = { viewport: { defaultViewport: 'mobileStaff' } } as const

export const BusyPortal: Story = {
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('Yes, 412 customers scanned the code')).toBeVisible()
    await expect(canvas.getByText('Mostly. 4.4★ from 118 ratings')).toBeVisible()
    // The Compare switch is on: the change is a number, and it names the dates.
    await expect(canvas.getAllByText(/\+31 · \+8\.1%/)[0]).toBeVisible()
    await expect(canvas.getByRole('switch', { name: 'Compare' })).toBeChecked()
    await expect(canvas.queryByRole('radio', { name: 'All time' })).toBeNull()
    await expect(canvas.queryByRole('table')).toBeNull()
    const answer = canvas
      .getByText('Yes, 412 customers scanned the code')
      .closest('section')!
    await expect(answer).toBeVisible()
    const previousStyle = answer.getAttribute('style')
    try {
      answer.setAttribute('style', 'display: block; min-width: calc(100vw + 900px)')
      await expect(
        phoneWidthFindings().some((finding) => /sideways|right edge/.test(finding)),
      ).toBe(true)
    } finally {
      if (previousStyle === null) answer.removeAttribute('style')
      else answer.setAttribute('style', previousStyle)
    }

    await userEvent.click(canvas.getByRole('button', { name: 'More detail' }))
    await expect(
      // The first open reads its own chunk.
      await canvas.findByRole(
        'table',
        { name: /Scans, ratings and average/ },
        { timeout: 10_000 },
      ),
    ).toBeVisible()
    await expect(canvas.getByText('v5 published Sep 22')).toBeVisible()
  }),
}
/** A new choice is loading: the figures before it stay, dimmed, and the control says so. */
export const UpdatingPeriod: Story = {
  args: { busy: true, pending: { period: '91d', compare: 'previous' } },
  // Dimmed by design, so it is read in the light theme only (as the Google page's is).
  play: async ({ canvas, canvasElement }) => {
    // The figures stay while the next period is read, and say so.
    await expect(canvas.getByText('Yes, 412 customers scanned the code')).toBeVisible()
    await expect(
      canvas.getByRole('progressbar', { name: 'Loading results' }),
    ).toBeVisible()
    await expect(canvasElement.querySelector('[aria-busy="true"]')).not.toBeNull()
  },
}
export const OlderCode: Story = {
  args: { place: { ...place, scansCounted: false } },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('We can’t count scans on this code')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'See the code' })).toBeVisible()
    await expect(canvas.queryByRole('group', { name: /Scans;/ })).toBeNull()
  }),
}
export const NoLinks: Story = {
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('Yes, 412 customers scanned the code')).toBeVisible()
    await expect(canvas.queryByText(/Links? (you )?(removed|in these)/)).toBeNull()
    await expect(canvas.queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull()
  }),
  args: { data: { ...healthy, linkTaps: null } },
}
const zeroKpis = {
  scans: resultsCount(0, 0),
  ratings: resultsCount(0, 0),
  feedback: resultsCount(0, 0),
  googleOpens: resultsCount(0, 0),
  avgRating: {
    ...healthy.kpis.avgRating,
    value: null,
    sampleCount: 0,
    comparison: null,
    priorValue: null,
    evidence: resultsEvidence({
      state: 'insufficient_data',
      availabilityReason: 'below_minimum_sample',
    }),
  },
}
const emptyData = {
  ...healthy,
  kpis: zeroKpis,
  linkTaps: null,
  ratingLanguages: { total: 0, languages: [], unrecorded: 0 },
  ratingDistribution: [],
  responseIntegrity: { accepted: 0, filteredAutomatically: 0, underReview: 0, total: 0 },
  engagementFunnel: null,
  series: {
    bucketDays: 7 as const,
    buckets: RESULTS_WEEKS.map((bucket) => ({
      ...bucket,
      scans: 0,
      priorScans: 0,
      ratings: 0,
      average: null,
      averageWithheld: 'below_floor' as const,
    })),
  },
}
export const Draft: Story = {
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('No results yet')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Review & publish' })).toBeVisible()
    await expect(canvas.queryByRole('group', { name: /Scans;/ })).toBeNull()
  }),
  args: { data: emptyData, place: { ...place, isLive: false } },
}
export const NothingYet: Story = {
  args: { data: emptyData },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText(/^Nothing recorded in these \d+ days$/)).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'See the code' })).toBeVisible()
    await expect(canvas.queryByText('No results yet')).toBeNull()
  }),
}
export const QuietWindow: Story = {
  args: {
    data: {
      ...emptyData,
      kpis: { ...zeroKpis, scans: resultsCount(0, 34) },
      scanPatterns: null,
    },
  },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('No customers scanned in these days')).toBeVisible()
    await expect(canvas.getByText(/No scans in these 28 days/)).toBeVisible()
    await expect(canvas.queryByRole('alert')).toBeNull()
  }),
}
export const FiguresUpdating: Story = {
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('Scans are updating')).toBeVisible()
    // An updating figure is unknown, not a zero.
    await expect(canvas.queryByText('No customers scanned in these days')).toBeNull()
    await expect(canvas.queryByText('No results yet')).toBeNull()
  }),
  args: {
    data: {
      ...emptyData,
      series: {
        bucketDays: 7,
        buckets: RESULTS_WEEKS.map((bucket) => ({
          ...bucket,
          scans: null,
          priorScans: null,
          ratings: null,
          average: null,
          averageWithheld: 'not_ready' as const,
        })),
      },
      kpis: {
        ...zeroKpis,
        scans: {
          ...zeroKpis.scans,
          value: null,
          evidence: resultsEvidence({
            state: 'updating',
            availabilityReason: 'consumer_receipt_pending',
          }),
        },
        ratings: {
          ...zeroKpis.ratings,
          value: null,
          evidence: resultsEvidence({ state: 'updating' }),
        },
        googleOpens: {
          ...zeroKpis.googleOpens,
          value: null,
          evidence: resultsEvidence({ state: 'updating' }),
        },
      },
    },
  },
}
export const NewPortal: Story = {
  args: {
    data: {
      ...emptyData,
      kpis: {
        ...zeroKpis,
        scans: resultsCount(3, 0),
        ratings: resultsCount(1, 0),
        avgRating: { ...zeroKpis.avgRating, sampleCount: 1 },
      },
      linkTaps: {
        total: 0,
        countedSince: '2026-11-01',
        removedTaps: 0,
        rows: healthy.linkTaps!.rows.slice(0, 2).map((row) => ({ ...row, taps: 0 })),
      },
      series: {
        bucketDays: 7,
        buckets: RESULTS_WEEKS.map((bucket, i) => ({
          ...bucket,
          scans: i === 0 ? 3 : 0,
          priorScans: 0,
          ratings: i === 0 ? 1 : 0,
          average: null,
          averageWithheld: 'below_floor',
        })),
      },
      scanPatterns: { channels: { qr: 3, nfc: 0 }, busiest: null },
      periodView: { ...healthy.periodView, scanDays: ['2026-09-03'] },
    },
  },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('1 customer rated their visit')).toBeVisible()
    await expect(canvas.getByText(/An average shows from 5 ratings/)).toBeVisible()
  }),
}

/** The owner’s live failure case: seven days, two scans, two page updates. */
const ownerDays = [
  '2026-10-26',
  '2026-10-27',
  '2026-10-28',
  '2026-10-29',
  '2026-10-30',
  '2026-10-31',
  '2026-11-01',
]
const ownerData = {
  ...emptyData,
  period: {
    startAt: new Date('2026-10-25T22:00:00Z'),
    endAt: new Date('2026-11-01T12:00:00Z'),
    timezone: 'Europe/Sofia',
  },
  localDays: {
    start: ownerDays[0]!,
    end: ownerDays[6]!,
    compareStart: '2026-10-19',
    compareEnd: '2026-10-25',
  },
  periodView: {
    ...healthy.periodView,
    period: '7d' as const,
    throughLocalDate: '2026-11-01',
  },
  kpis: { ...zeroKpis, scans: resultsCount(2, 0) },
  series: {
    bucketDays: 1 as const,
    buckets: ownerDays.map((date, index) => ({
      index,
      startLocalDate: date,
      endLocalDate: date,
      days: 1,
      scans: index === 1 ? 2 : 0,
      priorScans: 0,
      ratings: 0,
      average: null,
      averageWithheld: 'below_floor' as const,
    })),
  },
  versionMarkers: [0, 1].map((index) => ({
    version: index + 2,
    kind: 'publish' as const,
    activatedAt: new Date(`${ownerDays[index]}T10:00:00Z`),
    localDate: ownerDays[index]!,
    bucket: index,
    dayInBucket: 0,
  })),
  scanPatterns: { channels: { qr: 2, nfc: 0 }, busiest: null },
}
export const OwnersSevenDays: Story = {
  args: { data: ownerData },
  play: playInThemes(async ({ canvas }) => {
    const chart = canvas.getByRole('group', { name: /Scans;/ })
    await expect(chart.querySelectorAll('[data-bar="shown"]')).toHaveLength(7)
    await expect(canvas.getByText('Page updated Oct 26, Oct 27')).toBeVisible()
    chart.focus()
    await userEvent.keyboard('{Home}{ArrowRight}')
    await expect(
      canvas.getAllByText(
        /^Tue Oct 27 · 2 scans · page updated · against 0 in Oct 20$/,
      )[0],
    ).toBeVisible()
    await userEvent.keyboard('{End}')
    await expect(
      canvas.getAllByText(/^Sun Nov 1 · 0 scans · against 0 in Oct 25$/)[0],
    ).toBeVisible()
  }),
}
export const OnlyOneNonzeroBar: Story = {
  play: playInThemes(async ({ canvas }) => {
    const chart = canvas.getByRole('group', { name: /Scans;/ })
    const bars = [...chart.querySelectorAll<HTMLElement>('[data-bar="shown"]')]
    const heights = bars.map((bar) => bar.getBoundingClientRect().height)
    // The one week with scans is the only one that rises above the baseline.
    await expect(heights.filter((height) => height > 0)).toHaveLength(1)
    await expect(heights[2]).toBeGreaterThan(0)
  }),
  args: {
    data: {
      ...healthy,
      kpis: { ...healthy.kpis, scans: resultsCount(7, 0) },
      series: {
        bucketDays: 7,
        buckets: RESULTS_WEEKS.map((bucket, i) => ({
          ...bucket,
          scans: i === 2 ? 7 : 0,
        })),
      },
    },
  },
}
export const FourDigitWeek: Story = {
  play: playInThemes(async ({ canvas }) => {
    const chart = canvas.getByRole('group', { name: /Scans;/ })
    await expect(within(chart.closest('figure')!).getAllByText('3,900')[0]).toBeVisible()
  }),
  args: {
    data: {
      ...healthy,
      kpis: { ...healthy.kpis, scans: resultsCount(4312, 4200) },
      series: {
        bucketDays: 7,
        buckets: RESULTS_WEEKS.map((bucket, i) => ({
          ...bucket,
          scans: i === 0 ? 3900 : 103,
        })),
      },
    },
  },
}
export const NinetyDaysPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: {
    data: {
      ...healthy,
      period: { ...healthy.period, startAt: new Date('2026-07-02T21:00:00Z') },
      periodView: { ...healthy.periodView, period: '91d' },
      kpis: { ...healthy.kpis, scans: resultsCount(1196, 1200) },
      versionMarkers: healthy.versionMarkers.map((marker) => ({
        ...marker,
        bucket: 11,
        dayInBucket: 4,
      })),
      localDays: {
        start: '2026-07-03',
        end: '2026-09-30',
        compareStart: '2026-04-04',
        compareEnd: '2026-07-02',
      },
      series: {
        bucketDays: 7,
        buckets: Array.from({ length: 13 }, (_, index) => {
          const date = (offset: number) =>
            new Date(Date.UTC(2026, 6, 3 + offset)).toISOString().slice(0, 10)
          return {
            ...RESULTS_WEEKS[0]!,
            index,
            startLocalDate: date(index * 7),
            endLocalDate: date(Math.min(89, index * 7 + 6)),
            days: Math.min(7, 90 - index * 7),
            scans: 50 + index * 7,
            priorScans: index === 0 ? 1200 : 0,
            ratings: index === 0 ? 118 : 0,
            average: index === 0 ? 4.4 : null,
            averageWithheld: index === 0 ? null : ('below_floor' as const),
          }
        }),
      },
    },
  },
  play: playInThemes(async ({ canvas }) => {
    await expect(
      // Thirteen pairs: both values of each sit under the axis, shown first.
      within(canvas.getByRole('group', { name: /Scans;/ })).getAllByText(/^134 · 0$/),
    ).toHaveLength(1)
  }),
}

/** The default page: one period, one line per band, no comparison asked for. */
export const CompareOff: Story = {
  args: { data: RESULTS_COMPARE_OFF },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    await expect(canvas.getByText('Yes, 412 customers scanned the code')).toBeVisible()
    await expect(canvas.queryByText(/\+31/)).toBeNull()
    await expect(canvas.getByText('Counted through Sep 30, Sofia time')).toBeVisible()
    await expect(
      canvas.getByText(
        'Today so far: 6 scans · 1 rating · 1 to Google · counted from tomorrow',
      ),
    ).toBeVisible()
  }),
}
export const CompareOff320: Story = { ...CompareOff, parameters: NARROW }
export const CompareOff390: Story = { ...CompareOff, parameters: PHONE }

// The chart key includes the fixture year when it differs from the viewer's year.
const chartDates = (range: string) =>
  new Date().getFullYear() === 2026 ? range : `${range}, 2026`

export const CompareOn: Story = {
  args: { data: healthy },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByRole('switch', { name: 'Compare' })).toBeChecked()
    // Grey for an ordinary move, with its number and the dates it is against.
    await expect(canvas.getAllByText(/vs Aug 6 – Sep 2/)[0]).toBeVisible()
    // The chart sets each week against the compared week: grey columns, both values printed.
    const chart = canvas.getByRole('group', { name: /Scans;/ })
    await expect(chart.querySelectorAll('[data-bar="shown"]')).toHaveLength(4)
    await expect(chart.querySelectorAll('[data-bar="compared"]')).toHaveLength(4)
    const figure = chart.closest('figure')!
    await expect(within(figure).getAllByText('86')[0]).toBeVisible()
    // The key names both windows by their dates, the picked one first.
    await expect(within(figure).getByText(chartDates('Sep 3 – 30'))).toBeVisible()
    await expect(within(figure).getByText(chartDates('Aug 6 – Sep 2'))).toBeVisible()
  }),
}
export const CompareOn320: Story = { ...CompareOn, parameters: NARROW }
export const CompareOn390: Story = { ...CompareOn, parameters: PHONE }

/** Counting began 20 Aug, 14 days into the earlier period: the change says "the same 14 days". */
export const CountingBeganPartWay: Story = {
  args: { data: RESULTS_MATCHED },
  play: playInThemes(async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'First scan or rating on Aug 20, so the change is read over the same 14 days in both periods.',
      ),
    ).toBeVisible()
    // The headline is the whole period; the change is read over the days both have.
    await expect(canvas.getByText('Yes, 412 customers scanned the code')).toBeVisible()
    // Both matched windows are named before the change; the total says it is the whole period.
    await expect(
      canvas.getAllByText(/Sep 17 – 30 against Aug 20 – Sep 2/)[0],
    ).toBeVisible()
    // The weeks counted on one side only stand alone over a hatch band, and say so.
    const chart = canvas.getByRole('group', { name: /Scans;/ })
    await expect(chart.querySelectorAll('[data-bar="compared"]')).toHaveLength(2)
    await expect(canvas.getByText('Not counted in Aug 6 – 19')).toBeVisible()
    // The key carries the days both sides counted.
    await expect(canvas.getByText(chartDates('Aug 20 – Sep 2'))).toBeVisible()
  }),
}
export const CountingBeganPartWay320: Story = {
  ...CountingBeganPartWay,
  parameters: NARROW,
}
export const CountingBeganPartWay390: Story = {
  ...CountingBeganPartWay,
  parameters: PHONE,
}

/** A month picked against July, counted from 14 July: days 14 to 30 of each are compared. */
export const MonthCountedFromJul14: Story = {
  args: { data: RESULTS_MATCHED_MONTH },
  play: playInThemes(async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'First scan or rating on Jul 14, so the change is read over the same 17 days in both periods.',
      ),
    ).toBeVisible()
    await expect(canvas.getAllByText(/Nov 14 – 30 against Jul 14 – 30/)[0]).toBeVisible()
  }),
}
export const MonthCountedFromJul14At320: Story = {
  ...MonthCountedFromJul14,
  parameters: NARROW,
}
export const MonthCountedFromJul14At390: Story = {
  ...MonthCountedFromJul14,
  parameters: PHONE,
}

/** A month against a shorter one: the totals AND a day's rate must agree before it wears colour. */
export const MonthAgainstShorterMonth: Story = {
  args: { data: RESULTS_SHORTER_MONTH },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText(/Scans a day: 13 against 14/)).toBeVisible()
    await expect(canvas.getAllByText(/31 days against 28/)[0]).toBeVisible()
  }),
}

export const NoEarlierRecords: Story = {
  args: { data: RESULTS_NOTHING_EARLIER },
  play: playInThemes(async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'First scan or rating on Sep 10: no counted days to compare with yet.',
      ),
    ).toBeVisible()
    await expect(canvas.getByText('Yes, 412 customers scanned the code')).toBeVisible()
    await expect(canvas.queryByText(/\+31/)).toBeNull()
  }),
}
export const NoEarlierRecords320: Story = { ...NoEarlierRecords, parameters: NARROW }
export const NoEarlierRecords390: Story = { ...NoEarlierRecords, parameters: PHONE }

/** A handful of events: the days are named in place of a weekly pattern too thin to read. */
export const ThinData: Story = {
  args: {
    data: {
      ...RESULTS_THIN,
      comparePeriod: null,
      localDays: { ...RESULTS_THIN.localDays, compareStart: null, compareEnd: null },
      periodView: {
        ...RESULTS_THIN.periodView,
        compare: 'off',
        earlierState: 'off',
        earlierDates: null,
      },
    },
  },
  play: playInThemes(async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'Scanned on Sep 8, Sep 19 and Sep 27: too few for a weekly pattern.',
      ),
    ).toBeVisible()
    await expect(canvas.queryByRole('group', { name: /Scans;/ })).toBeNull()
    await expect(canvas.getByText('2 customers rated their visit')).toBeVisible()
  }),
}
export const ThinData320: Story = { ...ThinData, parameters: NARROW }
export const ThinData390: Story = { ...ThinData, parameters: PHONE }

/** Below 5 ratings in either period an average gives its counts only, no change. */
export const CountsOnly: Story = {
  args: { data: RESULTS_THIN },
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('2 customers rated their visit')).toBeVisible()
    await expect(canvas.getAllByText(/An average shows from 5 ratings/)[0]).toBeVisible()
    await expect(canvas.getByText('3 customers scanned the code')).toBeVisible()
  }),
}
export const CountsOnly320: Story = { ...CountsOnly, parameters: NARROW }
export const CountsOnly390: Story = { ...CountsOnly, parameters: PHONE }

export const UpdatingPeriod320: Story = { ...UpdatingPeriod, parameters: NARROW }
export const UpdatingPeriod390: Story = { ...UpdatingPeriod, parameters: PHONE }
