import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type {
  getPropertyGoogleSearchWords,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import { GooglePerformanceSearchWordsBand } from './google-performance-search-words-band'
import {
  SEARCH_WORDS_PROPERTY_NAME,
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
    periodKey: '28d',
    month: undefined,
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

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(
        "6 of the 8 searches with a count don't seem to use your name",
      ),
    ).toBeVisible()
    await expect(canvas.getByText(/whatever the period/)).toBeVisible()
  },
}

/** On a phone the list waits behind "See the top words". */
export const Phone320: Story = {
  parameters: PHONE_320,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const toggle = await canvas.findByRole('button', { name: 'See the top words' })
    await expect(canvas.getByText('boutique hotel boston')).not.toBeVisible()
    await userEvent.click(toggle)
    await expect(canvas.getByText('boutique hotel boston')).toBeVisible()
    await expect(
      canvasElement.ownerDocument.documentElement.scrollWidth,
    ).toBeLessThanOrEqual(canvasElement.ownerDocument.documentElement.clientWidth)
  },
}

export const Phone390: Story = {
  parameters: PHONE_390,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'See the top words' }),
    )
    await userEvent.click(canvas.getByRole('button', { name: /Show all/ }))
    await expect(
      canvas.getByRole('list', { name: 'All search words, scrollable' }),
    ).toBeVisible()
  },
}

export const ShowAll: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const rowCount = () =>
      canvasElement.querySelectorAll('[data-slot="search-word-row"]').length
    await canvas.findByRole('button', { name: /Show all 11/ })
    await expect(rowCount()).toBe(5)
    await userEvent.click(canvas.getByRole('button', { name: /Show all 11/ }))
    await expect(rowCount()).toBe(11)
    await expect(canvas.getByRole('button', { name: 'Show top 5' })).toBeVisible()
  },
}

export const MonthPicked: Story = {
  args: { periodKey: '2026-10', month: '2026-10' },
}

export const TopTwoHundred: Story = {
  args: withRead(ready({ truncated: true })),
}

export const NoFiguresForTheMonthBefore: Story = {
  args: withRead(ready({ comparison: 'no_figures' })),
}

export const MonthBeforeCouldNotBeRead: Story = {
  args: withRead(ready({ comparison: 'unavailable' })),
}

export const MonthBeforeCutShort: Story = {
  args: withRead(ready({ comparison: 'partial' })),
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
    await expect(canvas.queryByText('boutique hotel boston')).toBeNull()
  },
}
