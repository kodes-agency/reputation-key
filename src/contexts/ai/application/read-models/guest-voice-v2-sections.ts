// The sections of the Guest voice 2.0 page, each a plain function of the counted
// reviews: what to fix first, what to watch, what guests love, what changed, and every
// topic. The rules here are the agreed ones (decisions Q1, Q6, Q7): a problem named in
// three or more reviews is ranked by the stars it could be costing; one or two is a
// quiet count; praise is protected; a move is reported only when the engine calls it
// likely. Every figure is `issueStatistics`' (the engine's), so a page cannot print a
// number the engine would not.
//
// One selection pass orders every list by the internal titles the Monday check-in has
// always used. Interactive reads relabel only what that pass selected: their cause and
// topic rows below speak approved labels alone and are ordered by counts and ids, so a
// label can never move a card.
import {
  REVIEW_TOPICS_V3,
  REVIEW_TOPIC_LABELS_V3,
} from '#/shared/analysis/review-topic-taxonomy'
import type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import type {
  ChangedItem,
  FixFirstItem,
  GuestVoiceCauseCount,
  GuestVoiceDisplayLabel,
  GuestVoiceTopicIssueRow,
  GuestsLoveItem,
  IssueStatistics,
  TopicRow,
  WatchItem,
} from '../../guest-voice/contracts'
import {
  senseOf,
  type GuestVoiceIssueGroup,
  type GuestVoiceReview,
  type Sense,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import { objectLabel } from '../../guest-voice/guest-voice-labels.contracts'
import { ratingCountsOf } from '../aspect-review-evidence'
import { causeCounts } from './guest-voice-v2-causes'
import {
  capitalized,
  interactiveCauseRows,
  issueAnswerName,
  issueTitle,
  issueTitles,
  type InteractiveIssueLabel,
} from './guest-voice-v2-titles'
import { lastMentionedLocalDate } from './guest-voice-v2-recency'
import { issueStatistics, type WindowFacts } from './issue-statistics'
import {
  countIssueReviews,
  countTopicReviews,
  issueSenseKey,
  tallyIssues,
  tallyTopics,
  type IssueTally,
} from './guest-voice-v2-tally'

/** A problem is ranked on Fix first from this many reviews; fewer is on the Watch list. */
const FIX_FIRST_MIN_REVIEWS = 3
/** Praise is reported from this many reviews. */
const GUESTS_LOVE_MIN_REVIEWS = 3
/** The lists are a guide, not a table: "Every topic" holds the rest. */
export const MAX_FIX_FIRST = 8
export const MAX_GUESTS_LOVE = 5
export const MAX_WATCH = 12
const MAX_WHAT_CHANGED = 6
/** How many causes a card names. */
export const MAX_CAUSES = 4
/** The Urgent reasons, most severe first, in the order the guide lists them. */
export const URGENT_REASON_SEVERITY = [
  'safety',
  'health',
  'discrimination',
  'legal_threat',
] as const

/** The counted reviews of one read, and what the engine is given to work figures out. */
export type SectionInput = Readonly<{
  windowFacts: WindowFacts
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>
  current: readonly GuestVoiceReview[]
  baseline: readonly GuestVoiceReview[]
}>

export type CountedReviews = Readonly<{
  titles: ReadonlyMap<string, ReadonlyMap<string, string>>
  issues: ReadonlyMap<string, IssueTally>
  precedingIssues: ReadonlyMap<string, number>
}>

export function countReviews(input: SectionInput): CountedReviews {
  const issues = tallyIssues(input.current)
  return {
    titles: new Map(
      (['complaint', 'praise'] as const).map((sense) => [
        sense,
        issueTitles(
          [...issues.values()].filter((t) => t.sense === sense),
          input.groups,
        ),
      ]),
    ),
    issues,
    precedingIssues: countIssueReviews(input.baseline),
  }
}

export function statisticsOfIssue(
  input: SectionInput,
  counted: CountedReviews,
  tally: IssueTally,
): IssueStatistics {
  return issueStatistics(input.windowFacts, {
    stars: tally.stars,
    before: counted.precedingIssues.get(issueSenseKey(tally.groupId, tally.sense)) ?? 0,
  })
}

/** The same normalized cause ordering titles and detail use. */
export function topCauses(tally: IssueTally, limit: number): readonly string[] {
  return causeCounts(tally)
    .slice(0, limit)
    .map(({ cause }) => capitalized(cause))
}

function byIssueIdThen(left: string, right: string): number {
  return left.localeCompare(right)
}

/** Urgent first, then the most stars at stake, then the most reviews, then a stable order. */
function byFixFirstOrder(left: FixFirstItem, right: FixFirstItem): number {
  return (
    Number(right.urgentReason !== null) - Number(left.urgentReason !== null) ||
    (right.statistics.upTo ?? 0) - (left.statistics.upTo ?? 0) ||
    right.statistics.reviewCount - left.statistics.reviewCount ||
    byIssueIdThen(left.issueId, right.issueId)
  )
}

/** Two reviews before one; equal counts by internal title, so a display label never reorders. */
function byWatchOrder(left: WatchItem, right: WatchItem): number {
  return (
    right.reviewCount - left.reviewCount ||
    left.title.localeCompare(right.title) ||
    byIssueIdThen(left.issueId, right.issueId)
  )
}

function byGuestsLoveOrder(left: GuestsLoveItem, right: GuestsLoveItem): number {
  return (
    right.statistics.reviewCount - left.statistics.reviewCount ||
    byIssueIdThen(left.issueId, right.issueId)
  )
}

/** Bad news first: a problem rising, praise falling, then a problem falling, praise rising. */
function newsRank(item: ChangedItem): number {
  if (item.polarity === 'complaint') return item.change === 'rising' ? 0 : 2
  return item.change === 'falling' ? 1 : 3
}

function byNewsOrder(left: ChangedItem, right: ChangedItem): number {
  return (
    newsRank(left) - newsRank(right) ||
    right.statistics.reviewCount - left.statistics.reviewCount ||
    byIssueIdThen(left.issueId, right.issueId)
  )
}

/** The most severe Urgent reason among reviews, in the order the guide lists them. */
export function mostSevereUrgentReason(
  reviews: readonly GuestVoiceReview[],
): FixFirstItem['urgentReason'] {
  for (const reason of URGENT_REASON_SEVERITY) {
    if (reviews.some((review) => review.urgentReason === reason)) return reason
  }
  return null
}

function presentation(
  counted: CountedReviews,
  tally: IssueTally,
  group: GuestVoiceIssueGroup,
) {
  const titles = counted.titles.get(tally.sense)
  return {
    title: titles?.get(group.id) ?? issueTitle(group),
    answerName: issueAnswerName(group, tally),
    lastMentionedLocalDate: lastMentionedLocalDate(tally.reviews) ?? '',
  }
}

/**
 * Every visible issue in the order the Monday check-in ranks it, before any limit and
 * before any display label. Hidden issues are left out. `whatChanged` holds the likely
 * moves the engine found, at most six; a reader that cannot support a change shows none.
 */
export type GuestVoiceSelection = Readonly<{
  fixFirst: readonly FixFirstItem[]
  guestsLove: readonly GuestsLoveItem[]
  watch: readonly WatchItem[]
  whatChanged: readonly ChangedItem[]
}>

/** One pass over the counted issues: each visible issue's figures are worked out once. */
export function selectSections(
  input: SectionInput,
  counted: CountedReviews,
): GuestVoiceSelection {
  const fixFirst: FixFirstItem[] = []
  const guestsLove: GuestsLoveItem[] = []
  const watch: WatchItem[] = []
  const whatChanged: ChangedItem[] = []
  for (const tally of counted.issues.values()) {
    const group = input.groups.get(tally.groupId)
    if (group === undefined || group.hidden) continue
    const statistics = statisticsOfIssue(input, counted, tally)
    const shown = {
      issueId: group.id,
      ...presentation(counted, tally, group),
      topic: group.topic,
    }
    const reviews = tally.reviews.length
    if (tally.sense === 'complaint' && reviews >= FIX_FIRST_MIN_REVIEWS) {
      fixFirst.push({
        ...shown,
        causes: topCauses(tally, MAX_CAUSES),
        urgentReason: mostSevereUrgentReason(tally.reviews),
        statistics,
      })
    } else if (tally.sense === 'complaint') {
      watch.push({ ...shown, reviewCount: reviews === 1 ? 1 : 2 })
    } else if (reviews >= GUESTS_LOVE_MIN_REVIEWS) {
      guestsLove.push({ ...shown, statistics })
    }
    const { change } = statistics
    if (
      statistics.evidenceLevel === 'likely' &&
      (change === 'rising' || change === 'falling')
    ) {
      whatChanged.push({
        ...shown,
        change,
        evidenceLevel: 'likely',
        statistics,
        polarity: tally.sense,
      })
    }
  }
  return {
    fixFirst: fixFirst.sort(byFixFirstOrder),
    guestsLove: guestsLove.sort(byGuestsLoveOrder),
    watch: watch.sort(byWatchOrder),
    whatChanged: whatChanged.sort(byNewsOrder).slice(0, MAX_WHAT_CHANGED),
  }
}

/**
 * What the reviews of one issue say went wrong or right, under approved labels only
 * (`interactiveCauseRows`). A card shows the first four and a detail all of them, so a
 * card's rows are always the first rows of its detail.
 */
export function issueCauseRows(
  context: Readonly<{ counted: CountedReviews }>,
  issueId: string,
  sense: Sense,
  topic: ReviewTopicV3,
  limit = MAX_CAUSES,
): readonly GuestVoiceCauseCount[] {
  const tally = context.counted.issues.get(issueSenseKey(issueId, sense))
  return tally === undefined ? [] : interactiveCauseRows(tally, topic, limit)
}

/** Never an issue id (ids are UUIDs): the stand-in for mentions no named issue holds. */
const UNASSIGNED_ISSUE = ''

/**
 * The reviews that name a topic in one sense through no known or no nameable issue,
 * shaped as one issue's tally so they obey the same cause rule as every issue.
 */
function unassignedTally(
  input: SectionInput,
  topic: ReviewTopicV3,
  sense: Sense,
  unnamed: ReadonlySet<string>,
): IssueTally | null {
  const reviews: GuestVoiceReview[] = []
  for (const review of input.current) {
    const mentions = review.mentions.flatMap((m) =>
      m.topic === topic &&
      senseOf(m.polarity) === sense &&
      (m.issueGroupId === null ||
        !input.groups.has(m.issueGroupId) ||
        unnamed.has(m.issueGroupId))
        ? [{ ...m, issueGroupId: UNASSIGNED_ISSUE }]
        : [],
    )
    if (mentions.length > 0) reviews.push({ ...review, mentions })
  }
  return reviews.length === 0
    ? null
    : { groupId: UNASSIGNED_ISSUE, sense, reviews, stars: ratingCountsOf(reviews) }
}

/**
 * A topic's issues in one sense for its detail: each issue's name (never a cause), its
 * distinct reviews and its cause rows, the most supported issue first. Hidden issues are
 * included. Mentions without a known issue, or of an issue with neither a manager's name
 * nor a reviewed object word (only a running number would tell it apart), form one row
 * under the fixed topic label, always last.
 */
export function topicIssueRows(
  context: Readonly<{
    sections: SectionInput
    counted: CountedReviews
    issueLabels: ReadonlyMap<string, InteractiveIssueLabel>
  }>,
  topic: ReviewTopicV3,
  sense: Sense,
): readonly GuestVoiceTopicIssueRow[] {
  const fixed: GuestVoiceDisplayLabel = {
    text: REVIEW_TOPIC_LABELS_V3[topic],
    source: 'automatic',
  }
  const rows: GuestVoiceTopicIssueRow[] = []
  const unnamed = new Set<string>()
  for (const tally of context.counted.issues.values()) {
    const group = context.sections.groups.get(tally.groupId)
    if (tally.sense !== sense || group?.topic !== topic) continue
    const name = context.issueLabels.get(issueSenseKey(group.id, sense))?.name
    if (name?.source !== 'manager' && objectLabel(topic, group.canonicalThing) === null) {
      unnamed.add(group.id)
      continue
    }
    rows.push({
      issueId: group.id,
      name: name ?? fixed,
      reviewCount: tally.reviews.length,
      causeRows: interactiveCauseRows(tally, topic),
    })
  }
  rows.sort(
    (left, right) =>
      right.reviewCount - left.reviewCount ||
      byIssueIdThen(left.issueId ?? '', right.issueId ?? ''),
  )
  const unassigned = unassignedTally(context.sections, topic, sense, unnamed)
  if (unassigned === null) return rows
  const row: GuestVoiceTopicIssueRow = {
    issueId: null,
    name: fixed,
    reviewCount: unassigned.reviews.length,
    causeRows: interactiveCauseRows(unassigned, topic),
  }
  return [...rows, row]
}

/** All topics, lowest assessed happy share first; unjudged last, taxonomy order breaks ties. */
export function everyTopicRows(input: SectionInput): readonly TopicRow[] {
  const topics = tallyTopics(input.current)
  const preceding = countTopicReviews(input.baseline)
  const order = new Map<ReviewTopicV3, number>(
    REVIEW_TOPICS_V3.map((topic, index) => [topic, index]),
  )
  return REVIEW_TOPICS_V3.map(
    (topic) =>
      topics.get(topic) ?? {
        topic,
        praise: 0,
        complaint: 0,
        neutral: 0,
        stars: [0, 0, 0, 0, 0] as const,
        assessment: {
          status: 'unjudged' as const,
          mentionedReviewCount: 0,
          happyReviewCount: 0,
          mixedReviewCount: 0,
          unhappyReviewCount: 0,
          neutralOnlyReviewCount: 0,
          happyShare: null,
        },
      },
  )
    .map((tally) => ({
      assessment: tally.assessment,
      topic: tally.topic,
      praiseReviews: tally.praise,
      complaintReviews: tally.complaint,
      neutralReviews: tally.neutral,
      statistics: issueStatistics(input.windowFacts, {
        stars: tally.stars,
        before: preceding.get(tally.topic) ?? 0,
      }),
    }))
    .sort(
      (left, right) =>
        ['needs_attention', 'mixed', 'doing_well', 'great', 'unjudged'].indexOf(
          left.assessment.status,
        ) -
          ['needs_attention', 'mixed', 'doing_well', 'great', 'unjudged'].indexOf(
            right.assessment.status,
          ) ||
        (left.assessment.happyShare ?? 1) - (right.assessment.happyShare ?? 1) ||
        (order.get(left.topic) ?? 0) - (order.get(right.topic) ?? 0),
    )
}
