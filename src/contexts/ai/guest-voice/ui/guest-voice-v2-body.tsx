import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import { lazy, Suspense, useMemo } from 'react'
import type {
  GuestVoiceDetailTarget,
  GuestVoiceFullRead,
  GuestVoicePageRead,
  GuestVoicePeriodPageRead,
  GuestVoiceSeriousReports,
} from '../contracts'
import type { GoogleNumbersView } from '#/contexts/reporting/public-api'
import { seriousAnswer, seriousNoneText } from './guest-voice-check-in-words'
import { GuestVoiceProvider } from './guest-voice-context'
import {
  changeKeyOf,
  countsAnswer,
  GuestVoiceChangeAnnouncer,
  GuestVoiceCoverage,
  isProvisional,
  periodCoverageText,
  type GuestVoiceChange,
} from './guest-voice-coverage'
import { GuestVoiceChanges, supportedChanges } from './guest-voice-changes'
import { GuestVoiceEveryTopic } from './guest-voice-every-topic'
import { GuestVoiceFixFirst } from './guest-voice-fix-first'
import { GuestVoiceGuestsLove } from './guest-voice-guests-love'
import type { GuestVoiceDrawerRead } from './guest-voice-issue-drawer'
import { GuestVoiceNotEnough } from './guest-voice-not-enough'
import type { GuestVoiceRetry } from './guest-voice-reads'
import type { GuestVoiceGoalFacts } from './guest-voice-rating-goal-words'
import { GuestVoiceUrgent } from './guest-voice-urgent'
import { GuestVoiceRatingTrend } from './guest-voice-rating-trend'
import { GuestVoiceEmptyPeriod } from './property-guest-voice-state'
import { windowDates } from './guest-voice-words'
import type { GuestVoiceDetailNavigation } from './use-guest-voice-detail-navigation'

const DetailSheet = lazy(() =>
  import('./guest-voice-issue-drawer').then((module) => ({
    default: module.GuestVoiceIssueDrawer,
  })),
)

/** The URL-backed detail: its target, its read in every state, and how it moves. */
export type GuestVoiceDrawerHost = Readonly<{
  target: GuestVoiceDetailTarget | null
  onTargetChange: (target: GuestVoiceDetailTarget | null) => void
  read: GuestVoiceDrawerRead
  navigation?: GuestVoiceDetailNavigation
}>

export type GuestVoiceV2View = Readonly<{
  /** The current accepted page read, any `coverage-v1` variant. */
  read: GuestVoicePageRead
  drawer?: GuestVoiceDrawerHost
  ratingGoal?: GuestVoiceGoalFacts | null
  googleNumbers?: GoogleNumbersView | null
  /** Manual recheck for a recoverable read (a facts gap, a start past its rechecks). */
  retry?: GuestVoiceRetry
  /**
   * A page or detail refused Inbox search for this property. Hide search and
   * item links until a page read started after the refusal permits them.
   */
  newerSearchRefusal?: boolean
}>

/** A view whose read has a selected period, the only kind this body draws. */
export type GuestVoiceBodyView = GuestVoiceV2View &
  Readonly<{ read: GuestVoicePeriodPageRead }>

export function hasPeriod(read: GuestVoicePageRead): read is GuestVoicePeriodPageRead {
  return 'coverage' in read
}

function seriousOf(read: GuestVoicePeriodPageRead): GuestVoiceSeriousReports | null {
  return 'seriousConcerns' in read ? read.seriousConcerns : null
}

/**
 * The heading a detail may show before it is read: only from the current page read (a
 * concern group's fixed title, an issue's shown title). Never a remembered one.
 */
export function knownTitleFor(
  read: GuestVoicePeriodPageRead,
  target: GuestVoiceDetailTarget | null,
): string | undefined {
  if (target === null) return undefined
  if (target.kind === 'concern') {
    const serious = seriousOf(read)
    const matches = (item: GuestVoiceSeriousReports['items'][number]) =>
      item.issueId === target.issueId && item.urgentReason === target.reason
    return (serious?.items.find(matches) ?? serious?.additionalItems.find(matches))?.title
  }
  if (target.kind !== 'issue' || read.status !== 'ready') return undefined
  const changed = supportedChanges(read).filter((item) => item.polarity === target.sense)
  const cards =
    target.sense === 'praise'
      ? [read.guestsLove, changed]
      : [read.fixFirst, read.watch, changed]
  for (const list of cards) {
    const card = list.find((item) => item.issueId === target.issueId)
    if (card) return card.title.text
  }
  return undefined
}

/** What a full read finds beyond its totals: a changed item is a changed key. */
function findingsOf(read: GuestVoiceFullRead) {
  return [
    read.ratingTrend.verdict,
    read.ratingTrend.reason,
    read.fixFirst,
    read.guestsLove,
    read.watch,
    read.whatChanged,
    read.everyTopic.map((row) => [row.topic, row.assessment]),
    read.staffPraise?.reviewCount ?? null,
    read.sectionTotals,
    read.remainingCounts,
  ]
}

/**
 * The parts of a read the page announces when they change: the coverage, the serious
 * answer, the serious groups, and the answer or findings below. An equal refresh changes
 * no key; a changed finding with equal totals changes its own.
 */
export function guestVoiceChanges(
  read: GuestVoicePeriodPageRead,
): readonly GuestVoiceChange[] {
  const { selected } = read.coverage
  const coverage = `${periodCoverageText(selected)}.`
  const parts: GuestVoiceChange[] = [
    {
      key: `${selected.startLocalDate}|${selected.endLocalDate}|${selected.starOnlyCount}|${coverage}`,
      text: coverage,
    },
  ]
  const serious = seriousOf(read)
  if (serious) {
    const answer = `${
      serious.reviewCount > 0
        ? seriousAnswer(serious)
        : seriousNoneText({ coverage: selected, window: read.window })
    }.`
    parts.push(
      { key: answer, text: answer },
      {
        key: changeKeyOf([serious.items, serious.additionalItems, serious.coverage]),
        text: 'The serious report groups changed.',
      },
    )
  }
  if (read.status === 'ready')
    parts.push({ key: changeKeyOf(findingsOf(read)), text: 'The findings changed.' })
  else {
    const answer = `${countsAnswer(read).answer}.`
    parts.push({
      key: changeKeyOf([read.status, answer, read.latestReviews]),
      text: answer,
    })
  }
  return parts
}

function BodySections({
  read,
  busy,
  retry,
}: Readonly<{ read: GuestVoicePeriodPageRead; busy: boolean; retry?: GuestVoiceRetry }>) {
  const { selected } = read.coverage
  const serious = seriousOf(read)
  // Only a period with no review at all is empty; ratings alone are counts.
  if (selected.liveReviewCount === 0) return <GuestVoiceEmptyPeriod />
  // Serious reports always come first, above a quiet property's latest reviews.
  // Another period is another list: it starts collapsed and fills from its first rows.
  const urgent = serious ? (
    <GuestVoiceUrgent
      key={`urgent:${selected.startLocalDate}:${selected.endLocalDate}`}
      concerns={serious}
      coverage={selected}
    />
  ) : null
  if (read.status !== 'ready')
    return (
      <>
        {urgent}
        <GuestVoiceNotEnough read={read} retry={retry} />
      </>
    )
  const comparisons = supportedChanges(read)
  return (
    <>
      {urgent}
      <div
        className={
          comparisons.length ? 'grid min-w-0 gap-4 @4xl:grid-cols-[3fr_2fr]' : undefined
        }
      >
        {comparisons.length ? <GuestVoiceChanges changes={comparisons} /> : null}
        <GuestVoiceRatingTrend
          key={`${selected.startLocalDate}:${selected.endLocalDate}`}
          trend={read.ratingTrend}
          coverage={selected}
        />
      </div>
      <div inert={busy || undefined}>
        <GuestVoiceFixFirst read={read} />
      </div>
      <div inert={busy || undefined}>
        <GuestVoiceGuestsLove read={read} />
      </div>
      <GuestVoiceEveryTopic
        key={selected.startLocalDate + ':' + selected.endLocalDate}
        rows={read.everyTopic}
        provisional={isProvisional(selected)}
      />
    </>
  )
}

/**
 * The body of a read with a selected period: its coverage line first, outside every
 * disclosure, then what that coverage supports. Counts-only reads never reach the
 * pattern sections. One polite announcement per page; the detail sheet stays mounted
 * whatever its read is doing.
 */
export function GuestVoiceV2Body({
  propertyId,
  businessFamily,
  view,
  busy = false,
}: Readonly<{
  propertyId: string
  view: GuestVoiceBodyView
  businessFamily?: BusinessFamily | null | undefined
  busy?: boolean
}>) {
  const { read, drawer } = view
  const { selected } = read.coverage
  const changes = useMemo(() => guestVoiceChanges(read), [read])
  return (
    <GuestVoiceProvider
      value={{
        propertyId,
        businessFamily,
        window: read.window,
        startLocalDate: selected.startLocalDate,
        endLocalDate: selected.endLocalDate,
        inboxSearchPermitted:
          read.inboxSearch === 'permitted' && view.newerSearchRefusal !== true,
        onOpenDetail: busy || !drawer ? undefined : drawer.onTargetChange,
      }}
    >
      <div className="@container flex flex-col gap-4 md:gap-6" aria-busy={busy}>
        <GuestVoiceChangeAnnouncer parts={changes} />
        {busy ? (
          <p className="text-sm text-muted-foreground">
            Updating this period. Figures shown cover{' '}
            {windowDates(selected.startLocalDate, selected.endLocalDate)}.
          </p>
        ) : null}
        <GuestVoiceCoverage
          coverage={selected}
          comparison={read.status === 'ready' ? read.coverage : undefined}
        />
        <BodySections read={read} busy={busy} retry={view.retry} />
      </div>
      {drawer?.target ? (
        <Suspense fallback={null}>
          <DetailSheet
            target={drawer.target}
            knownTitle={knownTitleFor(read, drawer.target)}
            read={drawer.read}
            onClose={() => drawer.onTargetChange(null)}
            navigation={drawer.navigation}
          />
        </Suspense>
      ) : null}
    </GuestVoiceProvider>
  )
}
