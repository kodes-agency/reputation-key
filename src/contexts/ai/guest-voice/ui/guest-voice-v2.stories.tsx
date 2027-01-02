import { useEffect, useState } from 'react'
import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { PageGutterDecorator } from '../../../../../.storybook/PageGutterDecorator'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import type { GuestVoiceDetailTarget, GuestVoicePageRead } from '../contracts'
import { PropertyGuestVoicePage } from './property-guest-voice-page'
import { useGuestVoiceDetailNavigation } from './use-guest-voice-detail-navigation'
import type { GuestVoiceDrawerRead } from './guest-voice-issue-drawer'
import type { GuestVoiceRetry } from './guest-voice-reads'
import {
  CHECK_IN_INPUT,
  CHECK_IN_ONE_OF_TWELVE_SCENARIO,
  pageOf,
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_COLLIDING_TITLES,
  CHECK_IN_COLLIDING_TITLES_SCENARIO,
  CHECK_IN_COMPARISON_PROVISIONAL,
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_ELEVEN_GROUPS_SCENARIO,
  CHECK_IN_INSUFFICIENT,
  CHECK_IN_NEUTRAL_TOPIC,
  CHECK_IN_NO_SEARCH,
  CHECK_IN_NO_SEARCH_INPUT,
  CHECK_IN_ONE_OF_TWELVE,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_REASON_ONLY,
  CHECK_IN_REASON_ONLY_SCENARIO,
  CHECK_IN_RENAMED,
  CHECK_IN_RENAMED_INPUT,
  CHECK_IN_SLIPPING,
  CHECK_IN_STEADY,
  HAMPTON_READ,
  QUIET_READ,
  checkInDetail,
  scenarioInput,
  type DetailExamples,
} from './guest-voice-fixtures-check-in'
import { GuestVoiceRatingChart } from './guest-voice-rating-chart'
import { PROPERTY_ID, fixtureId } from './guest-voice-fixtures-build'
import { periodCoverageText } from './guest-voice-coverage'
import { seriousAnswer, trendAnswer } from './guest-voice-check-in-words'
import {
  reviewsPhrase,
  starOnlyPhrase,
  starsText,
  topicLabel,
  windowDates,
} from './guest-voice-words'

type Input = ReturnType<typeof scenarioInput>
const REFRESH_EVENT = 'guest-voice-story-refresh'
/** The page's own recheck. No story here exercises it (the sheet has its own retry). */
const NO_RETRY: GuestVoiceRetry = { onRetry: () => undefined, retrying: false }

/**
 * The page as the route draws it, with a detail sheet built by the production builders.
 * A `REFRESH_EVENT` on `window` replays a page refresh for the open sheet: the detail is
 * revalidated (old body hidden, sheet kept) and then answered again.
 */
function CheckInStory({
  read,
  input,
  initialTarget = null,
  detailState = 'ready',
  examples = 'some',
  google = true,
  goal = true,
}: Readonly<{
  read: GuestVoicePageRead
  input?: Input
  initialTarget?: GuestVoiceDetailTarget | null
  detailState?: 'ready' | 'pending' | 'error'
  examples?: DetailExamples
  google?: boolean
  goal?: boolean
}>) {
  const [target, setTarget] = useState(initialTarget)
  const [revalidating, setRevalidating] = useState(false)
  const [range, setRange] = useState<'auto' | '30d' | '90d' | '180d' | '365d' | 'all'>(
    'auto',
  )
  const navigation = useGuestVoiceDetailNavigation(target, setTarget)
  useEffect(() => {
    const refresh = () => {
      setRevalidating(true)
      setTimeout(() => setRevalidating(false), 50)
    }
    window.addEventListener(REFRESH_EVENT, refresh)
    return () => window.removeEventListener(REFRESH_EVENT, refresh)
  }, [])
  const drawerRead: GuestVoiceDrawerRead =
    detailState === 'pending'
      ? { status: 'pending' }
      : detailState === 'error'
        ? { status: 'error', onRetry: () => undefined, retrying: false }
        : revalidating
          ? { status: 'revalidating' }
          : target
            ? checkInDetail(target, input, examples)
            : { status: 'pending' }
  return (
    <PropertyGuestVoicePage
      propertyId={PROPERTY_ID}
      propertyName="Hampton-like demonstration property"
      range={range}
      onRangeChange={(value) => {
        setRange(value)
        setTarget(null)
      }}
      content={{
        kind: 'read',
        view: {
          read,
          googleNumbers: google
            ? {
                shows: 3.9,
                asOf: '2026-10-01T12:00:00.000Z',
                current: false,
                reviewCount: 132,
              }
            : null,
          ratingGoal: goal
            ? { mode: 'climb', target: 4.2, shows: 3.9, status: 'below_pace' }
            : null,
          drawer: {
            target,
            onTargetChange: navigation.open,
            navigation,
            read: drawerRead,
          },
          retry: NO_RETRY,
        },
      }}
    />
  )
}
/** Stands in for the utilities layer, which this runner does not compile: a link in a sentence stays underlined (axe link-in-text-block). */
const UTILITY_LAYER = `@layer utilities {
  .underline { text-decoration-line: underline; }
}`

const UtilityLayerDecorator: Decorator = (Story) => (
  <>
    <style>{UTILITY_LAYER}</style>
    <Story />
  </>
)

const meta = {
  title: 'Property/GuestVoice2/Check-in',
  component: CheckInStory,
  decorators: [UtilityLayerDecorator, AuthedRouterDecorator, PageGutterDecorator],
  parameters: {
    theme: 'light',
    layout: 'fullscreen',
    viewport: { defaultViewport: 'desktopManager' },
  },
  args: { read: HAMPTON_READ },
} satisfies Meta<typeof CheckInStory>
export default meta
type Story = StoryObj<typeof meta>
const PHONE = { viewport: { defaultViewport: 'mobileStaff' } }
type Canvas = ReturnType<typeof within>

/** The sheet is a lazy chunk: wait for the chunk itself, then the dialog. */
const openSheet = async () => {
  await import('./guest-voice-issue-drawer')
  return within(await within(document.body).findByRole('dialog'))
}
/** Every Inbox destination on the page or in the sheet. */
const inboxLinks = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/inbox"]')].map(
    (link) => link.getAttribute('href') ?? '',
  )
const coverageText = (read: GuestVoicePageRead) => {
  if (!('coverage' in read)) throw new Error('Story needs a period read')
  return periodCoverageText(read.coverage.selected)
}
/** The coverage lines carrying the read's counts: each line leads with its dates. */
const coverageLines = (canvas: Canvas, read: GuestVoicePageRead) => {
  const counts = coverageText(read)
  return canvas.getAllByText(counts, { exact: false })
}
/**
 * A serious group's row, by the words it shows: its fixed title, then its own distinct
 * reviews and when it was last reported, on the line beneath.
 */
const seriousGroupRow = (title: string, reviewCount: number) => (name: string) =>
  name.startsWith(`${title} ${reviewsPhrase(reviewCount)} `)
const expectNoQuotation = (root: Canvas) => {
  expect(root.queryByText('In customers’ own words')).toBeNull()
  expect(document.querySelector('mark, blockquote, q')).toBeNull()
}

/** Each side of the rating comparison says its stars, then its own dates. */
const expectTwoDatedSides = (canvas: Canvas, read: GuestVoicePageRead) => {
  if (!('ratingTrend' in read)) throw new Error('Story needs a period read')
  const comparison = canvas.getByText('Customers who left a comment gave').parentElement
  for (const period of [read.ratingTrend.before, read.ratingTrend.recent]) {
    if (period.averageStars === null) throw new Error('Story needs both averages')
    const dates = windowDates(period.startLocalDate, period.endLocalDate)
    expect(comparison).toHaveTextContent(`${starsText(period.averageStars)} ${dates}`)
  }
  expect(comparison).not.toHaveTextContent(/Before|Since/u)
}

export const Complete: Story = {
  play: playInThemes(async ({ canvas }) => {
    expect(canvas.getByRole('heading', { name: 'Anything urgent?' })).toBeVisible()
    expect(canvas.getByText(seriousAnswer(HAMPTON_READ.seriousConcerns))).toBeVisible()
    expect(coverageLines(canvas, HAMPTON_READ)[0]).toBeVisible()
    expect(canvas.getByText(trendAnswer('improving'))).toBeVisible()
    expectTwoDatedSides(canvas, HAMPTON_READ)
    expect(
      canvas.getByRole('heading', { name: 'What should we fix first?' }),
    ).toBeVisible()
    expectNoQuotation(canvas)
  }),
}
export const CompletePhone: Story = { ...Complete, parameters: PHONE }

export const Quiet: Story = {
  args: { read: QUIET_READ },
  play: async ({ canvas }) => {
    expect(canvas.getByText(/No serious reports/u)).toBeVisible()
    expect(canvas.queryByText(/Room — musty smell/u)).toBeNull()
  },
}

export const Provisional: Story = {
  args: { read: CHECK_IN_PROVISIONAL },
  play: async ({ canvas }) => {
    expect(coverageLines(canvas, CHECK_IN_PROVISIONAL)[0]).toBeVisible()
    expect(canvas.queryByText(trendAnswer('improving'))).toBeNull()
    expect(canvas.queryByText(/rising|falling|More often/u)).toBeNull()
    expect(canvas.queryByText(/^No serious reports/u)).toBeNull()
  },
}
export const ComparisonProvisional: Story = {
  args: { read: CHECK_IN_COMPARISON_PROVISIONAL },
  play: async ({ canvas }) => {
    expect(canvas.getByText(trendAnswer('improving'))).toBeVisible()
    expect(canvas.queryByText(/rising|falling|More often/u)).toBeNull()
  },
}

/** Journey two: one of twelve assessed, eleven unavailable, four ratings apart. */
export const OneOfTwelve: Story = {
  args: { read: CHECK_IN_ONE_OF_TWELVE },
  play: async ({ canvas }) => {
    expect(
      canvas.getAllByText(/1 of 12 comments assessed · 11 unavailable/u)[0],
    ).toBeVisible()
    expect(
      canvas.getAllByText((text) => text.includes(starOnlyPhrase(4)))[0],
    ).toBeVisible()
    expect(canvas.queryByText(/^No serious reports/u)).toBeNull()
    expect(canvas.queryByRole('progressbar')).toBeNull()
  },
}

export const Unavailable: Story = {
  args: { read: CHECK_IN_ALL_UNAVAILABLE },
  play: async ({ canvas }) => {
    expect(coverageLines(canvas, CHECK_IN_ALL_UNAVAILABLE)[0]).toBeVisible()
    expect(canvas.queryByText(/^No serious reports/u)).toBeNull()
    expect(canvas.queryByText(/still being (assessed|analysed)/u)).toBeNull()
    expect(canvas.queryByRole('progressbar')).toBeNull()
    expect(
      canvas.queryByRole('heading', { name: 'What should we fix first?' }),
    ).toBeNull()
  },
}

/** Journey one: a reason with no issue at a small property, three permitted links, no words. */
export const ReasonOnly: Story = {
  args: {
    read: CHECK_IN_REASON_ONLY,
    input: scenarioInput(CHECK_IN_REASON_ONLY_SCENARIO),
  },
  play: async ({ canvas, canvasElement }) => {
    if (CHECK_IN_REASON_ONLY.status !== 'not_enough_reviews')
      throw new Error('low volume')
    const [item] = CHECK_IN_REASON_ONLY.seriousConcerns.items
    if (!item) throw new Error('Journey one needs its report')
    expect(
      canvas.getByText(seriousAnswer({ groupCount: 1, reviewCount: 1 })),
    ).toBeVisible()
    const links = inboxLinks(canvasElement)
    for (const row of CHECK_IN_REASON_ONLY.latestReviews)
      expect(links.some((href) => href.includes(row.inboxItemId))).toBe(true)
    expect(links.join(' ')).not.toMatch(/b0000000-/u)
    await userEvent.click(
      canvas.getByRole('button', { name: seriousGroupRow(item.title, 1) }),
    )
    const sheet = await openSheet()
    expect(sheet.getByRole('heading', { name: item.title })).toBeVisible()
    expectNoQuotation(sheet)
  },
}

/** A reader without Inbox search: counts stay, every destination goes. */
export const NoLink: Story = {
  args: {
    read: CHECK_IN_NO_SEARCH,
    input: CHECK_IN_NO_SEARCH_INPUT,
  },
  play: async ({ canvas, canvasElement }) => {
    expect(
      canvas.getByText(seriousAnswer(CHECK_IN_NO_SEARCH.seriousConcerns)),
    ).toBeVisible()
    expect(inboxLinks(canvasElement)).toEqual([])
  },
}

/** Eleven groups: ten shown, the eleventh revealed and collapsed by keyboard, then opened. */
export const ElevenGroups: Story = {
  args: {
    read: CHECK_IN_ELEVEN_GROUPS,
    input: scenarioInput(CHECK_IN_ELEVEN_GROUPS_SCENARIO),
  },
  play: async ({ canvas }) => {
    const serious = CHECK_IN_ELEVEN_GROUPS.seriousConcerns
    const eleventh = serious.additionalItems[0]
    if (!eleventh) throw new Error('Fixture needs an eleventh group')
    const eleventhName = seriousGroupRow(eleventh.title, eleventh.reviewCount)
    expect(canvas.queryByRole('button', { name: eleventhName })).toBeNull()
    const more = canvas.getByRole('button', { name: /1 more group/u })
    more.focus()
    await userEvent.keyboard('{Enter}')
    const opened = await canvas.findByRole('button', { name: eleventhName })
    expect(opened).toBeVisible()
    const less = canvas.getByRole('button', { name: /Show less/u })
    less.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: eleventhName })).toBeNull(),
    )
    canvas.getByRole('button', { name: /1 more group/u }).focus()
    await userEvent.keyboard('{Enter}')
    ;(await canvas.findByRole('button', { name: eleventhName })).focus()
    await userEvent.keyboard('{Enter}')
    const sheet = await openSheet()
    expect(sheet.getByRole('heading', { name: eleventh.title })).toBeVisible()
    expect(
      sheet.getAllByText((text) => text.includes(reviewsPhrase(eleventh.reviewCount)))[0],
    ).toBeVisible()
  },
}

/** Twin automatic titles whose ids share their last eight characters, and a manager rename. */
export const CollidingTitles: Story = {
  args: {
    read: CHECK_IN_COLLIDING_TITLES,
    input: scenarioInput(CHECK_IN_COLLIDING_TITLES_SCENARIO),
  },
  play: async ({ canvas, canvasElement }) => {
    const texts = CHECK_IN_COLLIDING_TITLES.fixFirst.map((item) => item.title.text)
    expect(new Set(texts).size).toBe(texts.length)
    // Fix first shows three; the rest wait behind its "other concerns" disclosure.
    await userEvent.click(
      canvas.getByRole('button', { name: /^\d+ other concerns? customers raised$/u }),
    )
    for (const text of texts)
      expect(within(canvasElement).getAllByText(text)[0]).toBeVisible()
    expect(canvasElement.textContent).not.toContain('ab12')
  },
}

/** Six neutral-only reviews beside a negative topic. Sorting never changes the assessment. */
export const NeutralTopic: Story = {
  args: { read: CHECK_IN_NEUTRAL_TOPIC },
  play: async ({ canvas }) => {
    const topics = within(canvas.getByRole('region', { name: 'Explore topics' }))
    const labels = CHECK_IN_NEUTRAL_TOPIC.everyTopic.map((r) => topicLabel(r.topic))
    const shown = () =>
      topics
        .getAllByRole('button')
        .map((button) => labels.find((label) => button.textContent?.startsWith(label)))
        .filter((label) => label !== undefined)
    const mentioned = CHECK_IN_NEUTRAL_TOPIC.everyTopic.filter(
      (row) => row.assessment.mentionedReviewCount > 0,
    )
    const by = (count: 'complaintReviews' | 'praiseReviews') =>
      [...mentioned]
        .sort((a, b) => b[count] - a[count])
        .map((row) => topicLabel(row.topic))
    const row = topics.getByRole('button', { name: /^Communication/u })
    expect(row).toHaveTextContent('Neutral feedback')
    expect(row).not.toHaveTextContent(/Needs attention|%/u)
    expect(shown()).toEqual(by('complaintReviews'))
    expect(topics.queryByRole('button', { name: 'Next topics' })).toBeNull()
    await userEvent.click(topics.getByRole('radio', { name: 'Praise' }))
    expect(shown()).toEqual(by('praiseReviews'))
  },
}

export const Steady: Story = {
  args: { read: CHECK_IN_STEADY },
  play: async ({ canvas }) => {
    expect(canvas.getByText(trendAnswer('steady'))).toBeVisible()
  },
}
export const Slipping: Story = {
  args: { read: CHECK_IN_SLIPPING },
  play: async ({ canvas }) => {
    expect(canvas.getByText(trendAnswer('slipping'))).toBeVisible()
  },
}
export const InsufficientTrend: Story = {
  args: { read: CHECK_IN_INSUFFICIENT },
  play: async ({ canvas }) => {
    expect(canvas.queryByText(trendAnswer('improving'))).toBeNull()
  },
}
export const NoGoal: Story = {
  args: { goal: false },
  play: async ({ canvas }) => {
    expect(canvas.getByText(/Google rating 3\.9/u)).toBeVisible()
    expect(canvas.queryByRole('link', { name: /Your goal/u })).toBeNull()
  },
}
export const NoGoogleSnapshot: Story = {
  args: { google: false },
  play: async ({ canvas }) => {
    expect(canvas.getByRole('link', { name: /Your goal 4\.2/u })).toBeVisible()
    expect(canvas.queryByText(/Google rating/u)).toBeNull()
  },
}

// Twenty complaints, four mixed and three positive reviews, built from synthetic mentions.
function facilitiesScenario(): Parameters<typeof scenarioInput>[0] {
  const topic = 'facilities_equipment'
  const groups = ['air conditioning', 'lift', 'pool', 'safe', 'hot water'].map(
    (canonicalThing, index) =>
      ({
        topic,
        canonicalThing,
        id: fixtureId('a', index + 1),
        displayName: null,
        hidden: false,
      }) as const,
  )
  const reviews = CHECK_IN_INPUT.build.current.slice(0, 27).map((review, index) => {
    const complaint = groups[index < 10 ? 0 : index < 16 ? 1 : index < 21 ? 2 : 3]!
    const praise = groups[4]!
    const mention = (
      group: typeof complaint,
      polarity: 'negative' | 'positive',
      mentionOrdinal: number,
    ) => ({
      issueGroupId: group.id,
      thing: group.canonicalThing,
      topic: group.topic,
      polarity,
      mentionOrdinal,
      cause: null,
      namesPerson: null,
      strength: 'clear' as const,
    })
    return {
      ...review,
      urgentReason: null,
      mentions: [
        ...(index < 24 ? [mention(complaint, 'negative', 0)] : []),
        ...(index >= 20 ? [mention(praise, 'positive', index < 24 ? 1 : 0)] : []),
      ],
    }
  })
  return { groups: new Map(groups.map((group) => [group.id, group])), reviews }
}
const facilities = facilitiesScenario()
export const TopicSheet: Story = {
  args: {
    read: pageOf(facilities),
    input: scenarioInput(facilities),
    initialTarget: { kind: 'topic', topic: 'facilities_equipment' },
  },
  parameters: PHONE,
  play: async () => {
    const sheet = await openSheet()
    expect(sheet.queryByText(/Issue group \d/u)).toBeNull()
    expect(sheet.getAllByText('Facilities and equipment')).toHaveLength(1)
    expect(sheet.getByText('Needs attention')).toBeVisible()
    expect(sheet.getByText('24 of 27 reviews')).toBeVisible()
    expect(sheet.getByRole('list', { name: 'Reviews by sentiment' })).toHaveTextContent(
      /20 Negative.*4 Mixed.*3 Positive/u,
    )
    expect(sheet.getByRole('link', { name: 'View 27 reviews in Inbox' })).toHaveAttribute(
      'href',
      expect.stringContaining('/inbox'),
    )
    expect(sheet.queryByText(/0 pending/u)).not.toBeInTheDocument()
    await userEvent.click(
      sheet.getByRole('button', { name: /How we counted.*27 comments assessed/u }),
    )
    expect(await sheet.findByText(/27 of 27 comments assessed/u)).toBeVisible()
    expect(sheet.queryByText(/0 pending/u)).not.toBeInTheDocument()
    await userEvent.click(
      sheet.getByRole('button', { name: /How we counted.*27 comments assessed/u }),
    )
    await userEvent.click(
      sheet.getByRole('button', { name: /Air conditioning.*10 reviews/u }),
    )
    await userEvent.click(
      await sheet.findByRole('button', { name: 'Back to Facilities and equipment' }),
    )
    await waitFor(() =>
      expect(
        sheet.getByRole('button', { name: /Air conditioning.*10 reviews/u }),
      ).toHaveFocus(),
    )
  },
}
export const TopicSheetPartial: Story = {
  args: {
    read: CHECK_IN_ONE_OF_TWELVE,
    input: scenarioInput(CHECK_IN_ONE_OF_TWELVE_SCENARIO),
    initialTarget: { kind: 'topic', topic: 'cleanliness' },
  },
  play: async () => {
    const sheet = await openSheet()
    expect(sheet.queryByText(/Issue group \d/u)).toBeNull()
    expect(sheet.getByText('Not enough reviews yet')).toBeVisible()
    expect(sheet.getByText(/1 of 12 comments assessed.*11 unavailable/u)).toBeVisible()
    expect(sheet.getByRole('link', { name: 'View 1 review in Inbox' })).toBeVisible()
  },
}

export const TopicSheetNoMentions: Story = {
  args: {
    read: CHECK_IN_ONE_OF_TWELVE,
    input: scenarioInput(CHECK_IN_ONE_OF_TWELVE_SCENARIO),
    initialTarget: { kind: 'topic', topic: 'facilities_equipment' },
  },
  parameters: PHONE,
  play: async () => {
    const sheet = await openSheet()
    expect(sheet.queryByText(/Issue group \d/u)).toBeNull()
    expect(sheet.getByText('No assessed reviews mentioned this topic.')).toBeVisible()
    expect(sheet.getByText(/1 of 12 comments assessed.*11 unavailable/u)).toBeVisible()
    expect(sheet.queryByRole('link')).not.toBeInTheDocument()
    expect(sheet.queryByRole('list')).not.toBeInTheDocument()
  },
}

const ROOM: GuestVoiceDetailTarget = {
  kind: 'issue',
  issueId: fixtureId('a', 1),
  sense: 'complaint',
}

/** The sheet's examples open their own Inbox items; no quotation is drawn. */
export const SheetOpen: Story = {
  args: { initialTarget: ROOM },
  play: async () => {
    const sheet = await openSheet()
    const read = checkInDetail(ROOM)
    if (read.status !== 'ready' || read.drawer.kind !== 'issue') throw new Error('ready')
    if (read.drawer.evidence.access !== 'permitted') throw new Error('permitted')
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    if (!dialog) throw new Error('dialog')
    const links = inboxLinks(dialog)
    for (const example of read.drawer.evidence.examples)
      expect(links.some((href) => href.includes(example.inboxItemId))).toBe(true)
    expect(links.join(' ')).not.toMatch(/b0000000-/u)
    expectNoQuotation(sheet)
    await userEvent.keyboard('{Escape}')
    expect(within(document.body).queryByRole('dialog')).not.toBeInTheDocument()
  },
}
export const SheetNoExamples: Story = {
  args: { initialTarget: ROOM, examples: 'none' },
  play: async () => {
    const sheet = await openSheet()
    expect(sheet.getByText(/No examples to show/u)).toBeVisible()
  },
}
export const SheetLoading: Story = {
  args: { initialTarget: ROOM, detailState: 'pending' },
  play: async () => {
    const sheet = await openSheet()
    expect(sheet.queryByRole('link', { name: /Inbox/u })).toBeNull()
    expect(sheet.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}
export const SheetError: Story = {
  args: { initialTarget: ROOM, detailState: 'error' },
  play: async () => {
    const sheet = await openSheet()
    expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

/** A page refresh revalidates the open sheet: it stays mounted and focus stays inside. */
const focusAcrossRefresh: Story['play'] = async () => {
  const sheet = await openSheet()
  const dialog = await within(document.body).findByRole('dialog')
  const heading = sheet.getAllByRole('heading')[0]
  if (!heading) throw new Error('heading')
  heading.setAttribute('tabindex', heading.getAttribute('tabindex') ?? '-1')
  heading.focus()
  window.dispatchEvent(new Event(REFRESH_EVENT))
  await waitFor(() => expect(dialog).toBeInTheDocument())
  // The answered sheet is back: its examples open their Inbox items again.
  await waitFor(() =>
    expect(sheet.queryAllByRole('link', { name: /Inbox/u }).length).toBeGreaterThan(0),
  )
  expect(within(document.body).getByRole('dialog')).toBe(dialog)
  expect(dialog.contains(document.activeElement)).toBe(true)
}
export const SheetRefreshKeepsFocus: Story = {
  args: { initialTarget: ROOM },
  play: focusAcrossRefresh,
}
export const SheetRefreshKeepsFocusPhone: Story = {
  args: { initialTarget: ROOM },
  parameters: PHONE,
  play: focusAcrossRefresh,
}

export const LongManagerRename: Story = {
  args: { read: CHECK_IN_RENAMED, input: CHECK_IN_RENAMED_INPUT },
  parameters: PHONE,
  play: async ({ canvas }) => {
    const label = canvas.getAllByText(/a deliberately long manager label/u)[0]!
    expect(label).toBeVisible()
    // The long label wraps inside the screen instead of running past its edge.
    expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
  },
}

export const MonthKeyboard: Story = {
  parameters: PHONE,
  render: () => (
    <GuestVoiceRatingChart
      months={HAMPTON_READ.ratingTrend.months}
      recentStart={HAMPTON_READ.ratingTrend.recent.startLocalDate}
      tone="positive"
    />
  ),
  play: async ({ canvas }) => {
    const chart = canvas.getByRole('group', { name: /Monthly ratings/u })
    chart.focus()
    await userEvent.keyboard('{Home}{ArrowRight}{End}')
    expect(
      canvas.getByText(/Oct: 1 review with a comment · through Oct 1/u),
    ).toHaveTextContent('5.0 stars')
  },
}
