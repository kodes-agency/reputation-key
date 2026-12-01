// The shared period control under a first-party profile (Ratings, Portal
// Results): a 24-month look-back, and "Same weekdays last year" disabled with
// its own reason while the source's data is younger than a year. The Google
// stories cover the Google profile. The stories at 320 and 390 px open both
// sheets; the pending story proves the control keeps naming the shown period.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { playInThemes } from '../../../.storybook/play-in-themes'
import { firstPartyPeriodProfile } from '#/shared/domain/period/period-profile'
import { PeriodControl } from './period-control'
import {
  SelectedControl,
  expectRangeLoading,
  openPhoneSheets,
} from './period-control-story-kit'

const THROUGH = '2026-11-29'
const RECENT_DATA_START = '2026-08-29'

const meta: Meta<typeof PeriodControl> = {
  title: 'UI/Period control',
  component: PeriodControl,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    period: '28d',
    compare: 'previous',
    throughLocalDate: THROUGH,
    dataStartLocalDate: null,
    profile: firstPartyPeriodProfile(24),
    pending: null,
  },
}

export default meta
type Story = StoryObj<typeof PeriodControl>

export const Default: Story = {
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getAllByText('Previous period').length).toBeGreaterThan(0)
    expect(canvas.getAllByText('Oct 5 – Nov 1').length).toBeGreaterThan(0)
  }),
}

/** Comparing is off by default: the switch is off and only the period's dates show. */
export const CompareOff: Story = {
  args: { compare: 'off' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    expect(canvas.queryByRole('combobox', { name: 'Compare with' })).toBeNull()
    expect(canvas.queryByText('Previous period')).toBeNull()
    expect(canvas.getAllByText('Nov 2 – Nov 29').length).toBeGreaterThan(0)
  }),
}

/** The switch turns comparing on and opens the period's default comparison with its dates. */
export const CompareTurnedOn: Story = {
  args: { compare: 'off' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('switch', { name: 'Compare' }))
    expect(canvas.getByRole('switch', { name: 'Compare' })).toBeChecked()
    expect(canvas.getAllByText('Previous period').length).toBeGreaterThan(0)
    expect(canvas.getAllByText('Oct 5 – Nov 1').length).toBeGreaterThan(0)
  },
}

/** A source counting for 3 months: last year is disabled with its reason. */
export const RecentData: Story = {
  args: { dataStartLocalDate: RECENT_DATA_START, compare: 'previous' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      body.getAllByRole('button', { name: 'Compare with: Previous period. Change' })[0]!,
    )
    const dialog = await body.findByRole('dialog')
    expect(within(dialog).getByText('A year of history does not exist yet')).toBeVisible()
    expect(
      within(dialog).getByRole('radio', { name: /Same weekdays last year/ }),
    ).toBeDisabled()
  },
}

/** The shown period keeps its name while the one just tapped loads. */
export const Loading: Story = {
  args: { pending: { period: '91d', compare: 'previous' } },
  play: playInThemes(async ({ canvasElement }) => expectRangeLoading(canvasElement)),
}

async function openAndExpectNoLastYear(canvasElement: HTMLElement) {
  const compare = await openPhoneSheets(canvasElement)
  expect(compare.getByRole('radio', { name: /Same weekdays last year/ })).toBeDisabled()
  expect(compare.getAllByText('A year of history does not exist yet')).not.toHaveLength(0)
}

/** The narrowest phone, recent data: a sheet for each picker. */
export const Phone320: Story = {
  args: { dataStartLocalDate: RECENT_DATA_START },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => openAndExpectNoLastYear(canvasElement),
}

/** A common phone width, recent data. */
export const Phone390: Story = {
  args: { dataStartLocalDate: RECENT_DATA_START },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => openAndExpectNoLastYear(canvasElement),
}

async function turnOnAtPhoneWidth(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(canvas.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
  expect(
    canvas.queryByRole('button', { name: /^Compare with:/, hidden: true }),
  ).toBeNull()
  await userEvent.click(canvas.getByRole('switch', { name: 'Compare' }))
  expect(
    canvas.getByRole('button', { name: 'Compare with: Previous period. Change' }),
  ).toBeVisible()
}

/** The narrowest phone, comparing off: the period picker and the switch, then the picker. */
export const Phone320CompareOff: Story = {
  args: { compare: 'off' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => turnOnAtPhoneWidth(canvasElement),
}

/** A common phone width, comparing off. */
export const Phone390CompareOff: Story = {
  args: { compare: 'off' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => turnOnAtPhoneWidth(canvasElement),
}
