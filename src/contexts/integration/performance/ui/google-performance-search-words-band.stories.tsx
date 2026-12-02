import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type {
  getPropertyGoogleSearchWords,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import { GooglePerformanceSearchWordsBand } from './google-performance-search-words-band'
import {
  SEARCH_WORDS_ADDRESS,
  SEARCH_WORDS_PROPERTY_NAME,
  SEARCH_WORDS_ROWS,
  searchWordsReportFixture,
} from './google-search-words-fixtures'

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111'

const renewLease = (async (input: { data: { leaseRef: string } }) => ({
  ok: true as const,
  lease: {
    leaseRef: input.data.leaseRef,
    expiresAt: '2030-08-12T12:20:30.000Z',
    ttlSeconds: 30,
    renewAfterMs: 10_000 as const,
  },
})) as unknown as typeof renewPropertyGooglePerformanceLease

const reading = (result: unknown) =>
  (async () => result) as unknown as typeof getPropertyGoogleSearchWords

const ready = (overrides: Parameters<typeof searchWordsReportFixture>[0] = {}) =>
  reading({ status: 'ready', data: searchWordsReportFixture(overrides) })

const meta = {
  title: 'Property/GooglePerformanceSearchWordsBand',
  component: GooglePerformanceSearchWordsBand,
  parameters: { layout: 'padded' },
  decorators: [
    AuthedRouterDecorator,
    (Story) => (
      <div className="@container">
        <Story />
      </div>
    ),
  ],
  args: {
    propertyId: PROPERTY_ID,
    propertyName: SEARCH_WORDS_PROPERTY_NAME,
    address: SEARCH_WORDS_ADDRESS,
    businessFamily: 'lodging',
    periodKey: '28d',
    confirmedThrough: '2026-11-20',
    month: undefined,
    comparing: true,
    onSwitchPeriod: fn(),
    serverFns: { getSearchWords: ready(), renewLease },
  },
} satisfies Meta<typeof GooglePerformanceSearchWordsBand>

export default meta
type Story = StoryObj<typeof meta>

const withRead = (read: typeof getPropertyGoogleSearchWords): Story['args'] => ({
  serverFns: { getSearchWords: read, renewLease },
})

const PHONE_320 = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE_390 = { viewport: { defaultViewport: 'mobileStaff' } } as const

/**
 * Compare on: the answer, a paired bar row per group (the month picked in the group's
 * hue, September in outlined grey) on the phrases counted in both months, the month
 * pair named in the header, every search behind a tap.
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('Most found you without your name'),
    ).toBeVisible()
    await expect(canvas.getByText(/whatever the period/)).toBeVisible()
    await expect(
      canvasElement.querySelectorAll('[data-slot="search-word-group"]'),
    ).toHaveLength(5)
    await expect(
      canvas.getByText(/^Bars, numbers and changes use only the 6 phrases counted/),
    ).toBeVisible()
    await expect(canvas.getByText('October against September')).toBeVisible()
    const key = canvasElement.querySelector('[data-slot="compare-key"]')
    await expect(key?.querySelector('[data-period="shown"]')).toHaveTextContent(
      'October 2026',
    )
    await expect(key?.querySelector('[data-period="compared"]')).toHaveTextContent(
      'September 2026',
    )
    await expect(canvas.getByText(/· 61 in Sep/)).toBeVisible()
    // one shown bar and one grey compared bar for each group that has a figure
    await expect(
      canvasElement.querySelectorAll('[data-bar="shown"]').length,
    ).toBeGreaterThan(0)
    await expect(canvasElement.querySelectorAll('[data-bar="compared"]')).toHaveLength(
      canvasElement.querySelectorAll('[data-bar="shown"]').length,
    )
  },
}

/** Compare off: one bar per group in its hue, no grey, no pair chip, a key of one. */
export const CompareOff: Story = {
  args: {
    comparing: false,
    ...withRead(
      ready({
        comparison: 'off',
        comparisonMonth: null,
        comparisonOnlyRows: [],
        rows: SEARCH_WORDS_ROWS.map((row) => ({
          ...row,
          comparisonValue: null,
          comparisonThreshold: null,
        })),
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Most found you without your name')
    await expect(canvas.queryByText('October against September')).toBeNull()
    await expect(canvasElement.querySelectorAll('[data-bar="compared"]')).toHaveLength(0)
    await expect(
      canvasElement.querySelectorAll('[data-bar="shown"]').length,
    ).toBeGreaterThan(0)
    await expect(canvasElement.querySelector('[data-period="compared"]')).toBeNull()
  },
}

/** "See every search" opens the whole month, grouped. */
export const SeeEverySearch: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'See every search' }))
    await expect(canvas.getByLabelText('Every search, grouped, scrollable')).toBeVisible()
    await expect(canvas.getByText('where to stay near the aquarium')).toBeVisible()
    await expect(
      canvasElement.querySelectorAll('[data-slot="search-word-row"]'),
    ).toHaveLength(8)
  },
}

export const WhatIsNew: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: "What's new and what moved" }),
    )
    await expect(canvas.getByText('New in October')).toBeVisible()
    await expect(canvas.getByText('Moved most')).toBeVisible()
  },
}

/** On a phone the band stays compact; the list waits behind its tap. */
export const Phone320: Story = {
  parameters: PHONE_320,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('October against September')).toBeVisible()
    const toggle = await canvas.findByRole('button', { name: 'See every search' })
    await expect(canvas.queryByText('where to stay near the aquarium')).toBeNull()
    await userEvent.click(toggle)
    await expect(canvas.getByText('where to stay near the aquarium')).toBeVisible()
    await expect(
      canvasElement.ownerDocument.documentElement.scrollWidth,
    ).toBeLessThanOrEqual(canvasElement.ownerDocument.documentElement.clientWidth)
  },
}

export const Phone390: Story = {
  parameters: PHONE_390,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('October against September')).toBeVisible()
    await expect(
      canvasElement.ownerDocument.documentElement.scrollWidth,
    ).toBeLessThanOrEqual(canvasElement.ownerDocument.documentElement.clientWidth)
    await userEvent.click(await canvas.findByRole('button', { name: 'See every search' }))
    await expect(canvas.getByLabelText('Every search, grouped, scrollable')).toBeVisible()
  },
}

export const MonthPicked: Story = {
  args: { periodKey: '2026-10', month: '2026-10' },
}

/** Fewer than five phrases with a count: phrases are counted, and the page says so. */
export const QuietProfile: Story = {
  args: withRead(
    ready({
      comparison: 'off',
      comparisonMonth: null,
      comparisonOnlyRows: [],
      rows: SEARCH_WORDS_ROWS.filter((row) => row.value === null || row.value > 100).map(
        (row) => ({ ...row, comparisonValue: null, comparisonThreshold: null }),
      ),
    }),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(/Google gave a count for only 2 phrases/),
    ).toBeVisible()
  },
}

/** Only "fewer than N" phrases: no counts yet. */
export const NoCountsYet: Story = {
  args: withRead(
    ready({
      comparison: 'off',
      comparisonMonth: null,
      comparisonOnlyRows: [],
      rows: SEARCH_WORDS_ROWS.filter((row) => row.value === null).map((row) => ({
        ...row,
        comparisonValue: null,
        comparisonThreshold: null,
      })),
    }),
  ),
}

export const NoWordListForThisBusiness: Story = {
  args: { businessFamily: null },
}

/** Cut at the cap: no share and no claim, only what RepKey read. */
export const FirstTwoHundredPhrases: Story = {
  args: withRead(ready({ truncated: true })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('RepKey read the first 11 phrases Google sent'),
    ).toBeVisible()
  },
}

export const MonthBeforeCutShort: Story = {
  args: withRead(ready({ comparison: 'partial' })),
}

/** Dec 2, the page on November: Google has not sent it yet. */
export const MonthNotInYet: Story = {
  args: {
    periodKey: '2026-11',
    month: '2026-11',
    confirmedThrough: '2026-12-01',
    ...withRead(
      ready({
        month: '2026-11',
        comparison: 'off',
        comparisonMonth: null,
        comparisonOnlyRows: [],
        rows: [],
      }),
    ),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(
        "November's search words aren't in from Google yet (up to 5 days)",
      ),
    ).toBeVisible()
    await userEvent.click(
      canvas.getByRole('button', { name: 'Switch the page to October 2026' }),
    )
    await expect(args.onSwitchPeriod).toHaveBeenCalledWith('2026-10')
  },
}

/** The page is on 28 days and Google's newest month is not in: the month before is shown, with a way to move the page to it. */
export const EarlyInTheMonth: Story = {
  args: { confirmedThrough: '2026-12-01' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(
        "November's search words aren't in from Google yet (up to 5 days).",
      ),
    ).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: 'Switch the page to October 2026' }),
    ).toBeVisible()
  },
}

export const NoFiguresForTheMonthBefore: Story = {
  args: withRead(ready({ comparison: 'no_figures' })),
}

export const MonthBeforeCouldNotBeRead: Story = {
  args: withRead(ready({ comparison: 'unavailable' })),
}

export const NothingListed: Story = {
  args: withRead(ready({ rows: [] })),
}

export const MonthOutOfRange: Story = {
  args: {
    month: '2020-01',
    periodKey: '2020-01',
    ...withRead(
      reading({ status: 'unavailable', reason: 'month_out_of_range', action: null }),
    ),
  },
}

export const Loading: Story = {
  args: withRead(
    (() => new Promise(() => {})) as unknown as typeof getPropertyGoogleSearchWords,
  ),
}

export const CouldNotLoad: Story = {
  args: withRead(
    reading({
      status: 'error',
      errorCode: 'temporarily_unavailable',
      retryable: true,
      retryAfterSeconds: null,
    }),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('Search words could not be loaded'),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

export const LeaseRefused: Story = {
  args: {
    serverFns: {
      getSearchWords: ready({ retrievedAt: '2020-08-12T12:20:00.000Z' }),
      renewLease: (async () => ({
        ok: false,
      })) as unknown as typeof renewPropertyGooglePerformanceLease,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Search words were cleared')).toBeVisible()
  },
}

export const ExpiredContent: Story = {
  args: withRead(ready({ contentExpiresAt: '2020-08-12T12:35:00.000Z' })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Search words were cleared')).toBeVisible()
    await expect(canvas.queryByText('where to stay near the aquarium')).toBeNull()
  },
}
