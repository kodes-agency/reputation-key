// Paired rows: the shown period a thick bar with its value at the end, the compared
// period a thin grey bar below it, on one zero-based scale. Both themes, 320 and 390.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import { CompareKey } from './compare-key'
import { PairedBars } from './paired-bars'

const NARROW = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE = { viewport: { defaultViewport: 'mobileStaff' } } as const

const meta: Meta<typeof PairedBars> = {
  title: 'Patterns/Paired bars',
  component: PairedBars,
  parameters: { layout: 'padded' },
  args: {
    rows: [
      { key: 'scans', label: 'Scans', shown: 412, compared: 381 },
      { key: 'rated', label: 'Rated', shown: 118, compared: 103, detail: '29% of scans' },
      { key: 'google', label: 'Went to Google', shown: 36, compared: 41 },
      { key: 'notes', label: 'Private notes', shown: 9, compared: null },
    ],
  },
  decorators: [
    (Story) => (
      <div className="flex flex-col gap-2">
        <CompareKey shape="bar" shown="Sep 3 – 30" compared="Aug 6 – Sep 2" />
        <Story />
      </div>
    ),
  ],
}

export default meta
type Story = StoryObj<typeof PairedBars>

export const Rows: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('412')).toBeVisible()
    await expect(canvas.getByText('381')).toBeVisible()
    // A row with nothing to compare draws its own bar alone.
    await expect(canvas.getByText('9')).toBeVisible()
  }),
}
export const Rows320: Story = { ...Rows, parameters: NARROW }
export const Rows390: Story = { ...Rows, parameters: PHONE }
