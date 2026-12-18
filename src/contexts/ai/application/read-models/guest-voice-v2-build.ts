// Guest voice 2.0, worked out: the reviews that have a current v3 analysis in a window
// (and in the 12 months before it) become the page of the agreed design. A pure function
// of what the store read and what Review counted: it decides what is ranked, what is only
// watched, what guests love and what moved. It reads no text and calls no model.
//
// Two readers share one selection. The Monday check-in (`assembleGuestVoiceV2`) keeps its
// read field for field. Interactive reads (`projectGuestVoiceClaims`) take the same
// ordered lists, cut them to the same limits and only then put on approved labels and
// cause rows: a title changed before sorting reordered a tied Watch list and with it a
// Monday decision. Interactive claims carry no review ids, quotes or guest words, state a
// serious report only through its concern group, and claim no change unless both the
// selected dates and the year before them were fully assessed.
import type {
  ChangedItem,
  FixFirstItem,
  GuestVoiceChangedCard,
  GuestVoiceDisplayLabel,
  GuestVoiceFixFirstCard,
  GuestVoiceFullRead,
  GuestVoiceInboxSearch,
  GuestVoiceIssueCard,
  GuestVoiceSeriousReports,
  GuestVoiceV2Ready,
  GuestVoiceWatchCard,
  GuestVoiceWindowContext,
  GuestsLoveItem,
  WatchItem,
  Window,
} from '../../guest-voice/contracts'
import type { AiTrendPopulationReview } from '#/contexts/reputation/public-api'
import { buildRatingTrend } from './guest-voice-v2-rating-trend'
import {
  concernCoverage,
  concernIssueName,
  concernSummary,
  groupSeriousConcerns,
  seriousConcerns,
  seriousReports,
  type ConcernGroup,
} from './guest-voice-v2-concerns'
import { GUEST_VOICE_STATISTICS_VERSION } from '../../domain/guest-voice-statistics'
import {
  isFullyAssessed,
  type GuestVoiceCoverage,
} from '../../domain/guest-voice-coverage'
import { REVIEW_ANALYSIS_V3_VERSIONS } from '#/shared/analysis/review-analysis-v3'
import {
  REVIEW_TOPIC_LABELS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import type { WindowPopulation } from '../../guest-voice/guest-voice-v2-join.server'
import { GUEST_VOICE_REASON_LABELS } from '../../guest-voice/guest-voice-labels.contracts'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceReview,
  Sense,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import { inShortLines, interactiveInShortLines } from './guest-voice-v2-in-short'
import {
  MAX_FIX_FIRST,
  MAX_GUESTS_LOVE,
  MAX_WATCH,
  countReviews,
  everyTopicRows,
  issueCauseRows,
  selectSections,
  type CountedReviews,
  type GuestVoiceSelection,
  type SectionInput,
} from './guest-voice-v2-sections'
import { issueSenseKey } from './guest-voice-v2-tally'
import {
  interactiveConcernLabels,
  interactiveIssueLabels,
  type InteractiveIssueLabel,
} from './guest-voice-v2-titles'
import { concernReasonsByIssue, urgentSection } from './guest-voice-v2-urgent'

export type GuestVoiceBuildInput = Readonly<{
  propertyId: string
  window: Window
  startLocalDate: string
  endLocalDate: string
  /** Reviews are still being analysed, so a figure may move and no change is claimed. */
  /** A review with text in the shown window still waits for its analysis. */
  windowProvisional: boolean
  /** The window or the period before it still waits, so no change can be claimed. */
  comparisonProvisional: boolean
  currentPopulation: readonly AiTrendPopulationReview[]
  population: WindowPopulation
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>
  /** The reviews of the window with a current analysis. */
  current: readonly GuestVoiceReview[]
  /** The same for the 12 months before the window, which a change is measured against. */
  baseline: readonly GuestVoiceReview[]
}>

export type GuestVoiceBuild = Readonly<{
  read: GuestVoiceV2Ready
}>

export function sectionInput(input: GuestVoiceBuildInput): SectionInput {
  const allReviews = input.population.stars.reduce((sum, count) => sum + count, 0)
  return {
    groups: input.groups,
    current: input.current,
    baseline: input.baseline,
    windowFacts: {
      textReviews: input.current.length,
      allReviews,
      stars: input.population.stars,
      // A change is judged against the 12 months before the window; while any review is
      // still being analysed those months are not whole, so the engine has nothing to
      // compare with and says it does not know.
      baselineReviews: input.comparisonProvisional ? 0 : input.baseline.length,
    },
  }
}

export function guestVoiceWindowContext(
  build: GuestVoiceBuildInput,
): GuestVoiceWindowContext {
  return {
    window: build.window,
    startLocalDate: build.startLocalDate,
    endLocalDate: build.endLocalDate,
    dataThroughLocalDate: build.endLocalDate,
    windowProvisional: build.windowProvisional,
    comparisonProvisional: build.comparisonProvisional,
    basis: {
      textReviewCount: build.population.textReviews,
      starOnlyCount:
        build.population.stars.reduce((sum, count) => sum + count, 0) -
        build.population.textReviews,
      analysedTextReviewCount: build.current.length,
    },
  }
}

/** Reviews that praise a team member by name: one neutral line, never a name or a count per person. */
function staffPraiseCount(reviews: readonly GuestVoiceReview[]): number {
  return reviews.filter((review) =>
    review.mentions.some(
      (mention) =>
        mention.polarity === 'positive' && mention.namesPerson === 'team_member',
    ),
  ).length
}

function inboxSearchHref(
  build: Pick<GuestVoiceBuildInput, 'propertyId' | 'startLocalDate' | 'endLocalDate'>,
): string {
  return `/inbox?propertyId=${build.propertyId}&since=${build.startLocalDate}&until=${build.endLocalDate}`
}

/** The staff-praise Inbox search, for a reader who may search; null for any other. */
export function staffPraiseHref(
  build: Pick<GuestVoiceBuildInput, 'propertyId' | 'startLocalDate' | 'endLocalDate'>,
  inboxSearch: GuestVoiceInboxSearch,
): string | null {
  return inboxSearch === 'permitted' ? inboxSearchHref(build) : null
}

/** What both readers rank from: the counts, the one selection pass and the concern groups. */
type Selected = Pick<
  GuestVoiceClaimsContext,
  'sections' | 'counted' | 'selection' | 'concerns'
>

function select(input: GuestVoiceBuildInput): Selected {
  const sections = sectionInput(input)
  const counted = countReviews(sections)
  return {
    sections,
    counted,
    selection: selectSections(sections, counted),
    concerns: groupSeriousConcerns(
      input.current,
      input.groups,
      counted.titles.get('complaint'),
    ),
  }
}

function limited(selection: GuestVoiceSelection) {
  return {
    fixFirst: selection.fixFirst.slice(0, MAX_FIX_FIRST),
    guestsLove: selection.guestsLove.slice(0, MAX_GUESTS_LOVE),
    watch: selection.watch.slice(0, MAX_WATCH),
  }
}

function sectionCounts(selection: GuestVoiceSelection) {
  return {
    sectionTotals: {
      fixFirst: selection.fixFirst.length,
      guestsLove: selection.guestsLove.length,
      watch: selection.watch.length,
    },
    remainingCounts: {
      fixFirst: Math.max(0, selection.fixFirst.length - MAX_FIX_FIRST),
      guestsLove: Math.max(0, selection.guestsLove.length - MAX_GUESTS_LOVE),
      watch: Math.max(0, selection.watch.length - MAX_WATCH),
    },
  }
}

/** The Monday check-in's read, as it has always been sent. */
export function assembleGuestVoiceV2(input: GuestVoiceBuildInput): GuestVoiceBuild {
  const { sections, counted, selection, concerns } = select(input)
  const { fixFirst, guestsLove, watch } = limited(selection)
  const whatChanged = input.comparisonProvisional ? [] : selection.whatChanged
  const urgent = urgentSection(sections, counted, concerns)
  const staffReviews = staffPraiseCount(input.current)
  const read: GuestVoiceV2Ready = {
    status: 'ready',
    checkInVersion: 'guest-voice-check-in-v1',
    ratingTrend: buildRatingTrend(input.currentPopulation, input, {
      selectedPeriodComplete: !input.windowProvisional,
    }),
    seriousConcerns: seriousConcerns(concerns, input.windowProvisional),
    ...sectionCounts(selection),
    readModelVersion: REVIEW_ANALYSIS_V3_VERSIONS.guestVoiceReadModel,
    statisticsVersion: GUEST_VOICE_STATISTICS_VERSION,
    ...guestVoiceWindowContext(input),
    inShort: inShortLines({ fixFirst, guestsLove, whatChanged }, input.groups),
    urgent: urgent.items,
    ...(urgent.otherCount === 0 ? {} : { urgentOtherCount: urgent.otherCount }),
    fixFirst,
    guestsLove,
    staffPraise:
      staffReviews === 0
        ? null
        : { reviewCount: staffReviews, inboxHref: inboxSearchHref(input) },
    watch,
    whatChanged,
    everyTopic: everyTopicRows(sections),
  }
  return { read }
}

/** What an interactive read is built from: coverage's interactive period, or its part. */
export type GuestVoiceClaimsPeriod = Readonly<{
  build: GuestVoiceBuildInput
  coverage: GuestVoiceCoverage
}>

/**
 * The selection and the labels of one interactive read, for the page and every detail
 * of it: labels and concern titles cover the complete set (hidden issues and collapsed
 * groups included), so a drawer names a target exactly as the page does.
 */
export type GuestVoiceClaimsContext = Readonly<{
  /** Comparison-gated: without support the engine is given no baseline. */
  sections: SectionInput
  counted: CountedReviews
  selection: GuestVoiceSelection
  concerns: readonly ConcernGroup[]
  /** Keyed by `issueSenseKey`. */
  issueLabels: ReadonlyMap<string, InteractiveIssueLabel>
  /** Keyed by concern key: the fixed reason, told apart across every group. */
  concernTitles: ReadonlyMap<string, string>
  /** Both periods fully assessed with comments: only then is a change stated. */
  comparisonSupported: boolean
}>

export function guestVoiceClaimsContext(
  period: GuestVoiceClaimsPeriod,
): GuestVoiceClaimsContext {
  const { build, coverage } = period
  const comparisonSupported =
    coverage.comparisonSupport.status === 'supported' && !build.comparisonProvisional
  // Without support the engine gets no baseline, so every change it reports, on cards
  // and topics alike, is 'unknown' and no move is selected.
  const selected = select({ ...build, comparisonProvisional: !comparisonSupported })
  return {
    ...selected,
    issueLabels: interactiveIssueLabels(selected.counted.issues.values(), build.groups),
    concernTitles: interactiveConcernLabels(selected.concerns.map(({ item }) => item)),
    comparisonSupported,
  }
}

function labelOf(
  context: GuestVoiceClaimsContext,
  issueId: string,
  sense: Sense,
  topic: ReviewTopicV3,
): InteractiveIssueLabel {
  const found = context.issueLabels.get(issueSenseKey(issueId, sense))
  if (found !== undefined) return found
  const fixed: GuestVoiceDisplayLabel = {
    text: REVIEW_TOPIC_LABELS_V3[topic],
    source: 'automatic',
  }
  return { title: fixed, name: fixed }
}

function issueCard(
  context: GuestVoiceClaimsContext,
  item: FixFirstItem | GuestsLoveItem,
  sense: Sense,
): GuestVoiceIssueCard {
  return {
    issueId: item.issueId,
    topic: item.topic,
    answerName: REVIEW_TOPIC_LABELS_V3[item.topic],
    title: labelOf(context, item.issueId, sense, item.topic).title,
    lastMentionedLocalDate: item.lastMentionedLocalDate,
    statistics: item.statistics,
    causeRows: issueCauseRows(context, item.issueId, sense, item.topic),
  }
}

function watchCard(
  context: GuestVoiceClaimsContext,
  item: WatchItem,
): GuestVoiceWatchCard {
  return {
    issueId: item.issueId,
    topic: item.topic,
    answerName: REVIEW_TOPIC_LABELS_V3[item.topic],
    title: labelOf(context, item.issueId, 'complaint', item.topic).title,
    lastMentionedLocalDate: item.lastMentionedLocalDate,
    reviewCount: item.reviewCount,
  }
}

function changedCard(
  context: GuestVoiceClaimsContext,
  item: ChangedItem,
): GuestVoiceChangedCard {
  return {
    issueId: item.issueId,
    topic: item.topic,
    answerName: REVIEW_TOPIC_LABELS_V3[item.topic],
    title: labelOf(context, item.issueId, item.polarity, item.topic).title,
    lastMentionedLocalDate: item.lastMentionedLocalDate,
    change: item.change,
    evidenceLevel: 'likely',
    statistics: item.statistics,
    polarity: item.polarity,
  }
}

/** Every serious-report group of the read, named by its reason and its issue. */
export function projectSeriousReports(
  period: GuestVoiceClaimsPeriod,
  context: GuestVoiceClaimsContext = guestVoiceClaimsContext(period),
): GuestVoiceSeriousReports {
  return seriousReports(
    context.concerns.map((group) =>
      concernSummary(
        group,
        context.concernTitles.get(group.item.key) ??
          GUEST_VOICE_REASON_LABELS[group.item.urgentReason],
        concernIssueName(context, group.item),
      ),
    ),
    concernCoverage(period.coverage.selected),
  )
}

/** The claims of a full interactive page; the reader adds its marker, coverage and access. */
export type GuestVoiceClaims = Pick<
  GuestVoiceFullRead,
  | 'ratingTrend'
  | 'seriousConcerns'
  | 'sectionTotals'
  | 'remainingCounts'
  | 'inShort'
  | 'fixFirst'
  | 'guestsLove'
  | 'staffPraise'
  | 'watch'
  | 'whatChanged'
  | 'everyTopic'
>

export function projectGuestVoiceClaims(
  period: GuestVoiceClaimsPeriod,
  options: Readonly<{
    /** The reader's current Inbox search decision; absent is a refusal. */
    inboxSearch?: GuestVoiceInboxSearch
    context?: GuestVoiceClaimsContext
  }> = {},
): GuestVoiceClaims {
  const context = options.context ?? guestVoiceClaimsContext(period)
  const { build, coverage } = period
  const shown = limited(context.selection)
  const reasons = concernReasonsByIssue(context.concerns)
  const fixFirst: readonly GuestVoiceFixFirstCard[] = shown.fixFirst.map((item) => ({
    ...issueCard(context, item, 'complaint'),
    urgentReason: reasons.get(item.issueId) ?? null,
  }))
  const guestsLove = shown.guestsLove.map((item) => issueCard(context, item, 'praise'))
  const whatChanged = context.comparisonSupported
    ? context.selection.whatChanged.map((item) => changedCard(context, item))
    : []
  const staffReviews = staffPraiseCount(build.current)
  return {
    ratingTrend: buildRatingTrend(build.currentPopulation, build, {
      selectedPeriodComplete: isFullyAssessed(coverage.selected),
    }),
    seriousConcerns: projectSeriousReports(period, context),
    ...sectionCounts(context.selection),
    inShort: interactiveInShortLines(
      { fixFirst, guestsLove, whatChanged },
      context.issueLabels,
      context.comparisonSupported,
    ),
    fixFirst,
    guestsLove,
    staffPraise:
      staffReviews === 0
        ? null
        : {
            reviewCount: staffReviews,
            inboxHref: staffPraiseHref(build, options.inboxSearch ?? 'denied'),
          },
    watch: shown.watch.map((item) => watchCard(context, item)),
    whatChanged,
    everyTopic: everyTopicRows(context.sections),
  }
}
