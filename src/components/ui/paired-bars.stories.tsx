// Paired rows: the shown period thick on top, the compared one thin and grey
// below, both values at the bars' ends, on one scale. Both themes, and 320 px.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { CompareKey } from './compare-key'
import { MetricDelta } from './metric-delta'
import { PairedBars, type PairedBarRow } from './paired-bars'

const delta = (value: number, percent: number | null, noise = false) => (
  <MetricDelta
    value={value}
    unit="count"
    percent={percent}
    noise={noise}
    comparisonLabel=""
  />
)

const ROWS: readonly PairedBarRow[] = [
  {
    key: '5',
    label: '5★',
    shown: 12,
    shownValue: '12 (44%)',
    compared: 3,
    comparedValue: '3 (25%)',
    change: delta(9, 300),
  },
  {
    key: '4',
    label: '4★',
    shown: 9,
    shownValue: '9 (33%)',
    compared: 4,
    comparedValue: '4 (33%)',
    change: delta(5, 125),
  },
  {
    key: '3',
    label: '3★',
    shown: 3,
    shownValue: '3 (11%)',
    compared: 0,
    comparedValue: '0 (0%)',
    change: delta(3, null, true),
  },
]

const meta: Meta<typeof PairedBars> = {
  title: 'Patterns/Paired bars',
  component: PairedBars,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { rows: ROWS, 'aria-label': 'Reviews by stars' },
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
type Story = StoryObj<typeof PairedBars>

/** Shown above compared; a compared zero is a 2 px stub, never a gap. */
export const ShownAboveCompared: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const rows = canvasElement.querySelectorAll('[data-slot="paired-bars-row"]')
    expect(rows).toHaveLength(3)
    const first = rows[0]!
    const shown = first.querySelector<HTMLElement>('[data-period="shown"]')!
    const compared = first.querySelector<HTMLElement>('[data-period="compared"]')!
    expect(shown.getBoundingClientRect().top).toBeLessThan(
      compared.getBoundingClientRect().top,
    )
    expect(shown.getBoundingClientRect().height).toBeGreaterThan(
      compared.getBoundingClientRect().height,
    )
    const stub = rows[2]!.querySelector<HTMLElement>('[data-period="compared"]')!
    expect(stub.getBoundingClientRect().width).toBeGreaterThanOrEqual(2)
  }),
}

/** Compare off: the shown bars alone. */
export const ShownOnly: Story = {
  args: { rows: ROWS.map((row) => ({ ...row, compared: null, change: null })) },
}

/** A zero in the chosen period is the same grey stub, never a bar in the period's own ink. */
export const ShownZero: Story = {
  args: {
    rows: [
      { key: '2', label: '2★', shown: 0, compared: 3 },
      { key: '1', label: '1★', shown: 1, compared: 0 },
    ],
  },
  play: playInThemes(async ({ canvasElement }) => {
    const rows = canvasElement.querySelectorAll<HTMLElement>(
      '[data-slot="paired-bars-row"]',
    )
    const zero = rows[0]!.querySelector<HTMLElement>('[data-period="shown"]')!
    expect(zero).toHaveClass('bg-chart-compared-fill')
    expect(zero.style.background).toBe('')
    expect(zero.getBoundingClientRect().width).toBe(2)
    expect(rows[0]).toHaveTextContent('0')
    const one = rows[1]!.querySelector<HTMLElement>('[data-period="shown"]')!
    expect(one).not.toHaveClass('bg-chart-compared-fill')
    expect(one.style.background).toBe('var(--chart-1)')
  }),
}

/** The narrowest phone: both values stay at the bar ends, nothing overflows. */
export const At320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(async ({ canvasElement }) => {
    const list = canvasElement.querySelector<HTMLElement>('[data-slot="paired-bars"]')!
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
  }),
}
