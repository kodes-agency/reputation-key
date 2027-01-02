// The Google page's period control: the period button, a month, the comparison
// with its exact dates, and the sheets they open. The stories at 320 and
// 390 px open both sheets; the pending stories prove the control keeps naming the
// shown period while the one it triggered spins.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import {
  SelectedControl,
  expectRangeLoading,
  openPhoneSheets,
} from '../../../../../.storybook/period-control-story-kit'
import { GooglePerformancePeriodControl } from './google-performance-period-control'

const THROUGH = '2026-11-29'

const meta: Meta<typeof GooglePerformancePeriodControl> = {
  title: 'Integration/Google performance/Period control',
  component: GooglePerformancePeriodControl,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    period: '28d',
    compare: 'previous',
    confirmedThroughLocalDate: THROUGH,
    pending: null,
  },
}

export default meta
type Story = StoryObj<typeof GooglePerformancePeriodControl>

export const Default: Story = {
  render: (args) => (
    <SelectedControl Control={GooglePerformancePeriodControl} props={args} />
  ),
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('region', { name: 'Period', hidden: true }),
    ).toBeInTheDocument()
    expect(
      canvas.getByRole('button', { name: 'Time range: 28 days. Change' }),
    ).toBeVisible()
    expect(canvas.getAllByText('Oct 5 – Nov 1').length).toBeGreaterThan(0)
  }),
}

/** A month, with the month before as the comparison. */
export const Month: Story = {
  args: { period: '2026-10', compare: 'month_before' },
  render: (args) => (
    <SelectedControl Control={GooglePerformancePeriodControl} props={args} />
  ),
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getAllByText('October 2026').length).toBeGreaterThan(0)
    expect(canvas.getAllByText('Sep 1 – 30').length).toBeGreaterThan(0)
  }),
}

/** A month in progress is "so far" and compares the same days of the month before. */
export const MonthSoFar: Story = {
  args: {
    period: '2026-11',
    compare: 'month_before',
    confirmedThroughLocalDate: '2026-11-27',
  },
  render: (args) => (
    <SelectedControl Control={GooglePerformancePeriodControl} props={args} />
  ),
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getAllByText('November so far').length).toBeGreaterThan(0)
    expect(canvas.getAllByText('Oct 1 – 27').length).toBeGreaterThan(0)
  }),
}

/** A comparison older than the look-back is disabled with its reason. */
export const ComparisonBeforeTheLookBack: Story = {
  args: { period: '2025-06', compare: 'month_before' },
  render: (args) => (
    <SelectedControl Control={GooglePerformancePeriodControl} props={args} />
  ),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      body.getAllByRole('button', { name: 'Compare with: The month before. Change' })[0]!,
    )
    const dialog = await body.findByRole('dialog')
    expect(within(dialog).getByText('More than 18 months back')).toBeVisible()
    expect(
      within(dialog).getByRole('radio', { name: /Same month last year/ }),
    ).toBeDisabled()
  },
}

/** A range was tapped: the control still names 28 days and the range button spins. */
export const LoadingARange: Story = {
  args: { pending: { period: '2026-10', compare: 'month_before' } },
  play: playInThemes(async ({ canvasElement }) => expectRangeLoading(canvasElement)),
}

/** Only the comparison was tapped: the compare picker spins, the range button does not. */
export const LoadingAComparison: Story = {
  args: { pending: { period: '28d', compare: 'last_year' } },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('button', {
        name: 'Compare with: Previous period. Change',
        hidden: true,
      }),
    ).toHaveTextContent('Loading…')
    expect(
      canvas
        .getByRole('button', { name: 'Time range: 28 days. Change', hidden: true })
        .querySelector('.animate-spin'),
    ).toBeNull()
  }),
}

async function openAndExpectYearBack(canvasElement: HTMLElement) {
  const compare = await openPhoneSheets(canvasElement)
  expect(compare.getByText(/, 2025 – .*, 2025$/)).toBeVisible()
}

/** The narrowest phone: a button and a picker, a sheet for each. */
export const Phone320: Story = {
  render: (args) => (
    <SelectedControl Control={GooglePerformancePeriodControl} props={args} />
  ),
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => openAndExpectYearBack(canvasElement),
}

/** A common phone width. */
export const Phone390: Story = {
  render: (args) => (
    <SelectedControl Control={GooglePerformancePeriodControl} props={args} />
  ),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => openAndExpectYearBack(canvasElement),
}
