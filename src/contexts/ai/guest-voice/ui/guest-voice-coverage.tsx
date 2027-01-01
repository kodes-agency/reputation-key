// How much of a period Guest voice has read, said the same way everywhere: the dates,
// the comments as assessed, pending and unavailable, and the star-only ratings apart
// from them. The page, Overview, every detail and the copied team note use these words,
// so a count reads the same wherever it appears. Announcing a change is the page's
// alone: the line itself is never a live region.
import { useState } from 'react'
import type {
  ComparisonCoverage,
  ComparisonSupport,
  ComparisonWithheldReason,
  CoverageUnknownReason,
  GuestVoiceCoverageOnlyRead,
  GuestVoiceLowVolumeRead,
  GuestVoicePreparingRead,
  PeriodCoverage,
} from '../contracts'
import { formatNumber } from '#/shared/format/format'
import {
  commentsPhrase,
  patternBasisSentence,
  starOnlyPhrase,
  windowDates,
  type CoverageWords,
} from './guest-voice-words'

/**
 * A period's comments and their assessment: "1 of 12 comments assessed · 0 pending ·
 * 11 unavailable". No comments reads "No comments"; an unknown breakdown names the
 * comments and gives no figure for their assessment, so it is never read as a zero.
 */
export function periodCoverageText(period: CoverageWords, omitZeros = false): string {
  const { textReviewCount: comments, breakdown } = period
  if (comments === 0) return 'No comments'
  if (breakdown.status === 'unknown')
    return `${commentsPhrase(comments)} · assessment progress unknown`
  return [
    `${formatNumber(breakdown.analysedTextReviewCount)} of ${commentsPhrase(comments)} assessed`,
    omitZeros && !breakdown.pendingTextReviewCount
      ? null
      : `${formatNumber(breakdown.pendingTextReviewCount)} pending`,
    omitZeros && !breakdown.unavailableTextReviewCount
      ? null
      : `${formatNumber(breakdown.unavailableTextReviewCount)} unavailable`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "4 star-only ratings without comments": counted beside the comments, never among them. */
export function starOnlyText(count: number): string {
  return `${starOnlyPhrase(count)} without ${count === 1 ? 'a comment' : 'comments'}`
}

/**
 * Whether what a period shows is provisional: some comments assessed and others still
 * owed an assessment, so any finding, serious report or quiet answer may still move.
 * Comments that can never be assessed are final; a period with nothing assessed yet
 * says so in its own answer; an unknown breakdown claims nothing either way.
 */
export function isProvisional(period: CoverageWords): boolean {
  const { breakdown } = period
  return (
    breakdown.status === 'known' &&
    breakdown.pendingTextReviewCount > 0 &&
    breakdown.analysedTextReviewCount > 0
  )
}

/** "Provisional: 3 comments are still being assessed, so what’s shown may change." */
export function provisionalText(period: CoverageWords): string | null {
  const { breakdown } = period
  if (breakdown.status !== 'known' || !isProvisional(period)) return null
  const pending = breakdown.pendingTextReviewCount
  return `Provisional: ${commentsPhrase(pending)} ${
    pending === 1 ? 'is' : 'are'
  } still being assessed, so what’s shown may change.`
}

/** A finding's own label while its period is provisional; gone once the work settles. */
export const PROVISIONAL_HINT = 'Provisional while assessments are in progress.'

/** A section's hint, led by the provisional label while its period is provisional. */
export function withProvisional(
  period: CoverageWords,
  hint?: string,
): string | undefined {
  const parts = [isProvisional(period) ? PROVISIONAL_HINT : null, hint ?? null]
  const text = parts.filter((part) => part !== null).join(' ')
  return text === '' ? undefined : text
}

/** The coverage of one read that decides whether changes may be shown. */
export type GuestVoiceComparisonFacts = Readonly<{
  comparison: ComparisonCoverage
  comparisonSupport: ComparisonSupport
}>

const WITHHELD: Readonly<Record<ComparisonWithheldReason, string>> = {
  not_covered: 'the 12 months before these dates couldn’t be counted',
  selected_incomplete: 'not every comment in these dates is assessed',
  selected_empty: 'these dates have no comments',
  comparison_incomplete: 'not every comment in the 12 months before is assessed',
  comparison_empty: 'the 12 months before these dates have no comments',
}

/** "the 12 months before (Oct 1, 2024 to Sep 30, 2025): 52 of 52 comments assessed · …". */
function previousYearText(coverage: PeriodCoverage): string {
  const dates =
    windowDates(coverage.startLocalDate, coverage.endLocalDate) ??
    `${coverage.startLocalDate} to ${coverage.endLocalDate}`
  return `the 12 months before (${dates}): ${periodCoverageText(coverage)}`
}

/**
 * What changes are compared with, or why none are shown. The 12 months before the
 * selected dates are their own period with their own coverage; a missing or empty one
 * is never a zero to compare against.
 */
export function comparisonText({
  comparison,
  comparisonSupport,
}: GuestVoiceComparisonFacts): string {
  if (comparison.status === 'not_covered')
    return `Changes aren’t shown: ${WITHHELD.not_covered}.`
  const before = previousYearText(comparison.coverage)
  if (comparisonSupport.status === 'supported') return `Changes compare with ${before}.`
  const shown = before.charAt(0).toUpperCase() + before.slice(1)
  return `Changes aren’t shown: ${WITHHELD[comparisonSupport.reason]}. ${shown}.`
}

/** A read with counts but no patterns: still starting, nothing assessed, or a low-volume year. */
export type GuestVoiceCountsRead =
  | GuestVoicePreparingRead
  | GuestVoiceCoverageOnlyRead
  | GuestVoiceLowVolumeRead

/** Why the breakdown is unknown, in the manager's terms; never a promise of when. */
const UNKNOWN_WORDS: Readonly<Record<CoverageUnknownReason, string>> = {
  starting:
    'You can see the totals while Customer voice checks which comments have been assessed.',
  check_failed:
    'We couldn’t check how many comments have been assessed. The review totals are still available.',
  contradiction: 'The records for some of these comments disagree.',
  size_unknown: 'Some of these comments haven’t been checked for length.',
}

type CountsAnswer = Readonly<{ answer: string; hint?: string; offerRetry: boolean }>

/**
 * The answer a counts-only read gives, first matching case first: no reviews, ratings only, a
 * breakdown that cannot be known (starting, or a gap), comments not assessed (owed work
 * apart from final exclusions), or assessed comments in a year too quiet for patterns.
 */
export function countsAnswer(read: GuestVoiceCountsRead): CountsAnswer {
  const { selected, annual } = read.coverage
  const basis = patternBasisSentence({
    annual,
    selectedCommentCount: selected.textReviewCount,
    selectedStarOnlyCount: selected.starOnlyCount,
    endLocalDate: selected.endLocalDate,
  })
  if (selected.liveReviewCount === 0)
    return { answer: 'No reviews in this period', offerRetry: false }
  if (selected.textReviewCount === 0)
    return { answer: 'Star ratings only in this period', hint: basis, offerRetry: false }
  const { breakdown } = selected
  if (breakdown.status === 'unknown')
    return breakdown.reason === 'starting'
      ? {
          answer: 'Getting these reviews ready',
          hint: UNKNOWN_WORDS.starting,
          offerRetry: true,
        }
      : {
          answer: 'Assessment can’t be confirmed',
          hint: UNKNOWN_WORDS[breakdown.reason],
          offerRetry: true,
        }
  if (read.status !== 'coverage_only' && annual.status === 'unknown')
    return {
      answer: 'We can’t check the 12-month total',
      hint: basis,
      offerRetry: true,
    }
  if (read.status !== 'coverage_only')
    return {
      answer: 'Not enough comments to spot patterns yet',
      hint: basis,
      offerRetry: false,
    }
  const { pendingTextReviewCount: pending, unavailableTextReviewCount: unavailable } =
    breakdown
  if (pending > 0)
    return {
      answer: 'No comments assessed yet',
      hint: `${commentsPhrase(pending)} waiting to be assessed${
        unavailable > 0 ? `; ${formatNumber(unavailable)} can’t be assessed` : ''
      }.`,
      offerRetry: false,
    }
  return {
    answer: 'These comments can’t be assessed',
    hint: `None of the ${commentsPhrase(selected.textReviewCount)} here could be assessed, so there are no findings to show.`,
    offerRetry: false,
  }
}

/**
 * The visible coverage line: dates · comments · star-only ratings, the provisional
 * label while assessed findings still wait on other comments, and, when given, the
 * comparison beneath. Presentational only, so the page, Overview and every detail can
 * draw it without announcing anything.
 */
export function GuestVoiceCoverage({
  coverage,
  comparison,
  showDates = true,
}: Readonly<{
  coverage: PeriodCoverage
  /** The read's comparison coverage; pass it where changes can appear. */
  comparison?: GuestVoiceComparisonFacts
  showDates?: boolean
}>) {
  const parts = [
    showDates ? windowDates(coverage.startLocalDate, coverage.endLocalDate) : null,
    coverage.liveReviewCount === 0 ? 'No reviews' : periodCoverageText(coverage),
    coverage.starOnlyCount > 0 ? starOnlyText(coverage.starOnlyCount) : null,
  ].filter((part) => part !== null)
  const provisional = provisionalText(coverage)
  return (
    <div
      data-slot="guest-voice-coverage"
      className="flex flex-col gap-1 text-sm text-muted-foreground"
    >
      <p className="tabular-nums [overflow-wrap:anywhere]">{parts.join(' · ')}</p>
      {provisional ? (
        <p data-slot="guest-voice-provisional" className="font-medium text-foreground">
          {provisional}
        </p>
      ) : null}
      {comparison ? <p>{comparisonText(comparison)}</p> : null}
    </div>
  )
}

/** One part of a result the page may announce: what identifies it, and its words. */
export type GuestVoiceChange = Readonly<{ key: string; text: string }>

/**
 * A short fingerprint of a value's JSON (its length and FNV-1a), so a part made of
 * thousands of groups compares as cheaply as a sentence.
 */
export function changeKeyOf(value: unknown): string {
  const text = JSON.stringify(value) ?? ''
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193)
  }
  return `${text.length.toString(36)}.${(hash >>> 0).toString(36)}`
}

export type GuestVoiceAnnouncement = Readonly<{
  keys: readonly string[]
  /** Raised once per announced change, so an equal sentence is still read again. */
  sequence: number
  text: string | null
}>

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index])
}

/**
 * What the page says after a read. Silent on the first read and on a refresh that
 * changed nothing; on a change, once, naming only the parts that changed, so the
 * unchanged counts are not read out again. A changed finding with equal totals still
 * changes its part's key, so it is announced.
 */
export function nextAnnouncement(
  previous: GuestVoiceAnnouncement | null,
  parts: readonly GuestVoiceChange[],
): GuestVoiceAnnouncement {
  const keys = parts.map((part) => part.key)
  if (previous === null) return { keys, sequence: 0, text: null }
  if (sameKeys(previous.keys, keys)) return previous
  const changed =
    previous.keys.length === keys.length
      ? parts.filter((part, index) => part.key !== previous.keys[index])
      : parts
  return {
    keys,
    sequence: previous.sequence + 1,
    text: ['Customer voice updated.', ...changed.map((part) => part.text)].join(' '),
  }
}

/**
 * The page's one polite live region. It is mounted empty with the page, so a later
 * change is heard; a drawer or a nested view never mounts another.
 */
export function GuestVoiceChangeAnnouncer({
  parts,
}: Readonly<{ parts: readonly GuestVoiceChange[] }>) {
  const [announcement, setAnnouncement] = useState(() => nextAnnouncement(null, parts))
  const next = nextAnnouncement(announcement, parts)
  // Adjusting state while rendering: React re-renders at once, with no effect and no flash.
  if (next !== announcement) setAnnouncement(next)
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
      data-slot="guest-voice-announcer"
    >
      {next.text === null ? null : <span key={next.sequence}>{next.text}</span>}
    </div>
  )
}
