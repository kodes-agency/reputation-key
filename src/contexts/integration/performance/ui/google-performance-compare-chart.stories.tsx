import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent } from 'storybook/test'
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
    await expect(canvas.getByText('Change')).toBeVisible()
  },
}

export const TwentyEightDaysAt320: Story = { parameters: PHONE_320 }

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
  play: async ({ canvas }) => {
    await expect(canvas.getByText('31 days')).toBeVisible()
    await expect(canvas.getByText('30 days')).toBeVisible()
  },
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

export const SmallNumbersAsBarsAt320: Story = {
  args: {
    report: googlePerformanceReportFixture({ period: '28d', scale: 0.5 }),
    metricKey: 'calls',
    title: 'Calls',
    noun: 'calls',
  },
  parameters: PHONE_320,
}

export const ComparisonDidNotLoad: Story = {
  args: { report: googlePerformanceReportFixture({ comparison: 'failed' }) },
  parameters: PHONE_320,
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Did not load')).toBeVisible()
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
    await userEvent.click(canvas.getByText('View daily values'))
    await expect(canvas.getByRole('table')).toBeVisible()
  },
}
