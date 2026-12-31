// Presentation model for the Property lifecycle card — which controls a given
// lifecycle state offers, and how the recovery deadline reads. Kept apart from
// the card so the state rules can be tested without rendering.
//
// The lifecycle vocabulary is redeclared here rather than imported from the
// Property domain, matching the component boundary the rest of this folder keeps.

import { formatDate } from '#/shared/format/format'
import type { StatusMap } from '#/components/ui/status-badge'

export type PropertyLifecycleState =
  | 'active'
  | 'suspended'
  | 'archived'
  | 'disconnecting'
  | 'purge_pending'
  | 'purging'
  | 'purged'

export type GoogleBindingState =
  | 'unbound'
  | 'account_confirmation_required'
  | 'active'
  | 'disconnected'

export type LifecycleControls = Readonly<{
  showArchive: boolean
  showRemove: boolean
  showRestore: boolean
  showDisconnect: boolean
  restoreDisabled: boolean
  statusLabel: string
}>

/** How a Property's lifecycle state reads as a pill, wherever one is drawn. */
export const PROPERTY_LIFECYCLE_STATUS: StatusMap<PropertyLifecycleState> = {
  active: { label: 'Active', tone: 'positive' },
  suspended: { label: 'Paused', tone: 'warn' },
  archived: { label: 'Archived', tone: 'neutral' },
  disconnecting: { label: 'Disconnecting', tone: 'warn' },
  purge_pending: { label: 'Support review', tone: 'warn' },
  purging: { label: 'Unavailable', tone: 'neutral' },
  purged: { label: 'Unavailable', tone: 'neutral' },
}

/**
 * How the Property's Google link reads as a pill, wherever one is drawn (Google
 * connection, the Danger zone). The words do not name Google: the card around
 * the pill does, or says "Google" beside it. Every state but linked needs
 * attention, as the Properties list draws it: no Portal of a Property without a
 * linked Business Profile can be published.
 */
export const GOOGLE_BINDING_STATUS: StatusMap<GoogleBindingState> = {
  active: { label: 'Linked', tone: 'positive' },
  account_confirmation_required: { label: 'Confirmation needed', tone: 'warn' },
  disconnected: { label: 'Disconnected', tone: 'warn' },
  unbound: { label: 'Not linked', tone: 'warn' },
}

export const getPropertyLifecycleControls = (input: {
  lifecycleState: PropertyLifecycleState
  googleBindingState: GoogleBindingState
  responsibilityNeeded: boolean
}): LifecycleControls => ({
  showArchive: input.lifecycleState === 'active' || input.lifecycleState === 'suspended',
  // Removal archives and then disconnects, so it is offered wherever Archive is.
  showRemove: input.lifecycleState === 'active' || input.lifecycleState === 'suspended',
  showRestore: input.lifecycleState === 'archived',
  showDisconnect:
    input.lifecycleState === 'archived' && input.googleBindingState === 'active',
  restoreDisabled: input.responsibilityNeeded,
  statusLabel: propertyLifecycleLabel(input.lifecycleState),
})

export const formatPropertyRecoveryDeadline = (
  value: Date | string | null,
): string | null => formatDate(value)

export const propertyLifecycleLabel = (state: PropertyLifecycleState): string =>
  PROPERTY_LIFECYCLE_STATUS[state].label

export type PropertyRestoreWindow =
  | Readonly<{ kind: 'self_service'; deadline: string }>
  | Readonly<{ kind: 'support' }>
  | Readonly<{ kind: 'none' }>

/**
 * Whether a removed Property can still be restored from the product. Only an
 * archived Property can; `purgeScheduledFor` is the end of its self-service
 * window, not a deletion date — after it, or without it, support restores.
 */
export const propertyRestoreWindow = (
  property: Readonly<{
    lifecycleState: PropertyLifecycleState
    purgeScheduledFor: Date | string | null
  }>,
  now: Date,
): PropertyRestoreWindow => {
  if (property.lifecycleState !== 'archived') return { kind: 'none' }
  const { purgeScheduledFor } = property
  const deadline = formatPropertyRecoveryDeadline(purgeScheduledFor)
  if (purgeScheduledFor === null || deadline === null) return { kind: 'support' }
  if (new Date(purgeScheduledFor).getTime() <= now.getTime()) return { kind: 'support' }
  return { kind: 'self_service', deadline }
}

/** What Restore reports back: whether Google is still linked, and the Property it left. */
type PropertyRestoreOutcome = Readonly<{
  googleBindingReadiness: 'ready' | 'reconnect_required'
  property: Readonly<{ googleReviewDestination?: Readonly<{ state: string }> }>
}>

/**
 * What the manager is told once a Property is restored. "Google is ready" is
 * said only for a linked Property whose review link is verified. Without one no
 * Portal of the Property can be published, so a linked Property is told that,
 * and why: Google gave it no review link, or the link it holds is on hold.
 * Restore lifts the hold of a linked Property, so the second is answered only
 * for a Property that was already active and left on hold by an earlier Restore.
 */
export const propertyRestoredMessage = (outcome: PropertyRestoreOutcome): string => {
  if (outcome.googleBindingReadiness === 'reconnect_required') {
    return 'Property restored. Reconnect Google before restarting provider work.'
  }
  const destinationState = outcome.property.googleReviewDestination?.state
  if (destinationState === 'verified') {
    return 'Property restored. Google is ready for this Property.'
  }
  if (destinationState === 'awaiting_refresh') {
    return 'Property restored. Google is connected, but the review link of this Property is on hold, so its portals cannot be published.'
  }
  return 'Property restored. Google is connected, but Google gave this Property no review link, so its portals cannot be published.'
}

export type LifecyclePermissions = Readonly<{
  archive: boolean
  restore: boolean
  disconnect: boolean
}>

export type LifecycleActionState = Readonly<{ show: boolean; disabled: boolean }>

export type LifecycleActionStates = Readonly<{
  archive: LifecycleActionState
  remove: LifecycleActionState
  restore: LifecycleActionState
  disconnect: LifecycleActionState
}>

/**
 * Whether each lifecycle control is offered, and whether it is usable. Kept
 * here rather than inline in the card so every "can I press this?" rule is
 * decided in one tested place instead of across four JSX expressions.
 */
export const getPropertyLifecycleActionStates = (
  input: Readonly<{
    controls: LifecycleControls
    permissions: LifecyclePermissions
    pending: boolean
  }>,
): LifecycleActionStates => {
  const { controls, permissions, pending } = input
  return {
    archive: {
      show: controls.showArchive,
      disabled: !permissions.archive || pending,
    },
    // Removal archives and disconnects, so it needs both permissions.
    remove: {
      show: controls.showRemove,
      disabled: !permissions.archive || !permissions.disconnect || pending,
    },
    restore: {
      show: controls.showRestore,
      disabled: !permissions.restore || pending || controls.restoreDisabled,
    },
    disconnect: {
      show: controls.showDisconnect,
      disabled: !permissions.disconnect || pending,
    },
  }
}

/** Restore needs somebody who is both explicitly assigned and still eligible.
 * Automatic delivery to account admins is independent of this decision. */
export function needsRestoreManager(
  state: Readonly<{
    assignments: readonly Readonly<{ userId: string }>[]
    eligibleManagers: readonly Readonly<{ userId: string }>[]
  }>,
) {
  const eligible = new Set(state.eligibleManagers.map((manager) => manager.userId))
  return !state.assignments.some((manager) => eligible.has(manager.userId))
}
