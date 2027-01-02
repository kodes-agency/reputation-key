import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent } from 'storybook/test'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import { GooglePerformanceCompareChart } from './google-performance-compare-chart'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'

const meta = {
  title: 'Property/GooglePerformanceCompareChart',
  component: GooglePerformanceCompareChart,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    report: googlePerformanceReportFixture({ period: '28d' }),
    metricKey: 'views',
    title: 'Profile views',
    noun: 'profile views',
  },
} satisfies Meta<typeof GooglePerformanceCompareChart>

export default meta
type Story = StoryObj<typeof meta>

const PHONE_320 = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE_390 = { viewport: { defaultViewport: 'mobile1' } } as const

export const TwentyEightDays: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('group', { name: /Profile views/ })).toBeVisible()
    await expect(canvas.getAllByText('Change')[0]).toBeVisible()
  },
}

export const TwentyEightDaysAt320: Story = {
  parameters: PHONE_320,
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('Dashed: Oct 5 – Nov 1, same weekdays')).toBeVisible()
    await expect(canvas.getAllByText('Oct 5 – Nov 1')[0]).toBeVisible()
  }),
}

/** With Compare off the chart draws only the shown period, and the key names only it. */
export const CompareOff: Story = {
  args: { report: googlePerformanceReportFixture({ period: '28d', compare: 'off' }) },
  parameters: PHONE_390,
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.queryByRole('radio', { name: 'Added up' })).toBeNull()
    await expect(canvas.queryByText(/Dashed/)).toBeNull()
  }),
}

export const ThreeMonthsInWeekBlocksAt390: Story = {
  args: { report: googlePerformanceReportFixture({ period: '91d' }) },
  parameters: PHONE_390,
}

export const SixMonthsAt320: Story = {
  args: { report: googlePerformanceReportFixture({ period: '175d' }) },
  parameters: PHONE_320,
}

export const MonthAgainstShorterMonthAt320: Story = {
  args: {
    report: googlePerformanceReportFixture({
      period: '2026-10',
      compare: 'month_before',
    }),
  },
  parameters: PHONE_320,
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByText('31 days')).toBeVisible()
    await expect(canvas.getByText('30 days')).toBeVisible()
    await expect(canvas.getByText(/^(Ahead|Behind) by [\d,]+ on Oct 31$/)).toBeVisible()
  }),
}

/** A month against a month is added up: both totals climb from 0 and a strip says who is ahead. */
export const MonthAddedUpAt390: Story = {
  args: {
    report: googlePerformanceReportFixture({
      period: '2026-08',
      compare: 'month_before',
      confirmedThroughLocalDate: '2026-11-29',
    }),
  },
  parameters: PHONE_390,
  play: playInThemes(async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'Added up' })).toBeChecked()
    await expect(canvas.getByText(/^(Ahead|Behind) by [\d,]+ on Aug 31$/)).toBeVisible()
  }),
}

/** One tap brings the days back, with the weekday note that day-number alignment needs. */
export const EachDayOneTapAway: Story = {
  args: {
    report: googlePerformanceReportFixture({
      period: '2026-10',
      compare: 'month_before',
    }),
  },
  parameters: PHONE_390,
  play: playInThemes(async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Each day' }))
    await expect(
      canvas.getByText('Oct starts on a Thursday, Sep on a Tuesday'),
    ).toBeVisible()
    await userEvent.click(canvas.getByRole('radio', { name: 'Added up' }))
    await expect(canvas.queryByText(/starts on a/)).toBeNull()
  }),
}

export const MonthInProgressAt390: Story = {
  args: {
    report: googlePerformanceReportFixture({
      period: '2026-11',
      confirmedThroughLocalDate: '2026-11-27',
    }),
  },
  parameters: PHONE_390,
}

export const LaggingDaysAt320: Story = {
  args: { report: googlePerformanceReportFixture({ period: '28d', lateDays: 3 }) },
  parameters: PHONE_320,
  play: async ({ canvas }) => {
    await expect(canvas.getByText('same 25 days')).toBeVisible()
  },
}

export const LaggingWeekBlocksAt390: Story = {
  args: { report: googlePerformanceReportFixture({ period: '91d', lateDays: 10 }) },
  parameters: PHONE_390,
}

/** Small counts are week columns, the shown one on the left, with both values printed. */
export const SmallNumbersAsWeekColumnsAt320: Story = {
  args: {
    report: googlePerformanceReportFixture({ period: '28d', scale: 0.5 }),
    metricKey: 'calls',
    title: 'Calls',
    noun: 'calls',
  },
  parameters: PHONE_320,
  play: playInThemes(async ({ canvas }) => {
    await expect(
      canvas.getByRole('group', {
        name: /Calls\. Use the left and right arrow keys to read each week/,
      }),
    ).toBeVisible()
  }),
}

export const ComparisonDidNotLoad: Story = {
  args: { report: googlePerformanceReportFixture({ comparison: 'failed' }) },
  parameters: PHONE_320,
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Didn’t load')).toBeVisible()
  },
}

export const StepThroughDaysAt320: Story = {
  parameters: PHONE_320,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Previous' }))
    await expect(canvas.getByRole('button', { name: 'Show the totals' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Show the totals' }))
    await expect(canvas.queryByRole('button', { name: 'Show the totals' })).toBeNull()
  },
}

export const DailyValuesTable: Story = {
  play: async ({ canvas }) => {
    const summary = canvas.getByText('View daily values')
    await expect(summary.querySelectorAll('svg')).toHaveLength(1)
    await userEvent.click(summary)
    await expect(canvas.getByRole('table')).toBeVisible()
  },
}
