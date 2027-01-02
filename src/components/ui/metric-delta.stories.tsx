// A period-over-period change, drawn once: an arrow, the size, the baseline and
// the direction in words. The ink is the text-grade positive / negative pair, so
// a fall reads as a fall on every page (it used to be destructive on Ratings and
// negative on Overview). Dark is the default theme; the light variant renders the
// same lines on the light surface, and axe checks the contrast of both.
import { playInThemes } from '../../../.storybook/play-in-themes'
import { expectTokenColor } from '../../../.storybook/expect-token-color'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import { MetricDelta } from './metric-delta'

const meta: Meta<typeof MetricDelta> = {
  title: 'Patterns/Metric delta',
  component: MetricDelta,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { value: 12.5, unit: 'percent', comparisonLabel: 'vs the previous 90 days' },
}

export default meta
type Story = StoryObj<typeof MetricDelta>

/** A rise: the up arrow, the positive ink, "Up" for a screen reader. */
export const Up: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveAttribute('data-direction', 'up')
    expect(delta).toHaveTextContent('Up +12.5% vs the previous 90 days')
    expect(delta?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    await expectTokenColor(delta!, '--positive')
  }),
}

/** A fall: the down arrow and the negative ink, never the fill-grade red. */
export const Down: Story = {
  args: { value: -3.14, unit: 'points', comparisonLabel: 'vs the previous 30 days' },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveAttribute('data-direction', 'down')
    expect(delta).toHaveTextContent('Down −3.1 vs the previous 30 days')
    await expectTokenColor(delta!, '--negative')
  }),
}

/** A rating change keeps its decimal, like the headline figure it qualifies. */
export const KeepsTheDecimal: Story = {
  args: { value: 1, unit: 'points', comparisonLabel: 'vs the previous 30 days' },
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector('[data-slot="metric-delta"]')).toHaveTextContent(
      'Up +1.0 vs the previous 30 days',
    )
  },
}

/** No movement says so in plain words: no arrow, no colour. */
export const NoChange: Story = {
  args: { value: 0 },
  play: async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('No change vs the previous 90 days')
    expect(delta).toBeVisible()
    expect(canvasElement.querySelector('svg')).toBeNull()
  },
}

/** A move too small for the digits shown is no change, not "up 0". */
export const TooSmallToShow: Story = {
  args: { value: 0.04, unit: 'points' },
  play: async ({ canvasElement }) => {
    expect(within(canvasElement).getByText(/^No change/)).toBeVisible()
  },
}

/** A tile that shows whole points keeps no decimals. */
export const WholePoints: Story = {
  args: { value: 11.6, fractionDigits: 0, comparisonLabel: 'vs the previous 30 days' },
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector('[data-slot="metric-delta"]')).toHaveTextContent(
      'Up +12% vs the previous 30 days',
    )
  },
}

/**
 * Inside a sentence. Its words stand on the sentence's baseline.
 */
export const InASentence: Story = {
  render: (args) => (
    <p className="text-sm text-muted-foreground">
      4.3 over the last 30 days · <MetricDelta {...args} />
    </p>
  ),
  args: { value: 0.2, unit: 'points', comparisonLabel: 'vs the previous 30 days' },
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector('p')).toHaveTextContent(
      '4.3 over the last 30 days · Up +0.2 vs the previous 30 days',
    )
  },
}

const COUNT = { unit: 'count', comparisonLabel: 'vs the 28 days before' } as const

/** A counted figure's change is always shown: the count and the percent, even when small. */
export const CountFall: Story = {
  args: { ...COUNT, value: -3, percent: -50 },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('Down −3 · −50% vs the 28 days before')
    await expectTokenColor(delta!, '--negative')
  }),
}

/** A compared period of zero has no percent: it names the window, "none in November". */
export const CountNoneInTheComparedWindow: Story = {
  args: { ...COUNT, value: 5, percent: null, noneIn: 'November' },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('Up +5 · none in November')
    await expectTokenColor(delta!, '--positive')
  }),
}

/** A move inside noise keeps its number, in neutral ink, with no arrow. */
export const CountNoise: Story = {
  args: { ...COUNT, value: -3, percent: -50, noise: true },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveAttribute('data-noise', 'true')
    expect(delta?.querySelector('svg')).toBeNull()
    expect(delta).toHaveTextContent('Down −3 · −50% vs the 28 days before')
    await expectTokenColor(delta!, '--muted-foreground')
  }),
}

/** No difference says so, as a rating's does. */
export const CountNoChange: Story = {
  args: { ...COUNT, value: 0, percent: 0 },
  play: async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('No change vs the 28 days before')
    expect(delta).toBeVisible()
  },
}

/** The longest line at the narrowest phone: it wraps instead of overflowing. */
export const CountAtPhoneWidth: Story = {
  args: {
    ...COUNT,
    value: 12345,
    percent: 142.4,
    comparisonLabel: 'vs the same weekdays last year',
  },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(async ({ canvasElement }) => {
    expect(canvasElement.querySelector('[data-slot="metric-delta"]')).toHaveTextContent(
      'Up +12,345 · +142% vs the same weekdays last year',
    )
  }),
}

const DATES = 'vs Nov 6 – Dec 3'

/** In a box too narrow for the line, the compared dates move down together. */
export const DatesStayTogether: Story = {
  args: { ...COUNT, value: 4, percent: 21, comparisonLabel: DATES },
  render: (args) => (
    <div className="w-40 text-sm">
      <MetricDelta {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const dates = within(canvasElement).getByText(DATES)
    const whole = canvasElement.querySelector('[data-slot="metric-delta"]')!
    const line = Number.parseFloat(getComputedStyle(dates).lineHeight)
    const box = dates.getBoundingClientRect()
    expect(box.height).toBeLessThan(line * 1.5)
    // On a line of their own, under the figure's.
    expect(box.top).toBeGreaterThan(whole.getBoundingClientRect().top + line / 2)
  },
}

const THAN = { comparisonLabel: 'than in November' } as const

/** A rating's change keeps its star and its sign. */
export const StarsRise: Story = {
  args: { ...THAN, unit: 'stars', value: 0.2 },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('Up +0.2★ than in November')
    await expectTokenColor(delta!, '--positive')
  }),
}

/** A share's change is in signed points. */
export const SharePoints: Story = {
  args: { ...THAN, unit: 'share', value: -9 },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('Down −9 pts than in November')
    await expectTokenColor(delta!, '--negative')
  }),
}

/** A faster reply time says so in words, green, and draws no arrow. */
export const TimeFaster: Story = {
  args: { ...THAN, unit: 'time', value: -24 },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('24 hours faster than in November')
    expect(delta?.querySelector('svg')).toBeNull()
    await expectTokenColor(delta!, '--positive')
  }),
}

/** An ordinary time move keeps its words in grey. */
export const TimeOrdinary: Story = {
  args: { ...THAN, unit: 'time', value: -2, noise: true },
  play: playInThemes(async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')
    expect(delta).toHaveTextContent('2 hours faster than in November')
    await expectTokenColor(delta!, '--muted-foreground')
  }),
}
