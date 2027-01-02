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

export type DailyAction =
  | 'report'
  | 'overdue'
  | 'escalation'
  | 'feedback'
  | 'portal'
  | 'goal'
  | 'triage'

/**
 * Every action that is waiting, the most urgent first. A check that is slow or
 * unavailable adds none and hides none: the brief says so beside the others.
 *
 * The open items are an action of their own only when nothing more specific is
 * waiting, because the other lines already name items among them. A closed item
 * that is still marked escalated is never an action.
 */
export function dailyActions(
  signals: AttentionSignals,
  blocked: PortalCheck,
  report: ReportStatus,
): readonly DailyAction[] {
  const waiting: ReadonlyArray<readonly [DailyAction, boolean]> = [
    ['report', typeof report === 'object'],
    ['overdue', signals.overdue > 0],
    ['escalation', signals.escalated > 0],
    ['feedback', (signals.privateFeedback ?? 0) > 0],
    ['portal', typeof blocked === 'number' && blocked > 0],
    ['goal', signals.goalsBehindPace > 0],
  ]
  const actions = waiting.flatMap(([action, isWaiting]) => (isWaiting ? [action] : []))
  if (actions.length > 0) return actions
  return signals.itemsToTriage > 0 ? ['triage'] : []
}
