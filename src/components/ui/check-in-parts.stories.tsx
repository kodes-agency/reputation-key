import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { BandDisclosure } from './check-in-parts'

const meta = {
  title: 'UI/CheckInParts',
  component: BandDisclosure,
  parameters: { layout: 'padded' },
} satisfies Meta<typeof BandDisclosure>

export default meta
type Story = StoryObj<typeof meta>

/** Where the toggle wraps under its line, its words start where the line starts. */
export const WrapsUnderItsLine: Story = {
  args: {
    label: 'By weekday',
    lead: <p className="w-full text-sm">Tuesdays and Thursdays are busiest</p>,
    children: <p>Each day of the week</p>,
  },
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvas }) => {
    const words = document.createRange()
    words.selectNodeContents(
      canvas.getByRole('button', { name: 'By weekday' }).firstChild!,
    )
    expect(words.getBoundingClientRect().left).toBeCloseTo(
      canvas.getByText('Tuesdays and Thursdays are busiest').getBoundingClientRect().left,
      0,
    )
  },
}
