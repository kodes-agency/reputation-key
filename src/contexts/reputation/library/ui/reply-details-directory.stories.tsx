import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import {
  ReplyDetailsDirectory,
  type ReplyDetailsDirectoryProps,
} from './reply-details-directory'
import {
  DESK_ID,
  NO_CHANGES,
  detailsState,
  managerReplaced,
} from './reply-details-fixtures'

/** Holds the change set the way the parent editor does. */
function Harness({ state, changes, disabled }: ReplyDetailsDirectoryProps) {
  const [current, setCurrent] = useState<ScenarioChanges>(changes)
  return (
    <ReplyDetailsDirectory
      state={state}
      changes={current}
      onChange={setCurrent}
      disabled={disabled}
    />
  )
}

const meta = {
  title: 'Property/Settings/Reply details directory',
  component: ReplyDetailsDirectory,
  parameters: { layout: 'padded' },
  args: { state: detailsState, changes: NO_CHANGES, onChange: () => undefined },
  render: (args) => <Harness {...args} />,
} satisfies Meta<typeof ReplyDetailsDirectory>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const StagedReplacement: Story = { args: { changes: managerReplaced } }

/** A removal staged elsewhere stays open until its remaining uses are resolved. */
export const UnfinishedRemoval: Story = {
  args: {
    changes: {
      rows: [],
      details: [{ action: 'retire', id: DESK_ID, expectedRevision: 1 }],
    },
  },
}

export const Empty: Story = {
  args: { state: { ...detailsState, rows: [], details: [] } },
}

export const Busy: Story = { args: { disabled: true } }

/** A new detail is added only after its values are confirmed. */
export const AddAfterConfirming: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Add detail' }))
    await userEvent.click(canvas.getByRole('radio', { name: 'Contact' }))
    await userEvent.type(canvas.getByLabelText('Name in this list'), 'Desk phone')
    await userEvent.type(canvas.getByLabelText('Email or phone'), '+1 555 010 0199')
    await userEvent.click(canvas.getByRole('button', { name: 'Add to changes' }))
    await expect(
      canvas.getByText('Confirm these details before adding them to your changes.'),
    ).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('checkbox'))
    await userEvent.click(canvas.getByRole('button', { name: 'Add to changes' }))
    await expect(canvas.getByText('Desk phone', { selector: 'p' })).toBeInTheDocument()
    await expect(canvas.getByText('New')).toBeInTheDocument()
  },
}

/** An edit names each faulty field and keeps the other values. */
export const InvalidFields: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Edit Front desk email' }))
    const contact = canvas.getByLabelText('Email or phone')
    await userEvent.clear(contact)
    await userEvent.type(contact, 'ask at reception')
    await userEvent.click(canvas.getByRole('checkbox'))
    await userEvent.click(canvas.getByRole('button', { name: 'Add to changes' }))
    await expect(
      canvas.getByText('Enter one email address or a phone number with 7 to 15 digits.'),
    ).toBeInTheDocument()
    await expect(canvas.getByLabelText('Name in this list')).toHaveValue(
      'Front desk email',
    )
  },
}

/** Removing a detail in use needs an explicit choice for the settings that chose it. */
export const RemoveWithChoice: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Remove Front office manager' }),
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Remove signature' }))
    await expect(
      canvas.getByText(
        'Choose another signature or leave it out in the 3 places that use this one.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('combobox'))
    await userEvent.click(
      await within(document.body).findByRole('option', {
        name: 'Leave the signature out',
      }),
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Remove signature' }))
    await expect(canvas.getByText('Being removed')).toBeInTheDocument()
    await userEvent.click(
      canvas.getByRole('button', { name: 'Keep Front office manager' }),
    )
    await expect(canvas.queryByText('Being removed')).toBeNull()
  },
}
