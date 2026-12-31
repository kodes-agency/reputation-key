// The detail rules of a `coverage-v1` answer, after its schema: a ready drawer answers
// the dates and exact target that asked; an issue or topic opens only where the page
// draws patterns; names, cause rows, history months and support stay within the
// selection; a permitted search covers this target in the selected dates alone, and a
// refusal said at the top leaves no permitted evidence below it.
//
// Browser-safe and pure.
import {
  REVIEW_TOPIC_LABELS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import type { GuestVoiceCoverage, PeriodCoverage } from '../domain/guest-voice-coverage'
import type {
  GuestVoiceConcernDetail,
  GuestVoiceDetailEvidence,
  GuestVoiceDetailExpectation,
  GuestVoiceDetailResult,
  GuestVoiceDetailTarget,
  GuestVoiceDrawer,
  GuestVoiceIssueDetail,
  GuestVoiceTopicDetail,
  GuestVoiceTopicIssueRow,
} from './contracts'
import {
  causeRowsHold,
  coverageRefusal,
  isIssueName,
  linkedRefusal,
  malformed,
  mismatch,
  supportMonthsHold,
  within,
  type Refusal,
} from './guest-voice-interactive-rules.contracts'
import { distinct, isConcernTitle } from './guest-voice-interactive-schema.contracts'
import type { Sense } from './guest-voice-v2-facts.contracts'

/** An issue or topic opens only where the page draws patterns. */
function showsPatterns(coverage: GuestVoiceCoverage): boolean {
  const { breakdown } = coverage.selected
  return (
    coverage.annual.status === 'qualified' &&
    breakdown.status === 'known' &&
    breakdown.analysedTextReviewCount > 0
  )
}

function sameTarget(drawer: GuestVoiceDrawer, target: GuestVoiceDetailTarget): boolean {
  switch (drawer.kind) {
    case 'issue':
      return (
        target.kind === 'issue' &&
        drawer.issueId === target.issueId &&
        drawer.sense === target.sense
      )
    case 'concern':
      return (
        target.kind === 'concern' &&
        drawer.target.issueId === target.issueId &&
        drawer.target.reason === target.reason &&
        drawer.target.openOnly === target.openOnly
      )
    case 'topic':
      return target.kind === 'topic' && drawer.topic === target.topic
  }
}

type SearchScope = Readonly<{ issueId: string | null; senses: readonly (Sense | null)[] }>

/** Permitted links lie in the selected dates; the search is for this target's dates. */
function evidenceRefusal(
  evidence: GuestVoiceDetailEvidence,
  selected: PeriodCoverage,
  scope: SearchScope,
): Refusal | null {
  if (evidence.access === 'refused') return null
  const { search, examples } = evidence
  const searched =
    search.startLocalDate === selected.startLocalDate &&
    search.endLocalDate === selected.endLocalDate &&
    search.issueId === scope.issueId &&
    scope.senses.includes(search.sense)
  if (!searched) return malformed('search scope')
  return distinct(examples.map((example) => example.inboxItemId)) &&
    examples.every((example) => within(example.localDate, selected))
    ? null
    : malformed('examples')
}

/** Twelve calendar months to the selected end, or the selected window alone. */
function historyRefusal(drawer: GuestVoiceIssueDetail): Refusal | null {
  const months = drawer.twelveMonthSeries
  const { selected } = drawer.coverage
  const first = months[0]
  const twelve = drawer.historyCoverage === 'twelve_months'
  if (first === undefined) return malformed('history')
  if (twelve && (months.length !== 12 || first.partialStart)) return malformed('history')
  const start = twelve ? first.startLocalDate : selected.startLocalDate
  return supportMonthsHold(months, {
    startLocalDate: start,
    endLocalDate: selected.endLocalDate,
  })
    ? null
    : malformed('history')
}

function issueRefusal(drawer: GuestVoiceIssueDetail): Refusal | null {
  const { selected } = drawer.coverage
  const comparison = drawer.commentComparison
  if (!showsPatterns(drawer.coverage)) return malformed('patterns')
  if (!isIssueName(drawer.topic, drawer.definition)) return malformed('definition')
  if (!within(drawer.lastMentionedLocalDate, selected)) return malformed('dates')
  if (
    !causeRowsHold(
      drawer.causeRows,
      drawer.topic,
      drawer.sense,
      drawer.statistics.reviewCount,
    )
  )
    return malformed('cause rows')
  if (
    (comparison.mentionedCount === 0) !== (comparison.mentionedAverage === null) ||
    (comparison.otherCount === 0) !== (comparison.othersAverage === null)
  )
    return malformed('comment comparison')
  return (
    linkedRefusal(drawer.linkedConcerns, selected) ??
    historyRefusal(drawer) ??
    evidenceRefusal(drawer.evidence, selected, {
      issueId: drawer.issueId,
      senses: [drawer.sense],
    })
  )
}

function concernRefusal(drawer: GuestVoiceConcernDetail): Refusal | null {
  const { selected } = drawer.coverage
  const { issueId, reason } = drawer.target
  const named = issueId !== null || (drawer.topic === null && drawer.issueName === null)
  if (!named || !isConcernTitle(drawer.title, reason)) return malformed('concern label')
  if (!within(drawer.lastReportedLocalDate, selected)) return malformed('dates')
  // Every member is one assessed comment of the selection: with a known breakdown the
  // months hold them all; with an unknown one they may hold fewer.
  const support = drawer.monthlySeries.reduce((sum, month) => sum + month.reviewCount, 0)
  const counted =
    selected.breakdown.status === 'known'
      ? support === drawer.reviewCount
      : support <= drawer.reviewCount
  if (!counted || !supportMonthsHold(drawer.monthlySeries, selected))
    return malformed('monthly support')
  return evidenceRefusal(drawer.evidence, selected, {
    issueId,
    senses: issueId === null ? [null] : ['complaint', null],
  })
}

function topicRowsHold(
  rows: readonly GuestVoiceTopicIssueRow[],
  topic: ReviewTopicV3,
  sense: Sense,
): boolean {
  const fixed = REVIEW_TOPIC_LABELS_V3[topic]
  return (
    distinct(rows.map((row) => row.issueId ?? '')) &&
    rows.every(
      (row) =>
        (row.issueId !== null ||
          (row.name.text === fixed && row.name.source === 'automatic')) &&
        causeRowsHold(row.causeRows, topic, sense, row.reviewCount),
    )
  )
}

function topicRefusal(drawer: GuestVoiceTopicDetail): Refusal | null {
  if (!showsPatterns(drawer.coverage)) return malformed('patterns')
  const rowsHold =
    topicRowsHold(drawer.likedCauses, drawer.topic, 'praise') &&
    topicRowsHold(drawer.dislikedCauses, drawer.topic, 'complaint')
  return rowsHold
    ? linkedRefusal(drawer.linkedConcerns, drawer.coverage.selected)
    : malformed('topic rows')
}

/** Why a schema-valid detail cannot answer these dates and this target, or null. */
export function detailRefusal(
  read: GuestVoiceDetailResult,
  expected: GuestVoiceDetailExpectation,
): Refusal | null {
  if (read.status !== 'ready') return null
  const { drawer } = read
  const { selected } = drawer.coverage
  if (
    selected.startLocalDate !== expected.startLocalDate ||
    selected.endLocalDate !== expected.endLocalDate
  )
    return mismatch('dates')
  if (!sameTarget(drawer, expected.target)) return mismatch('target')
  if (
    drawer.reviewSet &&
    (read.inboxSearch === 'denied' ||
      (drawer.kind !== 'topic' && drawer.evidence.access === 'refused'))
  )
    return malformed('search refused')
  // A refusal said at the top holds for the drawer's own evidence too.
  if (
    read.inboxSearch === 'denied' &&
    drawer.kind !== 'topic' &&
    drawer.evidence.access !== 'refused'
  )
    return malformed('search refused')
  const coverage = coverageRefusal(drawer.coverage, null)
  if (coverage !== null) return coverage
  switch (drawer.kind) {
    case 'issue':
      return issueRefusal(drawer)
    case 'concern':
      return concernRefusal(drawer)
    case 'topic':
      return topicRefusal(drawer)
  }
}
