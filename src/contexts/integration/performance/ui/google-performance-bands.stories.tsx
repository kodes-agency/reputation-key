import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { GooglePerformanceActionsBand } from './google-performance-actions-band'
import { GooglePerformanceDiscoveryBand } from './google-performance-discovery-band'
import {
  googlePerformanceReportFixture,
  type GooglePerformanceReportFixtureOptions,
} from './google-performance-report-fixtures'
import { GooglePerformanceViewsBand } from './google-performance-views-band'

function Bands({ report }: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  return (
    <div className="@container flex flex-col gap-4">
      <GooglePerformanceViewsBand
        report={report}
        onCompareLastYear={() => undefined}
        chart={
          <div
            role="img"
            aria-label="The chart is drawn here"
            className="flex h-32 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground"
          >
            Chart slot
          </div>
        }
      />
      <GooglePerformanceActionsBand report={report} />
      <GooglePerformanceDiscoveryBand report={report} />
    </div>
  )
}

const meta = {
  title: 'Property/GooglePerformanceBands',
  component: Bands,
  parameters: { layout: 'padded' },
  args: { report: googlePerformanceReportFixture() },
} satisfies Meta<typeof Bands>

export default meta
type Story = StoryObj<typeof meta>

const withReport = (options: GooglePerformanceReportFixtureOptions): Story => ({
  args: { report: googlePerformanceReportFixture(options) },
})

export const Default: Story = { play: playInThemes() }

export const Phone320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Both windows are named by their dates, the shown one first.
    await expect(canvas.getAllByText('Oct 5 – Nov 1').length).toBeGreaterThan(0)
  }),
}

export const Phone390: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
}

export const Month: Story = {
  ...withReport({ period: '2026-10' }),
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(),
}

/** Every row up and ordinary alone, the band up together: the headline says so. */
export const LittleMoreOfEverything: Story = {
  ...withReport({ period: '2026-10' }),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('What did they do?')).toBeVisible()
  }),
}

export const MonthSoFar: Story = {
  ...withReport({ period: '2026-11', confirmedThroughLocalDate: '2026-11-27' }),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
}

export const LastYear: Story = withReport({ compare: 'last_year' })

export const GoogleLate: Story = {
  ...withReport({ lateDays: 3 }),
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

export const SmallNumbers: Story = {
  ...withReport({ scale: 0.02 }),
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(),
}

/** Compare off: the bands count only the shown period, with no grey mark and no key. */
export const CompareOff: Story = {
  ...withReport({ compare: 'off' }),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: playInThemes(async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="compare-key"]')).toBeNull()
    await expect(canvasElement.querySelector('[data-slot="compared-split"]')).toBeNull()
  }),
}

export const NoFiguresBefore: Story = {
  ...withReport({ comparison: 'no_figures' }),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
}

export const LastYearDidNotLoad: Story = {
  ...withReport({ compare: 'last_year', comparison: 'failed' }),
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

export const RowOpensItsDays: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = canvas.getByRole('button', { name: /^Website visits:/ })
    await expect(row).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(row)
    await expect(row).toHaveAttribute('aria-expanded', 'true')
    await expect(
      canvas.getByRole('region', { name: /Website visits by day/ }),
    ).toBeVisible()
  },
}

export const WeekdayDisclosure: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'By weekday' }))
    await expect(
      canvas.getByRole('group', { name: /Average profile views a day by weekday/ }),
    ).toBeVisible()
    // The shown column comes first in each pair, the compared one grey after it.
    const pair = canvasElement.querySelector('[data-pair]')
    const bars = [...(pair?.querySelectorAll('[data-bar]') ?? [])].map((bar) =>
      bar.getAttribute('data-bar'),
    )
    await expect(bars).toEqual(['shown', 'compared'])
  }),
}
