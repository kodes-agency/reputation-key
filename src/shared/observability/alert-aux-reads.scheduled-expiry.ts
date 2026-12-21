// retention.failure's reading once released subjects carry scheduled expiry
// proof (alert-aux-reads.ts builds it; alert-definitions.ts consumes it). Pure:
// subject names, bounded codes, counts and ages only.

import type { RetentionHealthProblem } from '#/shared/db/retention/reply-retention-health'
import type { AlertReading } from './alert-reading'

/** One released subject's bounded verdict. */
export type ScheduledExpirySubject = Readonly<{
  subject: string
  problems: readonly RetentionHealthProblem[]
  heldDueCount: number
  oldestHeldAgeMs: number | null
  overdueByMs: number | null
}>

export type ScheduledExpiry = Readonly<{
  /** false: the health read failed, so whether expiry ran is unknown. */
  monitorAvailable: boolean
  subjects: readonly ScheduledExpirySubject[]
}>

const WORDING: Readonly<Record<RetentionHealthProblem, string>> = {
  missing_start: 'no scheduled run started',
  unfinished: 'scheduled run unfinished past its budget',
  failed: 'scheduled run failed',
  capped: 'scheduled run capped',
  overdue_backlog: 'unheld rows past their deletion deadline',
}

function describeLate(s: ScheduledExpirySubject): string {
  const problems = s.problems.map((problem) =>
    problem === 'overdue_backlog' && s.overdueByMs !== null
      ? `${WORDING[problem]} (oldest ${s.overdueByMs}ms late)`
      : WORDING[problem],
  )
  const held =
    s.heldDueCount > 0
      ? `; ${s.heldDueCount} due row(s) held (oldest ${s.oldestHeldAgeMs ?? -1}ms)`
      : ''
  return `scheduled expiry late for ${s.subject}: ${problems.join(', ')}${held}`
}

/**
 * Failed latest runs, then each released subject that missed its scheduled
 * pass or kept unheld rows past their deadline. With no scheduled expiry
 * reading this is the original failed-run reading, word for word. An
 * unavailable reading is unknown, never healthy. Held rows alone never page.
 */
export function retentionFailureReading(
  failedSubjects: readonly string[],
  scheduled: ScheduledExpiry | undefined,
): AlertReading | null {
  const failedPart = failedSubjects.length
    ? [`latest retention run failed for: ${failedSubjects.join(', ')}`]
    : []
  if (scheduled && !scheduled.monitorAvailable) {
    return {
      value: -1,
      detail: [
        'scheduled retention expiry monitor unavailable — whether released subjects were removed on schedule is unknown',
        ...failedPart,
      ].join('; '),
    }
  }
  const late = (scheduled?.subjects ?? []).filter((s) => s.problems.length > 0)
  if (failedSubjects.length === 0 && late.length === 0) return null
  return {
    value: new Set([...failedSubjects, ...late.map((s) => s.subject)]).size,
    detail: [...failedPart, ...late.map(describeLate)].join('; '),
  }
}
