// Paired columns: the shown column on the left, the grey compared column on its
// right at 60% width, both values printed. Both themes, and 320 px.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { CompareKey } from './compare-key'
import { PairedColumns, type PairedColumnInput } from './paired-columns'

const WEEKS: readonly PairedColumnInput[] = [
  { key: 'a', label: 'Nov 4 – 10', shown: 9, compared: 3 },
  { key: 'b', label: 'Nov 11 – 17', shown: 5, compared: 4 },
  { key: 'c', label: 'Nov 18 – 24', shown: 8, compared: 3 },
  { key: 'd', label: 'Nov 25 – Dec 1', shown: 5, compared: 2 },
]

const THIRTEEN: readonly PairedColumnInput[] = Array.from({ length: 13 }, (_, index) => ({
  key: `w${index}`,
  label: `Week ${index + 1}`,
  shown: 80 + ((index * 17) % 40),
  compared: 60 + ((index * 11) % 40),
}))

const meta: Meta<typeof PairedColumns> = {
  title: 'Patterns/Paired columns',
  component: PairedColumns,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    pairs: WEEKS,
    caption: '27 new reviews in 4 weeks',
    'aria-label': 'New reviews each week',
  },
  decorators: [
    (Story) => (
      <div className="flex max-w-lg flex-col gap-3">
        <CompareKey shown="Nov 4 – Dec 1" compared="Oct 7 – Nov 3" shape="bar" />
        <Story />
      </div>
    ),
  ],
}

export default meta
type Story = StoryObj<typeof PairedColumns>

/** Shown left, compared right and narrower, both printed above the pair. */
export const ShownLeftComparedRight: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const pair = canvasElement.querySelector('[data-slot="paired-columns-pair"]')!
    const shown = pair.querySelector<HTMLElement>('[data-period="shown"]')!
    const compared = pair.querySelector<HTMLElement>('[data-period="compared"]')!
    expect(shown.getBoundingClientRect().left).toBeLessThan(
      compared.getBoundingClientRect().left,
    )
    expect(compared.getBoundingClientRect().width).toBeLessThan(
      shown.getBoundingClientRect().width,
    )
    expect(pair).toHaveTextContent('9')
    expect(pair).toHaveTextContent('3')
  }),
}

/** Compare off: the shown columns alone, at full width. */
export const ShownOnly: Story = {
  args: { pairs: WEEKS.map((week) => ({ ...week, compared: null })) },
}

/** Past 8 pairs the values move under the axis as one small line each. */
export const ThirteenWeeks: Story = {
  args: { pairs: THIRTEEN, caption: 'Reviews in 13 weeks' },
  play: playInThemes(async ({ canvasElement }) => {
    expect(canvasElement).toHaveTextContent('80 · 60')
  }),
}

export const At320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(async ({ canvasElement }) => {
    const figure = canvasElement.querySelector<HTMLElement>(
      '[data-slot="paired-columns"]',
    )!
    expect(figure.scrollWidth).toBeLessThanOrEqual(figure.clientWidth)
  }),
}
