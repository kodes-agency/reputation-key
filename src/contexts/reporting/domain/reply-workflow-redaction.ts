//
// dashboard.read reaches roles without reply.manage, which may not see reply
// state. `readDashboard` passes its reply-derived fields through here, so every
// caller of the read gets the same answer, the Property overview included.

import type { DashboardData } from './dashboard-types'

/** Zero the reply metrics without reply.manage. */
export function hideReplyWorkflowWithoutAuthority(
  canManageReplies: boolean,
  dashboard: DashboardData,
): DashboardData {
  if (canManageReplies) return dashboard
  return {
    ...dashboard,
    replyPerformance: {
      reviews: 0,
      replied: 0,
      medianReplyHours: null,
      timedReplies: 0,
    },
  }
}
