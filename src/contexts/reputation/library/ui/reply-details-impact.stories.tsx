import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { ReplyDetailsImpact } from './reply-details-impact'
import {
  detailsState,
  managerComparison,
  managerReplaced,
} from './reply-details-fixtures'

const meta = {
  title: 'Property/Settings/Reply details impact',
  component: ReplyDetailsImpact,
  parameters: { layout: 'padded' },
  args: { comparison: managerComparison, changes: managerReplaced, state: detailsState },
} satisfies Meta<typeof ReplyDetailsImpact>

export default meta
type Story = StoryObj<typeof meta>

export const SignatureReplaced: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('4 reply situations change.')).toBeInTheDocument()
    await expect(canvas.getAllByText('Manual example')).toHaveLength(2)
  },
}

export const Unchanged: Story = {
  args: {
    comparison: { ...managerComparison, changed: false, impacts: [], examples: [] },
  },
}

const impact = managerComparison.impacts[0]
const FIELDS = ['register', 'detail', 'opening', 'order', 'variety'] as const

/** Many changes start folded so the first screen stays short. */
export const ManyChanges: Story = {
  args: {
    comparison: {
      ...managerComparison,
      impacts: impact
        ? FIELDS.map((field) => ({
            ...impact,
            fields: [
              {
                field,
                before: 'Neutral',
                after: 'Formal',
                beforeSource: 'builtin',
                afterSource: 'complaint/all/base',
              },
            ],
          }))
        : [],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByText('Varied wording')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Show 2 more changes' }))
    await expect(canvas.getByText('Varied wording')).toBeInTheDocument()
  },
}
