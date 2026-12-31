import type { AttentionSignals } from '#/contexts/reporting/public-api'

export type PortalCheck = number | 'checking' | 'unavailable'

export function portalCheckMessage(check: PortalCheck | undefined) {
  if (check === 'checking') return 'Checking portals…'
  if (check === 'unavailable') return 'Portal status is unavailable.'
  return null
}

export type ReportStatus =
  | 'checking'
  | 'unavailable'
  | 'none'
  | Readonly<{
      title: string
      count: number
      latest: string
    }>

// Stay useful when report verification is slow or unavailable. Never let a
// missing or refused source turn into an assertion that all work is done.
export function dailyPriority(
  signals: AttentionSignals,
  blocked: PortalCheck,
  report: ReportStatus,
) {
  if (typeof report === 'object') return 'report'
  if (signals.overdue > 0) return 'overdue'
  if ((signals.privateFeedback ?? 0) > 0) return 'feedback'
  if (typeof blocked === 'number' && blocked > 0) return 'portal'
  if (signals.goalsBehindPace > 0) return 'goal'
  if (signals.escalated > 0) return 'escalation'
  if (signals.itemsToTriage > 0) return 'triage'
  if (signals.ratingDrop) return 'rating'
  if (report !== 'none') return report
  return typeof blocked === 'number' ? 'quiet' : blocked
}
