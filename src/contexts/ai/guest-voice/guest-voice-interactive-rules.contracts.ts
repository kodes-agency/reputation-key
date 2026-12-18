// The rules every `coverage-v1` answer keeps across its fields, shared by the page and
// detail rules: the selected dates span a window, the comparison year and its support
// follow from the selection, months tile their dates without a gap, and cause rows and
// names come from the tables of their own topic. A rule that fails names itself, never
// a value.
//
// Browser-safe and pure: the wire types, the fixed labels and the domain coverage.
import {
  REVIEW_TOPIC_LABELS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import {
  PATTERN_MIN_TEXT_REVIEWS,
  comparisonSupport,
  hasPendingWork,
  isFullyAssessed,
  type AnnualEligibility,
  type GuestVoiceCoverage,
  type PeriodCoverage,
} from '../domain/guest-voice-coverage'
import type {
  GuestVoiceCauseCount,
  GuestVoiceCheckProblem,
  GuestVoiceConcernCoverage,
  GuestVoiceConcernSummary,
  GuestVoiceSupportMonth,
  GuestVoiceWindow,
} from './contracts'
import {
  WINDOW_DAYS,
  WINDOWS,
  distinct,
} from './guest-voice-interactive-schema.contracts'
import {
  GUEST_VOICE_CAUSE_LABELS,
  GUEST_VOICE_OBJECT_LABELS,
  GUEST_VOICE_OTHER_DETAILS_LABEL,
  sentenceCase,
} from './guest-voice-labels.contracts'
import type { Sense } from './guest-voice-v2-facts.contracts'
import { addDays } from './local-date.contracts'

/** The comparison year: the 365 days before the selected start. */
const COMPARISON_DAYS = 365

/** Why an answer is refused: its class and the rule or schema position, never a value. */
export type Refusal = Readonly<{ problem: GuestVoiceCheckProblem; rule: string }>

export const malformed = (rule: string): Refusal => ({ problem: 'malformed', rule })
export const mismatch = (rule: string): Refusal => ({ problem: 'mismatch', rule })

export type Dates = Readonly<{ startLocalDate: string; endLocalDate: string }>

export function within(day: string, dates: Dates): boolean {
  return day >= dates.startLocalDate && day <= dates.endLocalDate
}

function spansWindow(period: Dates, window: GuestVoiceWindow): boolean {
  return (
    addDays(period.endLocalDate, -(WINDOW_DAYS[window] - 1)) === period.startLocalDate
  )
}

/** Equal plain answer values (records, lists and primitives), whatever their key order. */
export function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (typeof left !== 'object' || typeof right !== 'object') return false
  if (left === null || right === null || Array.isArray(left) !== Array.isArray(right))
    return false
  const leftRecord = left as Readonly<Record<string, unknown>>
  const rightRecord = right as Readonly<Record<string, unknown>>
  const keys = Object.keys(leftRecord)
  const rightKeys = new Set(Object.keys(rightRecord))
  return (
    keys.length === rightKeys.size &&
    keys.every(
      (key) => rightKeys.has(key) && sameValue(leftRecord[key], rightRecord[key]),
    )
  )
}

/** Comments in the selected dates that an assessment could support at most. */
export function assessedCeiling(period: PeriodCoverage): number {
  return period.breakdown.status === 'known'
    ? period.breakdown.analysedTextReviewCount
    : period.textReviewCount
}

/**
 * How far the serious reports can be all of them: every selected comment assessed, work
 * still owed, or settled with comments never assessed (or an unknown breakdown).
 */
export function concernCoverageOf(selected: PeriodCoverage): GuestVoiceConcernCoverage {
  if (isFullyAssessed(selected)) return 'complete'
  return hasPendingWork(selected) ? 'provisional' : 'partial'
}

/** The year of patterns contains the selection: it cannot hold fewer comments. */
function annualHolds(annual: AnnualEligibility, selected: PeriodCoverage): boolean {
  if (
    annual.status !== 'qualified' &&
    selected.textReviewCount >= PATTERN_MIN_TEXT_REVIEWS
  )
    return false
  if (annual.status === 'unknown') return true
  return (
    annual.textReviewCount === null || annual.textReviewCount >= selected.textReviewCount
  )
}

/**
 * The selection spans `window` (any window when null), the comparison is the year
 * before it, and the comparison support and annual eligibility follow from both.
 */
export function coverageRefusal(
  coverage: GuestVoiceCoverage,
  window: GuestVoiceWindow | null,
): Refusal | null {
  const { selected, comparison } = coverage
  const windows: readonly GuestVoiceWindow[] = window === null ? WINDOWS : [window]
  if (!windows.some((candidate) => spansWindow(selected, candidate)))
    return malformed('selected dates')
  if (
    comparison.status === 'covered' &&
    (comparison.coverage.startLocalDate !==
      addDays(selected.startLocalDate, -COMPARISON_DAYS) ||
      comparison.coverage.endLocalDate !== addDays(selected.startLocalDate, -1))
  )
    return malformed('comparison dates')
  if (!sameValue(coverage.comparisonSupport, comparisonSupport(selected, comparison)))
    return malformed('comparison support')
  return annualHolds(coverage.annual, selected) ? null : malformed('annual eligibility')
}

type MonthBounds = Readonly<{
  month: string
  startLocalDate: string
  endLocalDate: string
  partialStart: boolean
  partialEnd: boolean
}>

/** Calendar months clipped to `dates`, in order and without a gap, each labelled right. */
export function coversMonths(months: readonly MonthBounds[], dates: Dates): boolean {
  if (
    months[0]?.startLocalDate !== dates.startLocalDate ||
    months.at(-1)?.endLocalDate !== dates.endLocalDate
  )
    return false
  return months.every((month, index) => {
    const previous = index === 0 ? null : months[index - 1]
    const lastOfMonth = addDays(month.endLocalDate, 1).endsWith('-01')
    return (
      month.startLocalDate <= month.endLocalDate &&
      month.month === month.startLocalDate.slice(0, 7) &&
      month.month === month.endLocalDate.slice(0, 7) &&
      month.partialStart === !month.startLocalDate.endsWith('-01') &&
      month.partialEnd === !lastOfMonth &&
      (index === months.length - 1 || lastOfMonth) &&
      (previous === null ||
        previous === undefined ||
        month.startLocalDate === addDays(previous.endLocalDate, 1))
    )
  })
}

/** Each month's own coverage, and support no larger than what it assessed. */
export function supportMonthsHold(
  months: readonly GuestVoiceSupportMonth[],
  dates: Dates,
): boolean {
  return (
    coversMonths(months, dates) &&
    months.every(
      (month) =>
        month.coverage.startLocalDate === month.startLocalDate &&
        month.coverage.endLocalDate === month.endLocalDate &&
        month.reviewCount <= assessedCeiling(month.coverage),
    )
  )
}

/** "Other details" and the tabled causes of this topic and sense, sentence-cased. */
function causeRowLabels(topic: ReviewTopicV3, sense: Sense): ReadonlySet<string> {
  const literals = GUEST_VOICE_CAUSE_LABELS[topic]?.[sense] ?? []
  return new Set([...literals.map(sentenceCase), GUEST_VOICE_OTHER_DETAILS_LABEL])
}

/** Each row once, from this topic and sense's table, within the issue's support. */
export function causeRowsHold(
  rows: readonly GuestVoiceCauseCount[],
  topic: ReviewTopicV3,
  sense: Sense,
  support: number,
): boolean {
  const labels = causeRowLabels(topic, sense)
  return (
    distinct(rows.map((row) => row.label)) &&
    rows.every((row) => labels.has(row.label) && row.reviewCount <= support)
  )
}

/** The fixed topic, or an object tabled for this topic: never a guest's word. */
export function isIssueName(topic: ReviewTopicV3, text: string): boolean {
  if (text === REVIEW_TOPIC_LABELS_V3[topic]) return true
  const prefix = `${topic}/`
  return Object.entries(GUEST_VOICE_OBJECT_LABELS).some(
    ([key, label]) => key.startsWith(prefix) && sentenceCase(label) === text,
  )
}

/** Linked serious-report groups: each once, each last reported in the selection. */
export function linkedRefusal(
  groups: readonly GuestVoiceConcernSummary[],
  selected: PeriodCoverage,
): Refusal | null {
  return distinct(groups.map((group) => group.key)) &&
    groups.every((group) => within(group.lastReportedLocalDate, selected))
    ? null
    : malformed('linked reports')
}
