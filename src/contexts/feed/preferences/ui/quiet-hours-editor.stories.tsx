// The quiet-hours editor alone: where the fields stay, and where the focus goes,
// while a window that is not saved yet is typed.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { useQuery } from '@tanstack/react-query'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { userSettings } from './notification-settings.stories.fixtures'
import {
  NotificationQuietHoursCard,
  type QuietHoursUpdate,
} from './notification-quiet-hours-card'
import { QuietHoursEditor } from './quiet-hours-editor'

const meta = {
  title: 'Settings/Quiet hours editor',
  component: QuietHoursEditor,
  parameters: { layout: 'padded' },
  args: {
    start: null,
    end: null,
    categoryLabel: 'Your quiet hours',
    onSave: fn(async () => undefined),
  },
} satisfies Meta<typeof QuietHoursEditor>

export default meta
type Story = StoryObj<typeof meta>

const times = (canvas: ReturnType<typeof within>) => ({
  from: canvas.getByLabelText('Your quiet hours: Quiet from'),
  until: canvas.getByLabelText('Your quiet hours: quiet hours until'),
  save: canvas.getByRole('button', { name: 'Save quiet hours for Your quiet hours' }),
})

/** Both suggested times can be cleared to type others: the fields and the focus stay. */
export const ClearingBothTimesKeepsTheFields: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Set quiet hours for Your quiet hours' }),
    )
    const { from, until, save } = times(canvas)
    await userEvent.clear(from)
    await userEvent.clear(until)
    expect(until).toBeVisible()
    expect(until).toHaveFocus()
    expect(from).toHaveValue('')
    expect(save).toBeDisabled()

    await userEvent.type(from, '23:30')
    await userEvent.type(until, '06:15')
    await userEvent.click(save)
    await waitFor(() => expect(args.onSave).toHaveBeenCalledWith('23:30', '06:15'))
  },
}

/** With both cleared there is nothing to save, and Reset still leads back. */
export const ResetLeavesTheEmptyFields: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const set = () =>
      canvas.getByRole('button', { name: 'Set quiet hours for Your quiet hours' })
    await userEvent.click(set())
    const { from, until } = times(canvas)
    await userEvent.clear(from)
    await userEvent.clear(until)
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))
    expect(canvas.getByText('No quiet hours set.')).toBeVisible()
    expect(set()).toHaveFocus()
  },
}

const setButton = (canvas: ReturnType<typeof within>) =>
  canvas.getByRole('button', { name: 'Set quiet hours for Your quiet hours' })

/** Sets a new window and saves it from the keyboard, so the focus is on Save. */
async function pressSave(canvasElement: HTMLElement, until?: string) {
  const canvas = within(canvasElement)
  await waitFor(() => expect(setButton(canvas)).toBeVisible())
  await userEvent.click(setButton(canvas))
  if (until !== undefined) {
    await userEvent.clear(times(canvas).until)
    await userEvent.type(times(canvas).until, until)
  }
  times(canvas).save.focus()
  await userEvent.keyboard('{Enter}')
  return canvas
}

const SETTINGS_KEY = ['quiet-hours-story']
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 50))

/**
 * The card over a server that remembers, wired as the page wires it: the save is pending
 * until the stored window has been read again. `07:07` is the time this server refuses.
 */
function CardOverAServer() {
  const [server] = useState(() => {
    let stored = userSettings
    return {
      read: async () => stored,
      write: async ({ data }: QuietHoursUpdate) => {
        await aMoment()
        if (data.quietHoursEnd === '07:07') throw new Error('refused')
        stored = {
          ...stored,
          quietHoursStart: data.quietHoursStart ?? null,
          quietHoursEnd: data.quietHoursEnd ?? null,
        }
        return stored
      },
    }
  })
  const { data: settings } = useQuery({ queryKey: SETTINGS_KEY, queryFn: server.read })
  const updateQuietHours = useActionMutation(server.write, {
    invalidateKeys: [SETTINGS_KEY],
  })
  return settings ? (
    <NotificationQuietHoursCard
      settings={settings}
      override={null}
      confirmFollow={fn()}
      clockLabel="Sofia (UTC+2)"
      updateQuietHours={updateQuietHours}
    />
  ) : null
}

/**
 * Save is disabled while it runs and again once there is nothing left to save, which drops
 * the focus to the page. It goes on to the first time, or to the button that replaced it.
 */
export const SavingKeepsTheFocusInTheCard: Story = {
  render: () => <CardOverAServer />,
  play: async ({ canvasElement }) => {
    const canvas = await pressSave(canvasElement)
    await waitFor(() => expect(times(canvas).save).toHaveAttribute('aria-busy', 'true'))
    await waitFor(() => expect(times(canvas).save).not.toHaveAttribute('aria-busy'))
    await waitFor(() => expect(times(canvas).save).toBeDisabled())
    await waitFor(() => expect(times(canvas).from).toHaveFocus())

    await userEvent.clear(times(canvas).from)
    await userEvent.clear(times(canvas).until)
    times(canvas).save.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await canvas.findByText('No quiet hours set.')).toBeVisible()
    await waitFor(() => expect(setButton(canvas)).toHaveFocus())
  },
}

/** After a refusal there is still something to save, so the focus goes back to Save. */
export const ARefusedSaveKeepsTheFocusOnSave: Story = {
  render: () => <CardOverAServer />,
  play: async ({ canvasElement }) => {
    const canvas = await pressSave(canvasElement, '07:07')
    await expect(await canvas.findByText(/Something went wrong/)).toBeVisible()
    await waitFor(() => expect(times(canvas).save).toHaveFocus())
    await expect(times(canvas).until).toHaveValue('07:07')
  },
}

/** A refusal belongs to the times it refused: Reset throws both away. */
export const ResetAlsoForgetsTheRefusal: Story = {
  args: {
    onSave: fn(async (): Promise<undefined> => Promise.reject(new Error('refused'))),
  },
  play: async ({ canvasElement }) => {
    const canvas = await pressSave(canvasElement)
    await expect(await canvas.findByRole('alert')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))
    await userEvent.click(setButton(canvas))
    await expect(times(canvas).from).toHaveValue('22:00')
    expect(canvas.queryByRole('alert')).toBeNull()
  },
}

/** A person who has already moved on while it saves is left where they are. */
export const SavingDoesNotTakeTheFocusBack: Story = {
  render: () => <CardOverAServer />,
  play: async ({ canvasElement }) => {
    const canvas = await pressSave(canvasElement)
    const profile = canvas.getByRole('link', { name: 'Profile' })
    profile.focus()
    await waitFor(() => expect(times(canvas).save).not.toHaveAttribute('aria-busy'))
    await waitFor(() => expect(times(canvas).from).toBeEnabled())
    await aMoment()
    await expect(profile).toHaveFocus()
  },
}
