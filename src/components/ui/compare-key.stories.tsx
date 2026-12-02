// The key under every comparison chart: the picked period first, the compared one
// second, each with its dates, in the mark's own shape. It wraps at 320 px.
import { playInThemes } from '../../../.storybook/play-in-themes'
import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { CompareKey } from './compare-key'

const meta: Meta<typeof CompareKey> = {
  title: 'Patterns/Compare key',
  component: CompareKey,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { shown: 'Aug 1 – 31 · 31 days', compared: 'Nov 1 – 30 · 30 days' },
}

export default meta
type Story = StoryObj<typeof CompareKey>

/** Lines: a solid violet swatch, then a dashed grey one. */
export const Lines: Story = {
  args: { shape: 'line' },
  play: playInThemes(async ({ canvasElement }) => {
    const chips = canvasElement.querySelectorAll('[data-slot="compare-key"] li')
    expect(chips).toHaveLength(2)
    expect(chips[0]).toHaveTextContent('Aug 1 – 31 · 31 days')
    expect(chips[1]).toHaveTextContent('Nov 1 – 30 · 30 days')
  }),
}

/** Bars and columns: an outlined grey swatch. */
export const Bars: Story = { args: { shape: 'bar' } }

/** Category bands: the shown chip is a run of the groups' own hues. */
export const Categories: Story = {
  args: {
    shape: 'category',
    shown: 'October · a colour for each group',
    compared: 'September',
    categoryInks: [
      'var(--chart-2)',
      'var(--chart-3)',
      'var(--chart-4)',
      'var(--chart-5)',
    ],
  },
}

/** Both windows with their years: the longest key, wrapped at the narrowest phone, never cut. */
export const WrapsAtPhoneWidth: Story = {
  args: {
    shown: 'Nov 2, 2026 – Nov 29, 2026 · 28 days',
    compared: 'Nov 3, 2025 – Nov 30, 2025 · 28 days',
  },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playInThemes(async ({ canvasElement }) => {
    const key = canvasElement.querySelector<HTMLElement>('[data-slot="compare-key"]')!
    expect(key.scrollWidth).toBeLessThanOrEqual(key.clientWidth)
    expect(key).toHaveTextContent('Nov 3, 2025 – Nov 30, 2025 · 28 days')
  }),
}

/** Only the shown period is drawn: one chip. */
export const ShownOnly: Story = { args: { compared: undefined } }
