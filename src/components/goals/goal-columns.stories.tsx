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
