// The Customer voice row of Overview: a serious report first, opening its exact detail, then
// the coverage line, then the first complaint and strength. It reads through the shared
// page reader, so every story answers with a strict coverage-v1 page, as the server
// would; a state that must never render nothing (analysis off, a failure) says so.
//
// Stories mount under StrictMode (as the app does in development): the first mount's
// read is cancelled and the second mount reads again, so a story counts the reads its
// own Try again adds rather than every read since mount.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  AuthedRouterDecorator,
  withRole,
} from '../../../../../.storybook/AuthedRouterDecorator'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoicePageRead,
  type GuestVoicePeriodPageRead,
} from '../contracts'
import { countsAnswer } from './guest-voice-coverage'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_NO_SEARCH,
  CHECK_IN_PREPARING,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_REASON_ONLY,
  CHECK_IN_REASON_ONLY_SCENARIO,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  HAMPTON_READ,
  pageOf,
} from './guest-voice-fixtures-check-in'
import {
  overviewGuestVoiceModel,
  overviewIssueCountText,
  type OverviewIssue,
} from './overview-guest-voice-issues'
import { OverviewGuestVoice } from './overview-guest-voice'

type Canvas = ReturnType<typeof within>
/** A read spy, as `fn()` records its calls. */
type ReadSpy = Readonly<{ mock: Readonly<{ calls: readonly unknown[] }> }>

const answering = (page: GuestVoicePageRead) => fn(async () => page)

/**
 * A lost connection: every read fails until `recover`, so both StrictMode mounts fail
 * alike and only a read after recovery answers `page`; `reset` breaks it again.
 */
function failingUntilRecovered(page: GuestVoicePageRead) {
  let recovered = false
  return {
    fetch: fn(async () => {
      if (!recovered) throw new Error('Customer voice unavailable')
      return page
    }),
    recover: () => {
      recovered = true
    },
    reset: () => {
      recovered = false
    },
  }
}

/** Activates the row's Try again and expects exactly one more read for it. */
async function retriesOnce(canvas: Canvas, read: ReadSpy) {
  const before = read.mock.calls.length
  await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(read).toHaveBeenCalledTimes(before + 1))
}

/** The answer of a counts-only page a read can still change, with its reason. */
function retryableCounts(page: GuestVoicePageRead) {
  if (!('coverage' in page) || page.status === 'ready')
    throw new Error('A counts-only page is expected')
  const counts = countsAnswer(page)
  if (!counts.offerRetry || counts.hint === undefined)
    throw new Error('The page must offer a retry, with its reason')
  return { answer: counts.answer, hint: counts.hint }
}

function complaintOf(read: GuestVoicePeriodPageRead): OverviewIssue {
  const { complaint } = overviewGuestVoiceModel(read)
  if (!complaint) throw new Error('The fixture must name a problem to fix')
  return complaint
}

/** Where a link goes, as the router wrote it. */
const urlOf = (link: HTMLElement) =>
  new URL(link.getAttribute('href') ?? '', 'https://example.test')

const SCOPE_CHANGED: GuestVoicePageRead = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'failed',
  reason: 'scope_changed',
}
// A low-volume year whose 12-month total could not be checked: one serious report.
const ANNUAL_UNKNOWN = pageOf({
  ...CHECK_IN_REASON_ONLY_SCENARIO,
  annual: { status: 'unknown' },
})
const READS = {
  scopeChanged: answering(SCOPE_CHANGED),
  tooManyToCount: answering({ contract: GUEST_VOICE_CONTRACT, status: 'unknown_total' }),
  starting: answering(CHECK_IN_PREPARING),
  factsGap: answering(CHECK_IN_UNKNOWN_BREAKDOWN),
  annualUnknown: answering(ANNUAL_UNKNOWN),
}
const FLAKY = failingUntilRecovered(HAMPTON_READ)

const meta: Meta<typeof OverviewGuestVoice> = {
  title: 'Property/OverviewGuestVoice',
  component: OverviewGuestVoice,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  decorators: [AuthedRouterDecorator],
  args: {
    propertyId: PROPERTY_ID,
    serverFns: { getGuestVoice: answering(HAMPTON_READ) },
  },
}
export default meta
type Story = StoryObj<typeof OverviewGuestVoice>

export const SeriousReportsFirst: Story = {
  play: async ({ canvas, canvasElement }) => {
    const model = overviewGuestVoiceModel(HAMPTON_READ)
    const lead = await canvas.findByRole('link', { name: / · \d+ reviews?$/u })
    expect(urlOf(lead).searchParams.get('detail')).toMatch(/^concern:/u)
    if (!model.praise) throw new Error('Expected praise on the full read')
    const praise = urlOf(canvas.getByRole('link', { name: /^Praise: /u }))
    expect(praise.pathname).toBe(`/properties/${PROPERTY_ID}/guests`)
    expect(praise.searchParams.get('detail')).toBe(`issue:${model.praise.issueId}:praise`)
    expect(praise.searchParams.get('range')).toBe(HAMPTON_READ.window)
    for (const url of [urlOf(lead), praise]) {
      expect(JSON.parse(url.searchParams.get('dates') ?? 'null')).toEqual(model.bounds)
    }
    expect(canvas.getByText(/^\d+ serious reports in \d+ groups$/u)).toBeVisible()
    expect(
      canvasElement.querySelector('[data-slot="guest-voice-coverage"]'),
    ).toHaveTextContent('132 of 132 comments assessed')
    if (model.sentence) expect(canvas.getByText(model.sentence)).toBeVisible()
    expect(canvas.getByRole('link', { name: 'All topics' })).toBeVisible()
    // Every comment is assessed: nothing here is provisional.
    expect(canvasElement).not.toHaveTextContent(/provisional/iu)
  },
}

/** One health report with no issue: the button opens that very group, by its reason. */
export const SingleReportWithoutIssue: Story = {
  args: { serverFns: { getGuestVoice: answering(CHECK_IN_REASON_ONLY) } },
  play: async ({ canvas }) => {
    const lead = await canvas.findByRole('link', { name: /health.* · 1 review$/iu })
    const url = urlOf(lead)
    expect(url.pathname).toBe(`/properties/${PROPERTY_ID}/guests`)
    expect(url.searchParams.get('detail')).toBe('concern:other:health')
    expect(url.searchParams.get('range')).toBe('365d')
    expect(canvas.getByText('1 serious report')).toBeVisible()
    expect(canvas.getByText('Not enough comments to spot patterns yet')).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Open Customer voice' })).toBeVisible()
    // A settled answer stays one sentence: nothing a read could change, so no Try again.
    expect(canvas.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}

/** Twelve comments still owed an assessment: the complaint stands, with its basis beside it. */
export const PartiallyAssessedComplaint: Story = {
  args: { serverFns: { getGuestVoice: answering(CHECK_IN_PROVISIONAL) } },
  play: async ({ canvas, canvasElement }) => {
    const complaint = complaintOf(CHECK_IN_PROVISIONAL)
    const text = overviewIssueCountText(complaint)
    const search = await canvas.findByRole('link', {
      name: `Complaints: ${text}; open Customer voice`,
    })
    const url = urlOf(search)
    expect(url.pathname).toBe(`/properties/${PROPERTY_ID}/guests`)
    expect(url.searchParams.get('detail')).toBe(`issue:${complaint.issueId}:complaint`)
    expect(url.searchParams.get('range')).toBe(CHECK_IN_PROVISIONAL.window)
    const coverage = canvasElement.querySelector('[data-slot="guest-voice-coverage"]')
    expect(coverage).toHaveTextContent('132 of 144 comments assessed · 12 pending')
    // The complaint and the serious lead stand, labelled as unfinished.
    expect(
      canvas.getByText(
        'Provisional: 12 comments are still being assessed, so what’s shown may change.',
      ),
    ).toBeVisible()
  },
}

/** A reader without Inbox search keeps every figure; only the search links go. */
export const MissingSearchGrant: Story = {
  args: { serverFns: { getGuestVoice: answering(CHECK_IN_NO_SEARCH) } },
  play: async ({ canvas, canvasElement }) => {
    const text = overviewIssueCountText(complaintOf(CHECK_IN_NO_SEARCH))
    expect(await canvas.findByText(/^\d+ serious reports in \d+ groups$/u)).toBeVisible()
    expect(canvasElement).toHaveTextContent(text)
    expect(canvas.queryByRole('link', { name: /^(Complaints|Praise): /u })).toBeNull()
    // The serious lead opens Customer voice's own detail, not a search: it stays.
    const lead = canvas.getByRole('link', { name: / · \d+ reviews?$/u })
    expect(urlOf(lead).pathname).toBe(`/properties/${PROPERTY_ID}/guests`)
  },
}

/** Eleven groups: the lead is the first, the total counts every group. */
export const ElevenGroups: Story = {
  args: { serverFns: { getGuestVoice: answering(CHECK_IN_ELEVEN_GROUPS) } },
  play: async ({ canvas }) => {
    expect(await canvas.findByText('12 serious reports in 11 groups')).toBeVisible()
    const [first] = CHECK_IN_ELEVEN_GROUPS.seriousConcerns.items
    if (!first) throw new Error('The fixture must hold a serious group')
    expect(
      canvas.getByRole('link', { name: (name) => name.startsWith(`${first.title} · `) }),
    ).toBeVisible()
  },
}

export const AnalysisOffWithAction: Story = {
  args: {
    serverFns: {
      getGuestVoice: answering({ contract: GUEST_VOICE_CONTRACT, status: 'disabled' }),
    },
  },
  play: async ({ canvas }) => {
    expect(
      await canvas.findByText(/Turn on AI analysis to see what customers praise/),
    ).toBeVisible()
    const turnOn = canvas.getByRole('link', { name: 'Turn on AI analysis' })
    expect(turnOn).toBeVisible()
    // The page's one filled button belongs to its first action.
    expect(turnOn).toHaveAttribute('data-variant', 'outline')
  },
}

export const AnalysisOffWithoutPermission: Story = {
  args: AnalysisOffWithAction.args,
  // Only AccountAdmin holds `ai.manage`; a PropertyManager is told who can.
  decorators: [withRole('PropertyManager')],
  play: async ({ canvas }) => {
    expect(await canvas.findByText(/An account admin can turn it on/)).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'Turn on AI analysis' })).toBeNull()
  },
}

/** No valid population: the range stays, with a retry, as on the Customer voice page. */
export const TooManyToCount: Story = {
  args: { serverFns: { getGuestVoice: READS.tooManyToCount } },
  play: async ({ canvas }) => {
    expect(await canvas.findByText(/Too many reviews to count in one read/)).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Open Customer voice' })).toBeVisible()
    await retriesOnce(canvas, READS.tooManyToCount)
  },
}

/** The figures or the reader's access moved during the read: said neutrally, with a retry. */
export const ScopeChanged: Story = {
  args: { serverFns: { getGuestVoice: READS.scopeChanged } },
  play: async ({ canvas }) => {
    expect(
      await canvas.findByText(
        /These figures or your access changed while we were checking them\./u,
      ),
    ).toBeVisible()
    expect(canvas.getByText('Customer voice couldn’t be loaded.')).toBeVisible()
    await retriesOnce(canvas, READS.scopeChanged)
  },
}

/** A lost read: the row says so on its own, and Try again brings the figures back. */
export const FailedRefresh: Story = {
  args: { serverFns: { getGuestVoice: FLAKY.fetch } },
  beforeEach: () => {
    FLAKY.reset()
  },
  play: async ({ canvas, canvasElement }) => {
    expect(await canvas.findByText('Customer voice couldn’t be loaded.')).toBeVisible()
    expect(canvas.getByText('Everything else on this page still works.')).toBeVisible()
    FLAKY.recover()
    await retriesOnce(canvas, FLAKY.fetch)
    await waitFor(() =>
      expect(
        canvasElement.querySelector('[data-slot="guest-voice-coverage"]'),
      ).toHaveTextContent('132 of 132 comments assessed'),
    )
    // Recovered in place: the lead opens its exact detail again.
    const lead = canvas.getByRole('link', { name: / · \d+ reviews?$/u })
    expect(urlOf(lead).searchParams.get('detail')).toMatch(/^concern:/u)
    expect(canvas.queryByText('Customer voice couldn’t be loaded.')).toBeNull()
  },
}

/** A start not yet checked: the proved totals, why there is no more yet, and Try again. */
export const StartingWithRetry: Story = {
  args: { serverFns: { getGuestVoice: READS.starting } },
  play: async ({ canvas }) => {
    const { answer, hint } = retryableCounts(CHECK_IN_PREPARING)
    expect(await canvas.findByText(answer)).toBeVisible()
    expect(canvas.getByText(hint)).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Open Customer voice' })).toBeVisible()
    await retriesOnce(canvas, READS.starting)
  },
}

/** A facts gap: the assessment can't be confirmed, said with why, and Try again. */
export const FactsGapWithRetry: Story = {
  args: { serverFns: { getGuestVoice: READS.factsGap } },
  play: async ({ canvas }) => {
    const { answer, hint } = retryableCounts(CHECK_IN_UNKNOWN_BREAKDOWN)
    expect(await canvas.findByText(answer)).toBeVisible()
    expect(canvas.getByText(hint)).toBeVisible()
    await retriesOnce(canvas, READS.factsGap)
  },
}

/** The 12-month total can't be checked: the serious report still leads, then why, and Try again. */
export const TwelveMonthTotalUnknown: Story = {
  args: { serverFns: { getGuestVoice: READS.annualUnknown } },
  play: async ({ canvas }) => {
    const lead = await canvas.findByRole('link', { name: /health.* · 1 review$/iu })
    expect(urlOf(lead).searchParams.get('detail')).toBe('concern:other:health')
    const { answer, hint } = retryableCounts(ANNUAL_UNKNOWN)
    expect(canvas.getByText(answer)).toBeVisible()
    expect(canvas.getByText(hint)).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Open Customer voice' })).toBeVisible()
    await retriesOnce(canvas, READS.annualUnknown)
  },
}
