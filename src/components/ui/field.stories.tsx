// The label of a field the person may leave empty, where it has little room.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { FieldLabel } from './field'
import { Input } from './input'

const meta: Meta<typeof FieldLabel> = {
  title: 'Patterns/Field label',
  component: FieldLabel,
  tags: ['autodocs'],
}

export default meta
type Story = StoryObj<typeof FieldLabel>

/** The label wraps; the marker beside it stays one word on one line. */
export const OptionalInATightLabel: Story = {
  args: { htmlFor: 'signer', optional: true, children: 'Who signs 1–3-star replies' },
  // The app's body lets any word break; without that a squeezed marker would not wrap here.
  render: (args) => (
    <div className="grid w-40 gap-2" style={{ overflowWrap: 'anywhere' }}>
      <FieldLabel {...args} />
      <Input id="signer" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const marker = canvasElement.querySelector('[data-slot="field-optional"]')!
    await expect(marker.getBoundingClientRect().height).toBeLessThanOrEqual(24)
  },
}
