// Paired rows: the shown period's bar on top, the compared one thin and grey below,
// both values printed at their ends. Rows of a card share one scale.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { pairRows } from '#/shared/domain/period/paired-columns'
import { PairedBars } from './paired-bars'

const meta: Meta<typeof PairedBars> = {
  title: 'Patterns/Paired bars',
  component: PairedBars,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj<typeof PairedBars>

const [website, calls] = pairRows([
  { shown: 344, compared: 306 },
  { shown: 60, compared: 71 },
])

/** The longest row fills its track; the others share its scale. */
export const Rows: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-3">
      <PairedBars
        shown={{ share: website?.shownShare ?? 0, text: '344' }}
        compared={{ share: website?.comparedShare ?? 0, text: '306' }}
      />
      <PairedBars
        shown={{ share: calls?.shownShare ?? 0, text: '60' }}
        compared={{ share: calls?.comparedShare ?? 0, text: '71' }}
      />
    </div>
  ),
  play: playInThemes(async ({ canvasElement }) => {
    expect(canvasElement.querySelectorAll('[data-slot="paired-bars"]')).toHaveLength(2)
  }),
}

/** A category row wears its own hue for the shown period; the compared bar stays grey. */
export const InACategoryHue: Story = {
  args: {
    shown: { share: 0.7, text: '96' },
    compared: { share: 0.5, text: '61' },
    shownInk: 'bg-chart-2',
  },
}

/** Nothing to compare with: the shown bar alone. */
export const ShownOnly: Story = {
  args: { shown: { share: 0.6, text: '12' }, compared: null },
}
