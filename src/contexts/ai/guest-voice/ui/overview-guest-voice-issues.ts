// What Overview's Guest voice row names, from the same page read the Guest voice page
// draws: the first serious-report group as its lead, the serious totals over every
// group, and, apart from them, the first recurring complaint and strength. A count is of
// distinct reviews; the coverage line beside them says how many comments were assessed.
import type {
  GuestVoiceDetailTarget,
  GuestVoicePeriodPageRead,
  GuestVoiceSeriousReports,
  GuestVoiceWindow,
} from '../contracts'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { detailTargetKey } from './guest-voice-detail-navigation'
import { reviewsPhrase } from './guest-voice-words'

/** The window the row reads: the automatic one, as the page opens on. */
export const OVERVIEW_GUEST_VOICE_RANGE: GuestVoiceRange = 'auto'

export type OverviewConcernTarget = Extract<GuestVoiceDetailTarget, { kind: 'concern' }>

/** The first ordered group: its fixed title and its own count, the same its detail shows. */
export type OverviewSeriousLead = Readonly<{
  title: string
  reviewCount: number
  target: OverviewConcernTarget
}>

export type OverviewSerious = Readonly<{
  lead: OverviewSeriousLead | null
  /** Totals over every group, the ten listed and the rest. */
  groupCount: number
  reviewCount: number
}>

export type OverviewIssue = Readonly<{
  issueId: string
  title: string
  reviewCount: number
}>

export type OverviewGuestVoiceModel = Readonly<{
  window: GuestVoiceWindow
  bounds: Readonly<{ startLocalDate: string; endLocalDate: string }>
  serious: OverviewSerious | null
  /** The first of "Fix first", never a serious report or the legacy urgent list. */
  complaint: OverviewIssue | null
  praise: OverviewIssue | null
  sentence: string | null
}>

/** "Cleanliness · 9 reviews". */
export function overviewIssueCountText(issue: OverviewIssue): string {
  return `${issue.title} · ${reviewsPhrase(issue.reviewCount)}`
}

function overviewSerious(serious: GuestVoiceSeriousReports): OverviewSerious {
  const first = serious.items[0]
  return {
    lead: first
      ? {
          title: first.title,
          reviewCount: first.reviewCount,
          target: { kind: 'concern', issueId: first.issueId, reason: first.urgentReason },
        }
      : null,
    groupCount: serious.groupCount,
    reviewCount: serious.reviewCount,
  }
}

/** A new comment can change the automatic period before the drawer opens. */
export function overviewLeadSearch(
  target: GuestVoiceDetailTarget,
  { window: range, bounds }: Pick<OverviewGuestVoiceModel, 'window' | 'bounds'>,
) {
  const { startLocalDate, endLocalDate } = bounds
  return {
    range,
    dates: { startLocalDate, endLocalDate },
    detail: detailTargetKey(target),
  } as const
}

/**
 * Overview's model of a read with a selected period. Serious reports are read whatever
 * the pattern decision; recurring claims exist only on a full read.
 */
export function overviewGuestVoiceModel(
  read: GuestVoicePeriodPageRead,
): OverviewGuestVoiceModel {
  const { startLocalDate, endLocalDate } = read.coverage.selected
  const seriousReports = 'seriousConcerns' in read ? read.seriousConcerns : null
  const full = read.status === 'ready' ? read : null
  const complaint = full?.fixFirst[0]
  const praise = full?.guestsLove[0]
  return {
    window: read.window,
    bounds: { startLocalDate, endLocalDate },
    serious: seriousReports ? overviewSerious(seriousReports) : null,
    complaint: complaint
      ? {
          issueId: complaint.issueId,
          title: complaint.title.text,
          reviewCount: complaint.statistics.reviewCount,
        }
      : null,
    praise: praise
      ? {
          issueId: praise.issueId,
          title: praise.title.text,
          reviewCount: praise.statistics.reviewCount,
        }
      : null,
    sentence: full?.inShort[0]?.text ?? null,
  }
}
