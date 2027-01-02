import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import {
  AuthedRouterDecorator,
  withPermissions,
} from '../../../../../.storybook/AuthedRouterDecorator'
import { RANGE_CONTROL_LABEL } from '#/components/ui/range-control'
import { GUEST_VOICE_CONTRACT, type GuestVoicePageRead } from '../contracts'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_PREPARING,
  CHECK_IN_WAITING,
  HAMPTON_READ,
} from './guest-voice-fixtures-check-in'
import {
  PropertyGuestVoicePage,
  type GuestVoicePageContent,
} from './property-guest-voice-page'

const retry = fn()
const RETRY = { onRetry: retry, retrying: false }

/** A read as the route hands it over: always with the reader's recheck. */
const readOf = (read: GuestVoicePageRead): GuestVoicePageContent => ({
  kind: 'read',
  view: { read, retry: RETRY },
})

const NONE_ASSESSED = {
  status: 'known',
  analysedTextReviewCount: 0,
  pendingTextReviewCount: 0,
  unavailableTextReviewCount: 0,
} as const

/** The October month of `CHECK_IN_WAITING` with `liveReviewCount` reviews, all star ratings. */
function ratingsOnly(liveReviewCount: number): GuestVoicePageRead {
  const page = CHECK_IN_WAITING
  if (page.status !== 'coverage_only') throw new Error('Expected a counts-only page')
  return {
    ...page,
    allReviewCount: liveReviewCount,
    latestReviewCount: 0,
    latestReviews: [],
    coverage: {
      ...page.coverage,
      selected: {
        ...page.coverage.selected,
        liveReviewCount,
        textReviewCount: 0,
        starOnlyCount: liveReviewCount,
        breakdown: NONE_ASSESSED,
      },
    },
  }
}

type Canvas = ReturnType<typeof within>

const coverageLine = (canvasElement: HTMLElement) =>
  canvasElement.querySelector('[data-slot="guest-voice-coverage"]')

/** The range control, reached by keyboard. */
function focusRange(canvas: Canvas): HTMLElement {
  const control = canvas.getByRole('combobox', { name: RANGE_CONTROL_LABEL })
  control.focus()
  return control
}

/** "Try again" works from the keyboard and rechecks the read once. */
async function retryByKeyboard(canvas: Canvas) {
  const tryAgain = await canvas.findByRole('button', { name: 'Try again' })
  tryAgain.focus()
  await userEvent.keyboard('{Enter}')
  expect(retry).toHaveBeenCalledTimes(1)
}

const meta = {
  title: 'Property/PropertyGuestVoicePage',
  component: PropertyGuestVoicePage,
  tags: ['autodocs'],
  decorators: [AuthedRouterDecorator],
  parameters: {
    layout: 'padded',
    viewport: { defaultViewport: 'desktopManager' },
  },
  args: {
    propertyId: PROPERTY_ID,
    propertyName: 'Harbour House Hotel',
    range: 'auto',
    onRangeChange: fn(),
    ratingGoal: { mode: 'keep', target: 4.2, shows: null, status: 'waiting_for_google' },
    content: { kind: 'loading' },
  },
  beforeEach: () => {
    retry.mockClear()
  },
} satisfies Meta<typeof PropertyGuestVoicePage>

export default meta
type Story = StoryObj<typeof meta>

export const AnalysisOff: Story = {
  args: { content: { kind: 'disabled' } },
  play: async ({ canvas }) => {
    expect(await canvas.findByText('AI analysis is off for this property')).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Turn on AI analysis' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/properties\/[^/]+\/settings\/ai$/),
    )
    // One action keeps its own width; it does not run across the notice.
    const turnOn = canvas.getByRole('link', { name: 'Turn on AI analysis' })
    const notice = turnOn.closest('[data-slot="alert"]')
    expect(turnOn.getBoundingClientRect().width).toBeLessThan(
      (notice?.getBoundingClientRect().width ?? 0) * 0.8,
    )
    // Nothing to choose a window for; the goal is its own read and stays.
    expect(canvas.queryByRole('radiogroup', { name: RANGE_CONTROL_LABEL })).toBeNull()
    expect(canvas.queryByRole('combobox', { name: RANGE_CONTROL_LABEL })).toBeNull()
    expect(canvas.getByText('Your goal 4.2★ ›')).toBeVisible()
  },
}

export const AnalysisOffForMember: Story = {
  ...AnalysisOff,
  decorators: [withPermissions(['property.read', 'dashboard.read'])],
  play: async ({ canvas }) => {
    expect(await canvas.findByText(/An account admin can enable it/)).toBeVisible()
    expect(
      canvas.queryByRole('link', { name: 'Turn on AI analysis' }),
    ).not.toBeInTheDocument()
  },
}

/** Totals are proved before the first assessment: counts, no finding, a recheck. */
export const KnownTotalsBeforeFirstResult: Story = {
  args: { content: readOf(CHECK_IN_PREPARING) },
  play: async ({ canvas, canvasElement }) => {
    expect(await canvas.findByText('Getting these reviews ready')).toBeVisible()
    expect(coverageLine(canvasElement)).toHaveTextContent(
      'Oct 1 to Oct 30, 2026 · 12 comments · assessment progress unknown',
    )
    expect(canvas.queryByText('What should we fix first?')).toBeNull()
    await retryByKeyboard(canvas)
  },
}

/** Star ratings without a word: counted, never called comments, and no pattern claimed. */
export const ZeroComments: Story = {
  args: { content: readOf(ratingsOnly(4)) },
  play: async ({ canvas, canvasElement }) => {
    expect(await canvas.findByText('Star ratings only in this period')).toBeVisible()
    expect(coverageLine(canvasElement)).toHaveTextContent(
      'No comments · 4 star-only ratings without comments',
    )
    expect(canvas.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}

export const NoReviewsInPeriod: Story = {
  args: { content: readOf(ratingsOnly(0)) },
  play: async ({ canvas, canvasElement }) => {
    expect(await canvas.findByText('No reviews in this period')).toBeVisible()
    expect(coverageLine(canvasElement)).toHaveTextContent(
      'Oct 1 to Oct 30, 2026 · No reviews',
    )
  },
}

/** Every comment refused as oversized: final, with no progress and no all-clear. */
export const AllUnavailable: Story = {
  args: { content: readOf(CHECK_IN_ALL_UNAVAILABLE) },
  play: async ({ canvas, canvasElement }) => {
    expect(await canvas.findByText('These comments can’t be assessed')).toBeVisible()
    expect(coverageLine(canvasElement)).toHaveTextContent(
      '0 of 12 comments assessed · 12 unavailable',
    )
    expect(canvasElement).not.toHaveTextContent(
      /provisional|processing|still (reading|working|analys)/iu,
    )
    expect(canvasElement).not.toHaveTextContent(/all clear|nothing urgent/iu)
    expect(canvas.queryByRole('progressbar')).toBeNull()
    expect(canvasElement.querySelector('[aria-busy="true"]')).toBeNull()
  },
}

/** More reviews than one read counts: a bounded unknown, a recheck, and a usable range. */
export const BoundedUnknown: Story = {
  args: {
    content: readOf({ contract: GUEST_VOICE_CONTRACT, status: 'unknown_total' }),
  },
  play: async ({ canvas }) => {
    expect(await canvas.findByText('Too many reviews to count in one read')).toBeVisible()
    expect(focusRange(canvas)).toHaveFocus()
    await retryByKeyboard(canvas)
  },
}

/** The read failed: one alert, a retry from the keyboard, and the range still usable. */
export const RecoverableFailure: Story = {
  args: { content: { kind: 'failed', retry: RETRY } },
  play: async ({ canvas }) => {
    const alert = await canvas.findByRole('alert')
    expect(alert).toHaveTextContent('Customer voice couldn’t be loaded.')
    const range = focusRange(canvas)
    expect(range).toHaveFocus()
    expect(range).toBeEnabled()
    await retryByKeyboard(canvas)
  },
}

/** The figures or the reader's access moved while the server checked: say so, offer a retry. */
export const ScopeChanged: Story = {
  args: {
    content: readOf({
      contract: GUEST_VOICE_CONTRACT,
      status: 'failed',
      reason: 'scope_changed',
    }),
  },
  play: async ({ canvas }) => {
    const alert = await canvas.findByRole('alert')
    expect(alert).toHaveTextContent(
      'These figures or your access changed while we were checking them.',
    )
    expect(alert).not.toHaveTextContent(/Access to this property changed/u)
    expect(focusRange(canvas)).toBeEnabled()
    await retryByKeyboard(canvas)
  },
}

/** The next range is being read: the page stays, dimmed, and its range control with it. */
export const ReadingNextRange: Story = {
  args: { busy: true, pendingRange: '30d', content: readOf(HAMPTON_READ) },
  play: async ({ canvas, canvasElement }) => {
    expect(await canvas.findByRole('heading', { name: 'Customer voice' })).toBeVisible()
    expect(canvasElement.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(
      await canvas.findByText(/Updating this period\. Figures shown cover/),
    ).toBeVisible()
    expect(focusRange(canvas)).toHaveFocus()
  },
}

/** On a phone it starts the page's first row, so its words stand on the page's edge. */
export const HowWeCountStartsAtTheEdge: Story = {
  args: { content: readOf(HAMPTON_READ) },
  play: async ({ canvas }) => {
    const button = await canvas.findByRole('button', { name: 'How we count' })
    const words = document.createRange()
    words.selectNodeContents(button)
    expect(words.getBoundingClientRect().left).toBeCloseTo(
      button.getBoundingClientRect().left,
      0,
    )
    await userEvent.click(button)
    await expect(
      within(document.body).findByText(/praise one thing and criticize another/),
    ).resolves.toBeVisible()
  },
}
