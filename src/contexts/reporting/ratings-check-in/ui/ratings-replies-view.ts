// "Are you keeping up with replies?": the share of reviews with a reply, the
// typical time a reply took, and how many replies were on time against the
// Organization's reply target. Replies written on Google count (Google's own
// reply head), so the share is not RepKey's alone. Below 5 reviews the figures
// are counts only; compare off shows the numbers without a change. Every figure
// here is a status, so the band is never tinted (VISUAL-SYSTEM §5). The compared
// numbers are named by their dates, never as "before". Pure.
import {
  MIN_EVENTS,
  shareChange,
  timeChange,
  type ShareChange,
} from '#/shared/domain/period/period-change'
import { formatNumber } from '#/shared/format/format'
import type { RatingsCheckIn, RatingsOnTime, RatingsReplyFigures } from '../contracts'
import {
  changeSentence,
  earlierWords,
  noiseNote,
  percentText,
  shareChangeView,
  timeChangeView,
  windowText,
  yearOf,
  type ChangeView,
} from './ratings-words'

/** Reply targets have been measured from this month. */
const REPLY_TARGETS_MEASURED_FROM = 'October 2026'

export type ReplyCellView = Readonly<{
  label: string
  value: string
  note: string
  change: ChangeView | null
  /** A figure that is not one yet: shown in grey. */
  dim: boolean
}>

export type ReplyBandView =
  | Readonly<{ status: 'hidden'; answer: string; hint: string }>
  | Readonly<{
      status: 'ready'
      answer: string
      hint: string
      cells: readonly ReplyCellView[]
    }>

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440

/** "2 days", "36 hours", "45 minutes": the Organization's own words for its target. */
function targetText(minutes: number): string {
  if (minutes >= MINUTES_PER_DAY && minutes % MINUTES_PER_DAY === 0) {
    const days = minutes / MINUTES_PER_DAY
    return `${formatNumber(days)} ${days === 1 ? 'day' : 'days'}`
  }
  if (minutes >= MINUTES_PER_HOUR && minutes % MINUTES_PER_HOUR === 0) {
    const hours = minutes / MINUTES_PER_HOUR
    return `${formatNumber(hours)} ${hours === 1 ? 'hour' : 'hours'}`
  }
  return `${formatNumber(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`
}

/** "about 5 hours", "about 2.5 days": a half-way time is an estimate, so it says so. */
function aboutHoursText(hours: number): string {
  if (hours < 1) return 'under 1 hour'
  if (hours < 48) {
    const rounded = Math.round(hours)
    return `about ${rounded} ${rounded === 1 ? 'hour' : 'hours'}`
  }
  const days = Math.round((hours / 24) * 10) / 10
  return `about ${formatNumber(days)} days`
}

function repliedCell(
  now: RatingsReplyFigures,
  before: RatingsReplyFigures | null,
  change: ShareChange | null,
  when: string,
): ReplyCellView {
  const label = 'Replied'
  if (now.reviews === 0) {
    return { label, value: '–', note: 'No reviews', change: null, dim: true }
  }
  if (now.reviews < MIN_EVENTS) {
    return {
      label,
      value: `${now.replied} of ${now.reviews}`,
      note: 'too few for a percentage',
      change: null,
      dim: false,
    }
  }
  const earlier =
    before === null || before.reviews === 0
      ? ''
      : before.reviews < MIN_EVENTS
        ? ` · ${before.replied} of ${before.reviews} ${when}`
        : ` · ${percentText(before.replied, before.reviews)} ${when}`
  return {
    label,
    value: percentText(now.replied, now.reviews),
    note: `${now.replied} of ${now.reviews}${earlier}`,
    change: change ? shareChangeView(change) : null,
    dim: false,
  }
}

function typicalCell(
  now: RatingsReplyFigures,
  before: RatingsReplyFigures | null,
  when: string,
): ReplyCellView {
  const label = 'Typical reply time'
  const dim = { label, value: '–', change: null, dim: true } as const
  if (now.replied === 0) return { ...dim, note: 'No replies yet' }
  if (now.medianReplyHours === null) return { ...dim, note: 'Google has not said when' }
  if (now.timedReplies < MIN_EVENTS) {
    return {
      ...dim,
      note: `from ${now.timedReplies} ${now.timedReplies === 1 ? 'reply' : 'replies'}, too few for a typical time`,
    }
  }
  const earlier =
    before?.medianReplyHours == null || before.timedReplies < MIN_EVENTS
      ? ''
      : ` · ${aboutHoursText(before.medianReplyHours)} ${when}`
  const change = before
    ? timeChange(
        { hours: now.medianReplyHours, events: now.timedReplies },
        { hours: before.medianReplyHours, events: before.timedReplies },
      )
    : null
  return {
    label,
    value: aboutHoursText(now.medianReplyHours),
    note: `half were faster · from ${now.timedReplies} ${now.timedReplies === 1 ? 'reply' : 'replies'}${earlier}`,
    change: change?.status === 'change' ? timeChangeView(change) : null,
    dim: false,
  }
}

function onTimeCell(
  onTime: RatingsOnTime,
  before: RatingsOnTime | null,
  targetMinutes: number | null,
  when: string,
): ReplyCellView {
  const label = 'On time'
  const target =
    targetMinutes === null ? '' : `your reply target: ${targetText(targetMinutes)}`
  if (onTime.status === 'unavailable') {
    return {
      label,
      value: '–',
      note: 'Not available with your access',
      change: null,
      dim: true,
    }
  }
  if (onTime.status === 'not_measured') {
    return {
      label,
      value: 'Not measured yet',
      note: `Reply targets are measured from ${REPLY_TARGETS_MEASURED_FROM}`,
      change: null,
      dim: true,
    }
  }
  const done = onTime.onTime + onTime.late
  if (done === 0) {
    return { label, value: 'None answered yet', note: target, change: null, dim: true }
  }
  const earlier =
    before?.status === 'measured' && before.onTime + before.late > 0
      ? ` · ${before.onTime} of ${before.onTime + before.late} ${when}`
      : ''
  const change =
    before?.status === 'measured' && before.onTime + before.late > 0
      ? shareChange(
          { count: onTime.onTime, total: done },
          { count: before.onTime, total: before.onTime + before.late },
        )
      : null
  const measured = done >= MIN_EVENTS
  return {
    label,
    value: measured ? percentText(onTime.onTime, done) : `${onTime.onTime} of ${done}`,
    note: [measured ? `${onTime.onTime} of ${done}` : 'too few for a percentage', target]
      .filter((part) => part !== '')
      .join(' · ')
      .concat(earlier),
    change: change?.status === 'change' ? shareChangeView(change) : null,
    dim: false,
  }
}

function answerOf(figures: RatingsReplyFigures): string {
  if (figures.reviews === 0) return 'No reviews needed a reply'
  if (figures.reviews < MIN_EVENTS)
    return `${figures.replied} of ${figures.reviews} replied`
  if (figures.replied === figures.reviews) return `Replied to all ${figures.reviews}`
  return `Replied to ${figures.replied} of ${figures.reviews}`
}

function hintOf(
  report: RatingsCheckIn,
  now: RatingsReplyFigures,
  before: RatingsReplyFigures | null,
  change: ShareChange | null,
): string {
  const words = earlierWords(report.period)
  const open = now.reviews - now.replied
  const waiting =
    open > 0 && now.reviews > 0
      ? ` ${open === 1 ? 'One has' : `${open} have`} no reply.`
      : ''
  if (now.reviews === 0) return ''
  if (now.reviews < MIN_EVENTS) {
    return `Too few reviews for a percentage or a comparison.${waiting}`
  }
  if (change && before && words) {
    const view = shareChangeView(change)
    return `${percentText(now.replied, now.reviews)} against ${percentText(before.replied, before.reviews)} (${before.replied} of ${before.reviews}) ${words.when}: ${changeSentence(view)}${noiseNote(view)}.${waiting}`
  }
  const tooFew =
    before && words && before.reviews > 0
      ? ` ${words.noun.charAt(0).toUpperCase()}${words.noun.slice(1)} had ${before.reviews} ${before.reviews === 1 ? 'review' : 'reviews'}, too few to compare.`
      : ''
  return `${percentText(now.replied, now.reviews)} of these reviews have a reply on Google.${tooFew}${waiting}`
}

export function replyBandView(report: RatingsCheckIn): ReplyBandView {
  const replies = report.replies
  if (replies.status === 'hidden') {
    return {
      status: 'hidden',
      answer: 'Shown to people who reply',
      hint: 'Reply figures are for people allowed to reply to reviews. Ask an admin if you need them.',
    }
  }
  const { current, comparison, targetMinutes } = replies
  const shared =
    comparison && comparison.reviews >= MIN_EVENTS && current.reviews >= MIN_EVENTS
      ? shareChange(
          { count: current.replied, total: current.reviews },
          { count: comparison.replied, total: comparison.reviews },
        )
      : null
  const change = shared?.status === 'change' ? shared : null
  const compared = report.period.comparison
  const when =
    compared === null
      ? ''
      : `in ${windowText(compared, yearOf(report.period.throughLocalDate))}`
  return {
    status: 'ready',
    answer: answerOf(current),
    hint: hintOf(report, current, comparison, change),
    cells: [
      repliedCell(current, comparison, change, when),
      typicalCell(current, comparison, when),
      onTimeCell(current.onTime, comparison?.onTime ?? null, targetMinutes, when),
    ],
  }
}
