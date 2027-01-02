// The range control (UI consistency scan: NAV-08, ACT-11, ACT-18, COLL-14): one
// Select with a calendar icon at every width. The page brings its own preset
// list; the dashboard's four and the Portal Results' five are the two in use.
// Dark is the default theme; the light variant draws the same rows on the light
// surface (axe runs on both).
import { playInThemes } from '../../../.storybook/play-in-themes'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { RangeControl, type RangeOption } from './range-control'

const meta: Meta = {
  title: 'Patterns/Range control',
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj

const DASHBOARD: ReadonlyArray<RangeOption<string>> = [
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: '180d', label: '6 months' },
  { value: 'all', label: 'All time' },
]

const PORTAL_RESULTS: ReadonlyArray<RangeOption<string>> = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '60d', label: '60 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
]

const onChange = fn()

function Controlled({
  initial,
  options,
  label,
}: Readonly<{
  initial: string
  options: ReadonlyArray<RangeOption<string>>
  label?: string
}>) {
  const [value, setValue] = useState(initial)
  return (
    <RangeControl
      value={value}
      options={options}
      label={label}
      onValueChange={(next) => {
        onChange(next)
        setValue(next)
      }}
    />
  )
}

/** Opens the Select by its name and returns its list. */
async function openRange(canvasElement: HTMLElement, name: string) {
  await userEvent.click(within(canvasElement).getByRole('combobox', { name }))
  return within(await within(canvasElement.ownerDocument.body).findByRole('listbox'))
}

const optionWords = (list: Awaited<ReturnType<typeof openRange>>) =>
  list.getAllByRole('option').map((option) => option.textContent)

/** Chooses an option by its label: its value is reported and the button names it. */
async function chooseRange(canvasElement: HTMLElement, label: string, value: string) {
  onChange.mockClear()
  const list = await openRange(canvasElement, 'Time range')
  await userEvent.click(list.getByRole('option', { name: label }))
  await waitFor(() => {
    expect(onChange).toHaveBeenCalledWith(value)
    expect(
      within(canvasElement).getByRole('combobox', { name: 'Time range' }),
    ).toHaveTextContent(label)
  })
}

/** The page's four presets behind one button that names the current range. */
export const DashboardRanges: Story = {
  render: () => <Controlled initial="90d" options={DASHBOARD} />,
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('radiogroup')).toBeNull()
    expect(canvas.getByRole('combobox', { name: 'Time range' })).toHaveTextContent(
      '90 days',
    )
    const list = await openRange(canvasElement, 'Time range')
    expect(optionWords(list)).toEqual(DASHBOARD.map((option) => option.label))
    await userEvent.keyboard('{Escape}')
  }),
}

/** Choosing an option reports its value, and the button names it. */
export const Choosing: Story = {
  render: () => <Controlled initial="90d" options={DASHBOARD} />,
  play: async ({ canvasElement }) => {
    await chooseRange(canvasElement, '6 months', '180d')
  },
}

export const Dropdown: Story = {
  render: () => <Controlled initial="90d" options={DASHBOARD} label="Period" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    onChange.mockClear()
    const select = canvas.getByRole('combobox', { name: 'Period' })
    expect(select).toHaveTextContent('90 days')
    const list = await openRange(canvasElement, 'Period')
    expect(optionWords(list)).toEqual(DASHBOARD.map((option) => option.label))
    await userEvent.click(list.getByRole('option', { name: 'All time' }))
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('all')
      expect(select).toHaveTextContent('All time')
    })
  },
}

/** Portal Results keeps its own presets (7 to 90 days, All time) in the same shell. */
export const PortalResultsPresets: Story = {
  render: () => <Controlled initial="30d" options={PORTAL_RESULTS} />,
  play: playInThemes(async ({ canvasElement }) => {
    expect(
      within(canvasElement).getByRole('combobox', { name: 'Time range' }),
    ).toHaveTextContent('30 days')
    const list = await openRange(canvasElement, 'Time range')
    expect(optionWords(list)).toEqual(PORTAL_RESULTS.map((option) => option.label))
    await userEvent.keyboard('{Escape}')
  }),
}

/**
 * On the narrowest phone the same Select commits a choice and prints it. The
 * height is not asserted here.
 */
export const Phone320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  render: () => <Controlled initial="90d" options={DASHBOARD} />,
  play: async ({ canvasElement }) => {
    await chooseRange(canvasElement, '30 days', '30d')
  },
}
