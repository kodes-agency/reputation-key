import { useMemo, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  AuthedRouterDecorator,
  withRole,
} from '../../../../../.storybook/AuthedRouterDecorator'
import type {
  getPropertyGooglePerformance,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceReportFixture,
  type GooglePerformanceReportFixtureOptions,
} from './google-performance-report-fixtures'
import type { GooglePerformanceSelection } from './google-performance-period-words'
import { GooglePerformanceSection } from './google-performance-section'

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111'
const NEW_YORK = 'America/New_York'

type ReadInput = Readonly<{
  data: { period: GooglePerformancePeriod; compare: GooglePerformanceCompareChoice }
  signal?: AbortSignal
}>
type ReadReport = (
  input: ReadInput,
) => PropertyGooglePerformanceReportV2 | Promise<PropertyGooglePerformanceReportV2>

/** The fixture's own 15 minutes are the real calendar's; a story must outlive its play. */
const alive = (
  report: PropertyGooglePerformanceReportV2,
): PropertyGooglePerformanceReportV2 => ({
  ...report,
  contentExpiresAt: '2030-08-12T12:35:00.000Z',
})

const read = (
  options: (input: ReadInput) => GooglePerformanceReportFixtureOptions = () => ({}),
) =>
  ((input: ReadInput) =>
    Promise.resolve({
      status: 'ready' as const,
      data: alive(
        googlePerformanceReportFixture({
          period: input.data.period,
          compare: input.data.compare,
          ...options(input),
        }),
      ),
    })) as unknown as typeof getPropertyGooglePerformance

const readWith = (build: ReadReport) =>
  (async (input: ReadInput) => ({
    status: 'ready' as const,
    data: alive(await build(input)),
  })) as unknown as typeof getPropertyGooglePerformance

const renewLease = fn(async (input: { data: { leaseRef: string } }) => ({
  ok: true as const,
  lease: {
    leaseRef: input.data.leaseRef,
    expiresAt: '2030-08-12T12:20:30.000Z',
    ttlSeconds: 30,
    renewAfterMs: 10_000 as const,
  },
})) as unknown as typeof renewPropertyGooglePerformanceLease

const renewDenied = (async () => ({
  ok: false,
})) as unknown as typeof renewPropertyGooglePerformanceLease

const refusal = (errorCode: string, retryAfterSeconds: number | null = null) =>
  (async () => ({
    status: 'error',
    errorCode,
    retryable: true,
    retryAfterSeconds,
  })) as unknown as typeof getPropertyGooglePerformance

const unavailable = (action: 'open_integrations' | null) =>
  (async () => ({
    status: 'unavailable',
    reason: 'disconnected',
    action,
  })) as unknown as typeof getPropertyGooglePerformance

const neverResolves = (() =>
  new Promise(() => {})) as unknown as typeof getPropertyGooglePerformance

const getReadyCalls = fn(read())
const getReady = getReadyCalls as unknown as typeof getPropertyGooglePerformance

/** The page's part: the URL's period and comparison, held here, handed to the section. */
function Harness(
  props: Readonly<{
    serverFns: Parameters<typeof GooglePerformanceSection>[0]['serverFns']
    searchWordsFns?: Parameters<typeof GooglePerformanceSection>[0]['searchWordsFns']
    start?: GooglePerformanceSelection
  }>,
) {
  const [selection, setSelection] = useState<GooglePerformanceSelection>(
    props.start ?? { period: '28d', compare: 'previous' },
  )
  const serverFns = useMemo(() => props.serverFns, [props.serverFns])
  return (
    <GooglePerformanceSection
      propertyId={PROPERTY_ID}
      propertyName="Harborline Suites"
      timezone={NEW_YORK}
      period={selection.period}
      compare={selection.compare}
      serverFns={serverFns}
      {...(props.searchWordsFns ? { searchWordsFns: props.searchWordsFns } : {})}
      onSelectionChange={setSelection}
    />
  )
}

const meta = {
  title: 'Property/GooglePerformanceSection',
  component: Harness,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  decorators: [AuthedRouterDecorator],
  args: { serverFns: { getPerformance: getReady, renewLease } },
} satisfies Meta<typeof Harness>

export default meta
type Story = StoryObj<typeof meta>

const withFns = (
  getPerformance: typeof getPropertyGooglePerformance,
  lease: typeof renewPropertyGooglePerformanceLease = renewLease,
): Story['args'] => ({ serverFns: { getPerformance, renewLease: lease } })

const PHONE_320 = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const PHONE_390 = { viewport: { defaultViewport: 'mobileStaff' } } as const

export const LiveReport: Story = {
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    await expect(canvas.getByText('What did they do?')).toBeVisible()
    await expect(canvas.getByText('How do they find you?')).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: /Google source details/ }),
    ).toBeVisible()

    const documentBody = within(canvasElement.ownerDocument.body)
    const refresh = canvas.getByRole('button', { name: 'Refresh from Google' })
    await userEvent.hover(refresh)
    await expect(documentBody.findByRole('tooltip')).resolves.toHaveTextContent(
      'Refresh from Google',
    )
    await expect(getReadyCalls).toHaveBeenCalled()
  },
}

/** Comparing is off by default: neutral questions, plain answers, the current line alone. */
export const ComparingOff: Story = {
  args: { start: { period: '28d', compare: 'off' } },
  play: async ({ canvas }) => {
    await expect(canvas.findByText('How many saw your profile?')).resolves.toBeVisible()
    await expect(canvas.queryByText('Is your profile being seen more?')).toBeNull()
    await expect(canvas.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    await expect(canvas.queryByRole('combobox', { name: 'Compare with' })).toBeNull()
  },
}

export const ComparingOffAt320: Story = {
  args: { start: { period: '28d', compare: 'off' } },
  parameters: PHONE_320,
}

export const ComparingOffAt390: Story = {
  args: { start: { period: '28d', compare: 'off' } },
  parameters: PHONE_390,
}

/** The switch turns comparing on: the question changes and the earlier period appears. */
export const TurningComparingOn: Story = {
  args: { start: { period: '28d', compare: 'off' } },
  play: async ({ canvas }) => {
    await expect(canvas.findByText('How many saw your profile?')).resolves.toBeVisible()
    await userEvent.click(canvas.getByRole('switch', { name: 'Compare' }))
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    await expect(canvas.getByRole('switch', { name: 'Compare' })).toBeChecked()
  },
}

export const LiveReportAt320: Story = { parameters: PHONE_320 }
export const LiveReportAt390: Story = { parameters: PHONE_390 }

export const MonthAgainstTheMonthBefore: Story = {
  args: { start: { period: '2026-10', compare: 'month_before' } },
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
  },
}

/** December 2: November has ended, so a month can be set against it, later than the one shown. */
const DEC_2 = { confirmedThroughLocalDate: '2026-12-02' } as const

/** The headline answers, and the control names both windows (and their lengths). */
const playsComparingTwoMonths =
  (words: RegExp): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    await expect(canvas.getAllByText(words)[0]).toBeVisible()
  }

/** August against November, picked with "Pick a month…": a later month, two lengths. */
export const AugustAgainstNovember: Story = {
  args: {
    ...withFns(read(() => DEC_2)),
    start: { period: '2026-08', compare: '2026-11' },
  },
  play: playsComparingTwoMonths(/31 days against 30/),
}

export const AugustAgainstNovemberAt320: Story = {
  ...AugustAgainstNovember,
  parameters: PHONE_320,
}
export const AugustAgainstNovemberAt390: Story = {
  ...AugustAgainstNovember,
  parameters: PHONE_390,
}

/** February against March: the shorter month first, so the per-day rate joins the totals. */
export const FebruaryAgainstMarch: Story = {
  args: {
    ...withFns(read(() => DEC_2)),
    start: { period: '2026-02', compare: '2026-03' },
  },
  play: playsComparingTwoMonths(/28 days against 31/),
}

/** December so far (2 days) against August: both cut to the same day numbers. */
export const DecemberSoFarAgainstAugust: Story = {
  args: {
    ...withFns(read(() => DEC_2)),
    start: { period: '2026-12', compare: '2026-08' },
  },
  play: playsComparingTwoMonths(/against Aug 1 – 2/),
}
export const DecemberSoFarAgainstAugustAt390: Story = {
  ...DecemberSoFarAgainstAugust,
  parameters: PHONE_390,
}

export const MonthInProgressAt390: Story = {
  args: {
    ...withFns(read(() => ({ confirmedThroughLocalDate: '2026-11-27' }))),
    start: { period: '2026-11', compare: 'month_before' },
  },
  parameters: PHONE_390,
}

export const LastYear: Story = {
  args: {
    ...withFns(read()),
    start: { period: '175d', compare: 'last_year' },
  },
}

export const LastYearDidNotLoad: Story = {
  args: {
    ...withFns(read(() => ({ comparison: 'failed' }))),
    start: { period: '28d', compare: 'last_year' },
  },
  parameters: PHONE_390,
  play: async ({ canvas }) => {
    await expect(canvas.findByText('Last year didn’t load.')).resolves.toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Previous period' })).toBeVisible()
  },
}

export const NoFiguresForTheEarlierDates: Story = {
  args: {
    ...withFns(read(() => ({ comparison: 'no_figures' }))),
    start: { period: '28d', compare: 'last_year' },
  },
  play: async ({ canvas }) => {
    const notes = await canvas.findAllByText(/Google has no figures for/)
    expect(notes.length).toBeGreaterThan(0)
    await expect(notes[0]).toBeVisible()
  },
}

export const GoogleSentNothing: Story = {
  args: withFns(
    readWith((input) => {
      const base = googlePerformanceReportFixture({
        period: input.data.period,
        compare: input.data.compare,
      })
      return {
        ...base,
        sourceHealth: {
          ...base.sourceHealth,
          state: 'no_data',
          latestReturnedDataLocalDate: null,
          latestCompleteCoreLocalDate: null,
          dataLagDays: null,
        },
      }
    }),
  ),
  play: async ({ canvas }) => {
    await expect(canvas.findByText(/Google sent nothing for/)).resolves.toBeVisible()
  },
}

export const DelayedSource: Story = {
  args: withFns(
    readWith((input) => {
      const base = googlePerformanceReportFixture({
        period: input.data.period,
        compare: input.data.compare,
        lateDays: 4,
      })
      return { ...base, sourceHealth: { ...base.sourceHealth, state: 'delayed' } }
    }),
  ),
  play: async ({ canvas }) => {
    await expect(canvas.findByText('Delayed')).resolves.toBeVisible()
  },
}

export const FirstLoad: Story = {
  args: withFns(neverResolves),
  play: async ({ canvas }) => {
    await expect(
      canvas.findByLabelText('Loading Google Business Profile performance'),
    ).resolves.toBeVisible()
  },
}

let releaseNext: (() => void) | null = null
const holdsTheNextRead = ((input: ReadInput) => {
  const report = alive(
    googlePerformanceReportFixture({
      period: input.data.period,
      compare: input.data.compare,
    }),
  )
  if (input.data.period === '28d')
    return Promise.resolve({ status: 'ready' as const, data: report })
  return new Promise((resolve) => {
    releaseNext = () => resolve({ status: 'ready' as const, data: report })
  })
}) as unknown as typeof getPropertyGooglePerformance

/** Pick October while the first report is on screen and Google has not answered. */
export const LoadingTheNextPeriodDimsTheOldReport: Story = {
  args: withFns(holdsTheNextRead),
  beforeEach: () => {
    releaseNext = null
  },
  parameters: PHONE_390,
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: /Time range/ }))
    await userEvent.click(
      await within(document.body).findByRole('radio', { name: /7 days/ }),
    )
    // The read starts a beat after the pick (the debounce); release it only then.
    await waitFor(() => expect(releaseNext).not.toBeNull(), { timeout: 3_000 })
    const line = await canvas.findByText(
      /Still showing .* while the last 7 days loads/,
      undefined,
      { timeout: 3_000 },
    )
    await expect(line).toBeVisible()
    await expect(
      canvas.getByRole('progressbar', { name: 'Loading from Google' }),
    ).toBeVisible()
    releaseNext?.()
    releaseNext = null
    await waitFor(() =>
      expect(
        canvas.queryByRole('progressbar', { name: 'Loading from Google' }),
      ).toBeNull(),
    )
  },
}

/**
 * Focus inside the report that goes inert while the next one loads moves to the
 * period control instead of falling to the page. `click()` on the radio does not
 * move focus, so the report keeps it until it goes inert.
 */
export const FocusLeavesTheDimmedReport: Story = {
  args: withFns(holdsTheNextRead),
  beforeEach: () => {
    releaseNext = null
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    const notes = canvas.getByText('About these numbers')
    notes.focus()
    await expect(notes).toHaveFocus()
    canvas.getByRole('switch', { name: 'Compare' }).click()
    const period = canvas.getByRole('region', { name: 'Period' })
    await waitFor(() =>
      expect(period).toContainElement(document.activeElement as HTMLElement),
    )
    releaseNext?.()
    releaseNext = null
  },
}

export const RateLimited: Story = {
  args: withFns(refusal('rate_limited', 24)),
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('The Google report couldn’t be loaded.'),
    ).resolves.toBeVisible()
    await expect(canvas.getByText(/slow down/)).toBeVisible()
  },
}

export const ProviderTimeout: Story = {
  args: withFns(refusal('provider_timeout')),
  play: async ({ canvas }) => {
    await expect(canvas.findByText(/too long to answer/i)).resolves.toBeVisible()
  },
}

export const AuthorizationStale: Story = {
  decorators: [withRole('AccountAdmin')],
  args: withFns(refusal('authorization_stale')),
  play: async ({ canvas }) => {
    await expect(canvas.findByText(/needs a fresh authorization/)).resolves.toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

export const PropertyDisconnected: Story = {
  decorators: [withRole('AccountAdmin')],
  args: withFns(unavailable('open_integrations')),
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Performance is not available for this property'),
    ).resolves.toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open integrations' })).toHaveAttribute(
      'href',
      '/settings/integrations',
    )
  },
}

export const PropertyDisconnectedForPropertyManager: Story = {
  decorators: [withRole('PropertyManager')],
  args: withFns(unavailable(null)),
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText(/ask an account admin to review this property's Google setup/i),
    ).resolves.toBeVisible()
    await expect(canvas.queryByRole('link', { name: 'Open integrations' })).toBeNull()
  },
}

export const ExpiredContent: Story = {
  args: withFns((async (input: ReadInput) => ({
    status: 'ready' as const,
    data: {
      ...googlePerformanceReportFixture({
        period: input.data.period,
        compare: input.data.compare,
      }),
      contentExpiresAt: '2020-08-12T12:35:00.000Z',
    },
  })) as unknown as typeof getPropertyGooglePerformance),
  play: async ({ canvas }) => {
    await expect(canvas.findByText('Report expired')).resolves.toBeVisible()
    await expect(canvas.queryByText('Is your profile being seen more?')).toBeNull()
  },
}

export const LeaseDenied: Story = {
  args: withFns(read(), renewDenied),
  play: async ({ canvas }) => {
    await expect(canvas.findByText('Authorization changed')).resolves.toBeVisible()
    await expect(canvas.queryByText('Is your profile being seen more?')).toBeNull()
  },
}

export const PageLifecycleClearsContent: Story = {
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    window.dispatchEvent(new Event('pagehide'))
    await expect(canvas.findByText('Authorization changed')).resolves.toBeVisible()
    await expect(canvas.queryByText('Is your profile being seen more?')).toBeNull()
  },
}

export const LightTheme: Story = { parameters: { theme: 'light' } }

export const Compact320: Story = {
  parameters: PHONE_320,
  play: async ({ canvas }) => {
    const refresh = await canvas.findByRole('button', { name: 'Refresh from Google' })
    await expect(refresh).toHaveClass('max-md:min-w-(--control-touch)')
    // One control explains the freshness, and the refresh sits on its row.
    const details = await canvas.findByRole('button', { name: /Google source details/ })
    await expect(details).toHaveTextContent(/^Updated .+ · (data|checked) through /)
    await expect(canvas.queryByRole('button', { name: 'What updated means' })).toBeNull()
    const words = details.getBoundingClientRect()
    const icon = refresh.getBoundingClientRect()
    await expect(icon.top).toBeLessThan(words.bottom)
    await expect(icon.bottom).toBeGreaterThan(words.top)
  },
}
