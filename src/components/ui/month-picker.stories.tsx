// The month picker: a grid of the months a page reaches, disabled where its
// history stops, a popover from `md` and a bottom sheet on a phone. Dark is the
// default theme; the light variant draws the same grid on the light surface (axe
// runs on both). The phone stories open the sheet at 320 and 390 px.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { playInThemes } from '../../../.storybook/play-in-themes'
import { Button } from './button'
import { MonthGrid, MonthPicker } from './month-picker'

const meta: Meta = {
  title: 'Patterns/Month picker',
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj

const WINDOW = {
  earliest: '2025-05',
  latest: '2026-11',
  earliestReason: 'More than 18 months back',
} as const

function Picker({ initial }: Readonly<{ initial: string | null }>) {
  const [value, setValue] = useState(initial)
  return (
    <MonthPicker {...WINDOW} value={value} onValueChange={setValue}>
      <Button variant="outline" size="sm">
        {value ?? 'Pick a month'}
      </Button>
    </MonthPicker>
  )
}

/** The grid alone: November is in progress, months before the look-back are disabled. */
export const Grid: Story = {
  render: () => <MonthGrid {...WINDOW} value="2026-10" onValueChange={() => undefined} />,
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('button', { name: 'October 2026' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(canvas.getByRole('button', { name: 'November 2026, so far' })).toBeVisible()
    expect(
      canvas.getByRole('button', {
        name: 'April 2025, not available: More than 18 months back',
      }),
    ).toHaveAttribute('aria-disabled', 'true')
    expect(
      canvas.getByRole('button', {
        name: 'December 2026, not available: Has not started',
      }),
    ).toHaveAttribute('aria-disabled', 'true')
  }),
}

/** Arrow keys move through the months with one tab stop; a disabled month does not choose. */
export const Keyboard: Story = {
  render: () => <Picker initial="2026-10" />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(body.getByRole('button', { name: '2026-10' }))
    const october = await body.findByRole('button', { name: 'October 2026' })
    await waitFor(() => expect(october).toHaveFocus())
    await userEvent.keyboard('{ArrowRight}')
    expect(body.getByRole('button', { name: 'November 2026, so far' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(body.getByRole('button', { name: 'May 2025' })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}{ArrowLeft}{ArrowLeft}{Enter}')
    await waitFor(() =>
      expect(body.getByRole('button', { name: '2026-09' })).toBeVisible(),
    )
  },
}

/** Below `md` the grid is a bottom sheet, at the narrowest phone. */
export const PhoneSheet320: Story = {
  render: () => <Picker initial={null} />,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(body.getByRole('button', { name: 'Pick a month' }))
    expect(await body.findByRole('dialog')).toBeVisible()
    expect(body.getByRole('button', { name: 'November 2026, so far' })).toBeVisible()
    await userEvent.click(body.getByRole('button', { name: 'March 2026' }))
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
    expect(body.getByRole('button', { name: '2026-03' })).toBeVisible()
  },
}

/** The same sheet on a common phone width. */
export const PhoneSheet390: Story = {
  ...PhoneSheet320,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
}
