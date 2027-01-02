// Month columns against a goal: the short line across a bar is that month's goal, the
// figure sits on its own bar, and a month still counting is hatched, never dashed.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import { GoalColumns } from './goal-columns'
import type { GoalColumn } from './goal-columns-view'

const NARROW = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE = { viewport: { defaultViewport: 'mobileStaff' } } as const

const month = (
  key: string,
  value: number,
  mark: number,
  more: Partial<GoalColumn> = {},
): GoalColumn => ({
  key,
  label: key,
  value,
  figure: String(value),
  tone: 'since',
  mark,
  met: value >= mark,
  line: `${key}: ${value} against a goal of ${mark}`,
  ...more,
})

const meta: Meta<typeof GoalColumns> = {
  title: 'Goals/GoalColumns',
  component: GoalColumns,
  parameters: { layout: 'padded' },
  args: {
    caption: 'Scans each month. The line is the month’s goal.',
    label: 'Scans; use left and right arrows to inspect each month.',
    hint: 'Each month against its goal.',
    columns: [
      month('Aug', 80, 100),
      month('Sep', 104, 100),
      month('Oct', 96, 100),
      month('Nov', 41, 100, { tone: 'open', met: false }),
    ],
  },
}

export default meta
type Story = StoryObj<typeof GoalColumns>

export const OpenMonthHatched: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Every month prints its figure at its own bar, not lifted onto the goal's line.
    await expect(canvas.getByText('80')).toBeVisible()
    await expect(canvas.getByText('41')).toBeVisible()
    // No dashed edge anywhere: dashed is the compared line's alone.
    await expect(canvasElement.querySelector('[class*="border-dashed"]')).toBeNull()
  }),
}
export const OpenMonthHatched320: Story = { ...OpenMonthHatched, parameters: NARROW }
export const OpenMonthHatched390: Story = { ...OpenMonthHatched, parameters: PHONE }

const WEEKS = [
  'Oct 5',
  'Oct 12',
  'Oct 19',
  'Oct 26',
  'Nov 2',
  'Nov 9',
  'Nov 16',
  'Nov 23',
  'Nov 30',
  'Dec 7',
  'Dec 14',
  'Dec 21',
  'Dec 28',
]

/** A quarter of weeks on the narrowest phone: the first and last dates stay inside. */
export const ThirteenWeeks320: Story = {
  args: { columns: WEEKS.map((week) => month(week, 8, 7)) },
  parameters: NARROW,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const first = canvas.getByText('Oct 5')
    const row = first.parentElement!.parentElement!.getBoundingClientRect()
    for (const name of [first, canvas.getByText('Dec 28')]) {
      const box = name.getBoundingClientRect()
      await expect(box.left).toBeGreaterThanOrEqual(row.left)
      await expect(box.right).toBeLessThanOrEqual(row.right)
    }
    for (const week of WEEKS) {
      const name = canvas.getByText(week)
      if (getComputedStyle(name).display === 'none') continue
      await expect(name.getBoundingClientRect().height).toBeLessThan(20)
    }
  },
}
