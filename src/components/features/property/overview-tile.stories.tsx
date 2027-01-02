// The caption under an Overview tile's figure: "in the last 28 days · Up 18% vs
// the 28 days before". The dot between the two has to behave: on one line it
// stands between them, and when the change drops to its own line it must not be
// left dangling at the end of the line above. The two stories show both widths
// and check what a reader and a screen reader get. The last one is a whole tile
// on a phone, where nothing can hover over it.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../.storybook/AuthedRouterDecorator'
import { expectNoLineStartsWithADot } from '../../../../.storybook/expect-dot-lanes'
import { MetricDelta } from '#/components/ui/metric-delta'
import { OverviewTile, PULSE_COMPARISON_LABEL, TileCaption } from './overview-tile'

const meta: Meta<typeof TileCaption> = {
  title: 'Property/OverviewTileCaption',
  component: TileCaption,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    caption: '4.3 over the last 28 days',
    detail: <MetricDelta value={0.2} comparisonLabel={PULSE_COMPARISON_LABEL} />,
  },
}

export default meta
type Story = StoryObj<typeof TileCaption>

function widthFrame(widthPx: number): NonNullable<Story['decorators']> {
  return [
    (Story) => (
      <div
        style={{ width: widthPx, maxWidth: '100%' }}
        className="text-sm text-muted-foreground"
      >
        <Story />
      </div>
    ),
  ]
}

/** What both widths say: the caption, a dot a screen reader skips, then the change. */
function expectCaption(canvasElement: HTMLElement): void {
  const caption = canvasElement.querySelector('[data-slot="dot-separated"]')
  expect(caption).toHaveTextContent(
    '4.3 over the last 28 days · Up +0.2 vs the 28 days before',
  )
  expect(caption?.querySelector('[aria-hidden="true"]')).toHaveTextContent('·')
}

/** Roomy: the change shares the caption's line and the dot stands between them. */
export const SharesALine: Story = {
  decorators: widthFrame(480),
  play: async ({ canvasElement }) => {
    expectCaption(canvasElement)
    expect(expectNoLineStartsWithADot(canvasElement)).toEqual({ started: 0, shared: 1 })
  },
}

/** Narrow: the change drops to its own line and takes no dot with it. */
export const DropsToItsOwnLine: Story = {
  decorators: widthFrame(190),
  play: async ({ canvasElement }) => {
    expectCaption(canvasElement)
    // The dot goes left of the box, where it is clipped away.
    expect(expectNoLineStartsWithADot(canvasElement)).toEqual({ started: 1, shared: 0 })
  },
}

/** A tile at its narrowest: the count, then the compared window under it on one line. */
export const TwoLinesInATile: Story = {
  args: {
    caption: 'in the last 28 days',
    detail: (
      <MetricDelta
        value={300}
        unit="percent"
        fractionDigits={0}
        comparisonLabel={PULSE_COMPARISON_LABEL}
      />
    ),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 144 }} className="text-xs text-muted-foreground">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const delta = canvasElement.querySelector('[data-slot="metric-delta"]')!
    const label = [...delta.querySelectorAll('span')].at(-1)!
    await expect(label).toHaveTextContent(/^vs the 28 days before$/)
    // The window starts under the arrow, not in the narrower column beside it.
    const box = delta.getBoundingClientRect()
    await expect(label.getBoundingClientRect().left).toBeCloseTo(box.left, 0)
    await expect(label.getBoundingClientRect().height).toBeLessThan(20)
    await expect(box.height).toBeLessThan(40)
  },
}

/** No pointer hovers on a phone, so the arrow that says the tile opens a page always shows. */
export const ArrowOnAPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  decorators: [AuthedRouterDecorator],
  render: () => (
    <OverviewTile
      label="Reviews"
      value="142"
      context="in the last 28 days"
      link={{
        to: '/properties/$propertyId/ratings',
        params: { propertyId: '10000000-0000-4000-8000-000000000001' },
      }}
      linkLabel="Reviews — open Ratings"
    />
  ),
  play: async ({ canvas }) => {
    const tile = await canvas.findByRole('link', { name: 'Reviews — open Ratings' })
    const arrow = tile.querySelector('svg')
    if (arrow === null) throw new Error('The tile draws its arrow')
    await expect(getComputedStyle(arrow).opacity).toBe('1')
  },
}
