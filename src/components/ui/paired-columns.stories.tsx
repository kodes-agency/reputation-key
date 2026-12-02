// Paired columns: the period you picked on the left, the period you compare it with
// beside it in grey, both values printed. Checked in both themes and at 320 and 390 px.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import { CompareKey } from './compare-key'
import { PairedColumns, type PairedColumnItem } from './paired-columns'

const NARROW = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE = { viewport: { defaultViewport: 'mobileStaff' } } as const

const WEEKS = [
  ['Sep 3', 108, 86],
  ['Sep 10', 100, 92],
  ['Sep 17', 88, 89],
  ['Sep 24', 116, 114],
] as const

const item = (
  label: string,
  shown: number | null,
  compared: number | null,
  more: Partial<PairedColumnItem> = {},
): PairedColumnItem => ({
  key: label,
  label,
  shown,
  compared,
  figure: shown === null ? null : String(shown),
  line: `${label}: ${shown} against ${compared}`,
  ...more,
})

const key = <CompareKey shape="bar" shown="Sep 3 – 30" compared="Aug 6 – Sep 2" />

const meta: Meta<typeof PairedColumns> = {
  title: 'Patterns/Paired columns',
  component: PairedColumns,
  parameters: { layout: 'padded' },
  args: {
    caption: 'Scans each week',
    label: 'Scans; use left and right arrows to inspect each week.',
    hint: '',
    showCompared: true,
    columns: WEEKS.map(([label, shown, compared]) => item(label, shown, compared)),
    compareKey: key,
  },
}

export default meta
type Story = StoryObj<typeof PairedColumns>

/** The shown column left in violet, the compared one right and grey, both values above. */
export const Compared: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvasElement.querySelectorAll('[data-bar="shown"]')).toHaveLength(4)
    await expect(canvasElement.querySelectorAll('[data-bar="compared"]')).toHaveLength(4)
    await expect(canvas.getAllByText('108')[0]).toBeVisible()
    await expect(canvas.getAllByText('86')[0]).toBeVisible()
    const group = canvas.getByRole('group', { name: /Scans;/ })
    group.focus()
    await userEvent.keyboard('{Home}')
    await expect(canvas.getAllByText('Sep 3: 108 against 86')[0]).toBeVisible()
  }),
}
export const Compared320: Story = { ...Compared, parameters: NARROW }
export const Compared390: Story = { ...Compared, parameters: PHONE }

/** Compare off: the shown columns alone, one figure each, no grey. */
export const NotCompared: Story = {
  args: { showCompared: false, compareKey: undefined },
  play: playInThemes(async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-bar="compared"]')).toHaveLength(0)
  }),
}
export const NotCompared320: Story = { ...NotCompared, parameters: NARROW }

/** Counting began part-way: the first two weeks have no compared column, over a hatch band. */
export const CountingBeganPartWay: Story = {
  args: {
    columns: WEEKS.map(([label, shown, compared], index) =>
      item(label, shown, index < 2 ? null : compared),
    ),
    notCountedWords: 'Not counted in Aug 6 – 19',
    compareKey: <CompareKey shape="bar" shown="Sep 17 – 30" compared="Aug 20 – Sep 2" />,
  },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvasElement.querySelectorAll('[data-bar="compared"]')).toHaveLength(2)
    await expect(canvas.getByText('Not counted in Aug 6 – 19')).toBeVisible()
  }),
}
export const CountingBeganPartWay320: Story = {
  ...CountingBeganPartWay,
  parameters: NARROW,
}

/** A column still counting is hatched, never dashed. */
export const StillCounting: Story = {
  args: {
    columns: [
      item('Nov 2', 19, 17),
      item('Nov 9', 9, 12),
      item('Nov 16', 5, 6, { stillCounting: true }),
    ],
    hint: 'The hatched column is this week so far.',
  },
}
export const StillCounting320: Story = { ...StillCounting, parameters: NARROW }

/** Thirteen pairs: both values of a pair sit under the axis, shown first. */
export const ThirteenWeeks: Story = {
  args: {
    columns: Array.from({ length: 13 }, (_, index) =>
      item(`W${index + 1}`, 120 + index * 3, 100 + index * 2),
    ),
  },
  play: playInThemes(async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('120 · 100')).toBeVisible()
  }),
}
export const ThirteenWeeks320: Story = { ...ThirteenWeeks, parameters: NARROW }
