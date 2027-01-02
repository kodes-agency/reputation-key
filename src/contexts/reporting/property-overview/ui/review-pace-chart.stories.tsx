// The running total under the Overview tiles, over the turn of a year. The page's
// own story, DailyComparison, has the figures and the table.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { addLocalDays } from '#/shared/domain/local-days'
import ReviewPaceChart from './review-pace-chart'

const meta: Meta<typeof ReviewPaceChart> = {
  title: 'Property/ReviewPaceChart',
  component: ReviewPaceChart,
  parameters: { layout: 'padded' },
}
export default meta
type Story = StoryObj<typeof ReviewPaceChart>

/** 56 days hold no date twice, so a day reads without its year on the axis. */
export const AcrossNewYear: Story = {
  args: {
    rows: Array.from({ length: 28 }, (_, day) => ({
      date: addLocalDays('2026-12-13', day),
      priorDate: addLocalDays('2026-11-15', day),
      current: day * 5,
      previous: day * 4,
    })),
  },
  play: async ({ canvasElement }) => {
    const labels = await waitFor(() => {
      const ticks = canvasElement.querySelectorAll('.recharts-xAxis-tick-labels text')
      expect(ticks.length).toBeGreaterThan(1)
      return [...ticks].map((tick) => tick.textContent)
    })
    expect(labels[0]).toBe('Dec 13')
    expect(labels.at(-1)).toBe('Jan 9')
    expect(labels.join(' ')).not.toMatch(/20\d\d/u)
  },
}
