// The shared period control under a first-party profile (Ratings, Portal
// Results): a 24-month look-back, and "Same weekdays last year" disabled with
// its own reason while the source's data is younger than a year. The Google
// stories cover the Google profile. The stories at 320 and 390 px open both
// sheets; the pending story proves the control keeps naming the shown period.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { playInThemes } from '../../../.storybook/play-in-themes'
import { firstPartyPeriodProfile } from '#/shared/domain/period/period-profile'
import { PeriodControl } from './period-control'
import {
  SelectedControl,
  expectRangeLoading,
  openPhoneSheets,
} from '../../../.storybook/period-control-story-kit'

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

/** Comparing is off by default: the switch is off and no dates show. */
export const CompareOff: Story = {
  args: { compare: 'off' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    expect(canvas.queryByRole('combobox', { name: 'Compare with' })).toBeNull()
    expect(canvas.queryByText('Previous period')).toBeNull()
    expect(canvas.queryByText('Nov 2 – 29')).toBeNull()
  }),
}

/** From `md` the switch stands on the middle line of the period beside it. */
export const SwitchInLineWithThePeriod: Story = {
  args: { compare: 'off' },
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const middle = (element: HTMLElement) => {
      const box = element.getBoundingClientRect()
      return box.top + box.height / 2
    }
    const period = canvas.getByRole('button', { name: /Change$/ })
    const toggle = canvas.getByRole('switch', { name: 'Compare' })
    expect(Math.abs(middle(period) - middle(toggle))).toBeLessThanOrEqual(1)
  },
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

/** Opens Compare with, picks "Pick a month…" and returns the month grid it opens. */
async function openCompareMonthGrid(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('combobox', { name: 'Compare with' }))
  await userEvent.click(await body.findByRole('option', { name: 'Pick a month…' }))
  return within(await body.findByRole('group', { name: 'Pick a month' }))
}

/** A month period: "Pick a month…" is the last row of Compare with and opens the month grid. */
export const PickAMonthToCompare: Story = {
  args: { period: '2026-10', compare: 'month_before', dataStartLocalDate: null },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const grid = await openCompareMonthGrid(canvasElement)
    // The month being looked at, and the one still running, are drawn disabled with their reason.
    expect(
      grid.getByRole('button', {
        name: 'October 2026, not available: This is the month you are looking at',
      }),
    ).toHaveAttribute('aria-disabled', 'true')
    expect(
      grid.getByRole('button', {
        name: /November 2026.*not available: Still in progress/,
      }),
    ).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(grid.getByRole('button', { name: 'August 2026' }))
    await waitFor(() =>
      expect(body.getByTestId('selection')).toHaveTextContent('2026-10 2026-08'),
    )
    expect(canvas.getAllByText('August 2026').length).toBeGreaterThan(0)
    expect(canvas.getAllByText('Aug 1 – 31').length).toBeGreaterThan(0)
  },
}

/** A month counted from 14 July: months wholly before it are disabled with "Not counted before". */
export const PickAMonthBeforeCountingBegan: Story = {
  args: {
    period: '2026-10',
    compare: 'month_before',
    dataStartLocalDate: '2026-07-14',
    firstDataLocalDate: '2026-07-14',
  },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: async ({ canvasElement }) => {
    const grid = await openCompareMonthGrid(canvasElement)
    expect(
      grid.getByRole('button', {
        name: 'June 2026, not available: Not counted before Jul 14',
      }),
    ).toHaveAttribute('aria-disabled', 'true')
    // July began part-way: it can be picked, and the page reads the days both months have.
    expect(grid.getByRole('button', { name: 'July 2026' })).not.toHaveAttribute(
      'aria-disabled',
    )
  },
}

async function pickAMonthAtPhoneWidth(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(
    body.getByRole('button', {
      name: 'Compare with: The month before. Change',
      hidden: true,
    }),
  )
  const sheet = within(await body.findByRole('dialog'))
  await userEvent.click(sheet.getByRole('button', { name: 'Pick a month…' }))
  expect(
    sheet.getByRole('button', {
      name: 'October 2026, not available: This is the month you are looking at',
    }),
  ).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(sheet.getByRole('button', { name: 'August 2026' }))
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await waitFor(() =>
    expect(body.getByTestId('selection')).toHaveTextContent('2026-10 2026-08'),
  )
}

/** The narrowest phone: "Pick a month…" is the last row of the Compare with sheet. */
export const PickAMonthToCompare320: Story = {
  args: { period: '2026-10', compare: 'month_before' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => pickAMonthAtPhoneWidth(canvasElement),
}

/** A common phone width. */
export const PickAMonthToCompare390: Story = {
  args: { period: '2026-10', compare: 'month_before' },
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => pickAMonthAtPhoneWidth(canvasElement),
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

/** The narrowest phone, comparing off: the period button and the switch, then the picker. */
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

/** Opens the sheet on the focused control, leaves it both ways, and stays on that control. */
async function expectFocusBackAfterSheet(canvasElement: HTMLElement, name: RegExp) {
  const body = within(canvasElement.ownerDocument.body)
  const opener = () => body.getByRole('button', { name })
  expect(opener()).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await body.findByRole('dialog')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(opener()).toHaveFocus())
  await userEvent.keyboard('{Enter}')
  await body.findByRole('dialog')
  // The arrow is held until the choice lands: the radio group checks on focus only while it is down.
  await userEvent.keyboard('{ArrowDown>}')
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await userEvent.keyboard('{/ArrowDown}')
  await waitFor(() => expect(opener()).toHaveFocus())
}

/** By keyboard: after a choice or Escape, focus is back on the time range button. */
export const RangeKeyboardFocus: Story = {
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    await expectFocusBackAfterSheet(canvasElement, /^Time range:/)
  },
}

/** By keyboard on a phone: the Compare with sheet hands focus back to its picker. */
export const CompareKeyboardFocus: Story = {
  render: (args) => <SelectedControl Control={PeriodControl} props={args} />,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    await expectFocusBackAfterSheet(canvasElement, /^Compare with:/)
  },
}
