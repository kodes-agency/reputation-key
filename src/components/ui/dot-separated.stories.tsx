// Short facts on one line with dots between them; no line starts with a dot.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import {
  expectNoLineStartsWithADot,
  expectWrappedLinesWithoutADot,
} from '../../../.storybook/expect-dot-lanes'
import { DotSeparated } from './dot-separated'

const meta: Meta<typeof DotSeparated> = {
  title: 'Patterns/Dot separated',
  component: DotSeparated,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj<typeof DotSeparated>

const outerBox = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>('[data-slot="dot-separated"]')!

export const Wide: Story = {
  args: { items: ['A', 'B', 'C'] },
  play: async ({ canvasElement }) => {
    const outer = outerBox(canvasElement)
    expect(outer.textContent).toBe('A · B · C')
    const dots = outer.querySelectorAll('[aria-hidden="true"]')
    expect(dots).toHaveLength(2)
    expect(expectNoLineStartsWithADot(canvasElement)).toEqual({ started: 0, shared: 2 })
  },
}

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: {
    items: [
      'Hotel Aurora on the Old Harbor Road',
      '2 open',
      '1 late',
      'Three properties still need a reply voice',
      'Google numbers read this morning at nine',
    ],
  },
  play: async ({ canvasElement }) => {
    expectWrappedLinesWithoutADot(canvasElement)
  },
}

export const WithLink: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: {
    items: [
      'Hotel Aurora on the Old Harbor Road',
      <a key="link" href="#reviews" className="focus-ring underline">
        Open every review still waiting for a reply
      </a>,
    ],
  },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole('link')
    expect(expectNoLineStartsWithADot(canvasElement).started).toBe(1)
    await userEvent.tab()
    expect(link).toHaveFocus()
    const ring = getComputedStyle(link)
    expect(ring.outlineStyle).toBe('solid')
    const reach = parseFloat(ring.outlineWidth) + parseFloat(ring.outlineOffset)
    const outer = outerBox(canvasElement)
    // The clip starts 4 px left of the box; the ring must stay inside it.
    expect(getComputedStyle(outer).clipPath).toContain('-4px')
    expect(link.getBoundingClientRect().left - reach).toBeGreaterThanOrEqual(
      outer.getBoundingClientRect().left - 4,
    )
  },
}

export const EmptyItems: Story = {
  args: { items: [null, false, 'Only fact'] },
  play: async ({ canvasElement }) => {
    const outer = outerBox(canvasElement)
    expect(outer.textContent).toBe('Only fact')
    expect(outer.querySelector('[aria-hidden="true"]')).toBeNull()
  },
}

export const NothingToSay: Story = {
  args: { items: [null, false] },
  play: async ({ canvasElement }) => {
    expect(outerBox(canvasElement)).toBeNull()
  },
}
