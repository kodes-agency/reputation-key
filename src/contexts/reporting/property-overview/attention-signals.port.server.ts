// Attention counts of one Property: what needs a manager's eye on its Overview.
// Dashboard never imports review/inbox/goal tables directly — this port is the boundary.

import type { OrganizationId, PropertyId } from '#/shared/domain/ids'

export type AttentionCounts = Readonly<{
  overdue: number
  itemsToTriage: number
  /** Included in itemsToTriage. Only exposed to readers of private feedback. */
  privateFeedback?: number
  /** Open items whose escalation is not resolved; part of itemsToTriage. */
  escalated: number
  /** Closed items whose escalation is still not resolved. */
  closedEscalated: number
  goalsBehindPace: number
}>

/** Atomic property attention projection; overlapping reasons share one snapshot. */
export type AttentionSignalsPort = Readonly<{
  getAttentionCounts(
    organizationId: OrganizationId,
    propertyId: PropertyId,
  ): Promise<AttentionCounts>
}>
