// Paired columns: the shown period on the left, the compared one grey on its right at
// 60% width, both values printed. One ink for the shown period, however busy a day was.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { PairedColumns } from './paired-columns'

const meta: Meta<typeof PairedColumns> = {
  title: 'Patterns/Paired columns',
  component: PairedColumns,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj<typeof PairedColumns>

const WEEK = [
  { label: 'Mon', shown: 410, compared: 380 },
  { label: 'Tue', shown: 395, compared: 402 },
  { label: 'Wed', shown: 420, compared: 360 },
  { label: 'Thu', shown: 430, compared: 371 },
  { label: 'Fri', shown: 520, compared: 440 },
  { label: 'Sat', shown: 610, compared: 505, strong: true },
  { label: 'Sun', shown: 580, compared: 490 },
]

/** A weekly shape, seven pairs, the busiest day's name in bold. */
export const ByWeekday: Story = {
  args: { columns: WEEK },
  play: playInThemes(async ({ canvasElement }) => {
    expect(
      canvasElement.querySelectorAll('[data-slot="paired-columns"] > div'),
    ).toHaveLength(7)
  }),
}

/** Beyond eight pairs both values move under the axis, one small line per pair. */
export const ManyPairs: Story = {
  args: {
    columns: Array.from({ length: 12 }, (_, index) => ({
      label: `W${index + 1}`,
      shown: 100 + index * 4,
      compared: 90 + index * 2,
    })),
  },
}

/** A compared side that was not counted draws no column: a gap is never a zero. */
export const NotCountedBefore: Story = {
  args: {
    columns: WEEK.map((column, index) => ({
      ...column,
      compared: index < 3 ? null : column.compared,
    })),
  },
}
