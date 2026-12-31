import type { ConsumerEvent, ConsumerRegistry } from '#/shared/outbox'
import type { ConsumerResult } from '#/shared/outbox/consumer-registry'
import { validateEventPayload } from '#/shared/events/schema-registry'
import { organizationId, userId } from '#/shared/domain/ids'
import type { NotificationType } from '../domain/notification-types'
import type { NotificationMemberRole } from '../domain/notification-payload'
import type { OrganizationAccountNotificationEventType } from './organization-account-notification-authority.port.server'
import { deliverNotices, type NoticeDeliveryDeps } from './consumers.server'
import {
  buildOrganizationPayload,
  type OrganizationPayloadDeps,
} from './notification-payload-facts.server'
import { affectedUserFromIdentityFact } from './organization-account-notification-authority.adapter.server'
import { handleInvitationAcceptedInviterNotice } from './invitation-accepted-inviter-notice.server'

export const IDENTITY_ACCOUNT_NOTIFICATION_CONSUMERS = [
  {
    eventType: 'identity.invitation.accepted',
    consumerName: 'notification.on-identity-invitation-accepted',
    notificationType: 'account.organization_access_granted',
  },
  {
    eventType: 'identity.member.role_changed',
    consumerName: 'notification.on-identity-member-role-changed',
    notificationType: 'account.organization_role_changed',
  },
  {
    eventType: 'identity.member.removed',
    consumerName: 'notification.on-identity-member-removed',
    notificationType: 'account.organization_access_removed',
  },
  {
    eventType: 'identity.member.property_access_changed',
    consumerName: 'notification.on-identity-member-property-access-changed',
    notificationType: 'account.organization_property_access_changed',
  },
] as const satisfies ReadonlyArray<{
  eventType: OrganizationAccountNotificationEventType
  consumerName: string
  notificationType: NotificationType
}>

export type IdentityAccountNotificationConsumerDeps = NoticeDeliveryDeps

/** The account routes also name the Organization in what they queue. */
export type IdentityAccountNotificationRouteDeps =
  IdentityAccountNotificationConsumerDeps & OrganizationPayloadDeps

const routeFor = (eventType: string) =>
  IDENTITY_ACCOUNT_NOTIFICATION_CONSUMERS.find(
    (candidate) => candidate.eventType === eventType,
  )

/**
 * Leaving an Organization records the same removal fact, with the member as
 * its own actor. Only the fact that they left crosses into the payload — never
 * the actor — so the notice and /unavailable can stop telling them an
 * administrator removed them. A row recorded before removedBy was kept reads
 * as a removal, the old copy.
 */
const leftOnTheirOwn = (event: ConsumerEvent): boolean => {
  if (event.eventType !== 'identity.member.removed') return false
  const { userId: member, removedBy } = event.payload as Readonly<{
    userId?: unknown
    removedBy?: unknown
  }>
  return typeof removedBy === 'string' && removedBy === member
}

/** The roles a notice has a phrase for; any other reads as a plain update. */
const MEMBER_ROLES: ReadonlyMap<string, NotificationMemberRole> = new Map([
  ['AccountAdmin', 'account_admin'],
  ['PropertyManager', 'property_manager'],
])

/**
 * What only this route's fact adds to its notice, beside the Organization's
 * name. A removal writes its flag true or false: a repeat folds into the unread
 * notice and its payload merges as `old || new`, so an omitted flag would let
 * an earlier self-leave survive an administrator's later removal. A role the
 * copy has no phrase for (`Member`, a staff-only sign-in) writes nothing, and
 * the merge drops the earlier role, so the notice reads as a plain update.
 */
const routeFacts = (
  notificationType: NotificationType,
  event: ConsumerEvent,
): Readonly<Record<string, unknown>> => {
  if (notificationType === 'account.organization_access_removed') {
    return { leftOrganization: leftOnTheirOwn(event) }
  }
  if (notificationType === 'account.organization_role_changed') {
    const { newRole } = event.payload as Readonly<{ newRole?: unknown }>
    const memberRole = typeof newRole === 'string' ? MEMBER_ROLES.get(newRole) : undefined
    return memberRole === undefined ? {} : { memberRole }
  }
  return {}
}

export async function handleIdentityAccountNotificationEvent(
  deps: IdentityAccountNotificationRouteDeps,
  event: ConsumerEvent,
): Promise<ConsumerResult> {
  const route = routeFor(event.eventType)
  if (!route) throw new Error(`Unsupported Identity account event: ${event.eventType}`)
  if (event.propertyId !== null || event.sourceContext !== 'identity') {
    throw new Error('Identity account-notification envelope attribution mismatch')
  }
  const organization = organizationId(event.organizationId)

  const recipient = affectedUserFromIdentityFact({
    eventType: route.eventType,
    eventVersion: event.eventVersion,
    organizationId: organization,
    payload: event.payload,
  })
  // The Organization's name on every route, so the copy can say where.
  const payload = {
    ...(await buildOrganizationPayload(deps, organization)),
    ...routeFacts(route.notificationType, event),
  }

  return deliverNotices(deps, event, route.consumerName, [
    {
      userId: recipient,
      organizationId: organization,
      propertyId: null,
      type: route.notificationType,
      resourceType: 'organization',
      resourceId: event.organizationId,
      ...(Object.keys(payload).length > 0 ? { payload } : {}),
      audience: {
        kind: 'affected_organization_user',
        eventId: event.eventId,
        eventType: route.eventType,
      },
    },
  ])
}

/** ADR 0059: the reporter hears that their own beta report reached an outcome. */
export const BETA_FEEDBACK_OUTCOME_CONSUMER =
  'notification.on-identity-beta-feedback-outcome' as const

type BetaFeedbackOutcomePayload = Readonly<{
  organizationId: string
  userId: string
  reference: string
  outcome: 'accepted' | 'declined' | 'resolved'
}>

/**
 * Enqueue the reporter's in-app notice. The recipient is the reporter named by
 * the durable fact, and the insert job re-reads that fact through the account
 * authority before writing, so a queued job cannot redirect it to anyone else.
 * The resource is the report's opaque reference: a report that is accepted and
 * later resolved coalesces into one unread row that says where it ended up.
 */
export async function handleBetaFeedbackOutcomeEvent(
  deps: IdentityAccountNotificationConsumerDeps,
  event: ConsumerEvent,
): Promise<ConsumerResult> {
  if (event.propertyId !== null || event.sourceContext !== 'identity') {
    throw new Error('Beta feedback outcome envelope attribution mismatch')
  }
  const payload = validateEventPayload(
    'identity.beta_feedback.outcome_reached',
    event.eventVersion,
    event.payload,
  ) as BetaFeedbackOutcomePayload | undefined
  if (!payload || payload.organizationId !== event.organizationId) {
    throw new Error('Beta feedback outcome envelope attribution mismatch')
  }

  return deliverNotices(deps, event, BETA_FEEDBACK_OUTCOME_CONSUMER, [
    {
      userId: userId(payload.userId),
      organizationId: organizationId(event.organizationId),
      propertyId: null,
      type: 'beta_feedback.outcome',
      resourceType: 'beta_feedback_report',
      resourceId: payload.reference,
      payload: { reportOutcome: payload.outcome },
      audience: {
        kind: 'affected_organization_user',
        eventId: event.eventId,
        eventType: 'identity.beta_feedback.outcome_reached',
      },
    },
  ])
}

export function registerIdentityAccountNotificationConsumers(
  registry: ConsumerRegistry,
  deps: IdentityAccountNotificationRouteDeps,
): void {
  const { registerConsumer } = registry
  // Written explicitly so governance can mechanically prove the exact
  // event→consumer identities without executing context composition.
  registerConsumer({
    eventType: 'identity.invitation.accepted',
    consumerName: 'notification.on-identity-invitation-accepted',
    module: 'notification.identity-account-outbox-consumers',
    handler: (event) => handleIdentityAccountNotificationEvent(deps, event),
  })
  registerConsumer({
    eventType: 'identity.member.role_changed',
    consumerName: 'notification.on-identity-member-role-changed',
    module: 'notification.identity-account-outbox-consumers',
    handler: (event) => handleIdentityAccountNotificationEvent(deps, event),
  })
  registerConsumer({
    eventType: 'identity.member.removed',
    consumerName: 'notification.on-identity-member-removed',
    module: 'notification.identity-account-outbox-consumers',
    handler: (event) => handleIdentityAccountNotificationEvent(deps, event),
  })
  registerConsumer({
    eventType: 'identity.member.property_access_changed',
    consumerName: 'notification.on-identity-member-property-access-changed',
    module: 'notification.identity-account-outbox-consumers',
    handler: (event) => handleIdentityAccountNotificationEvent(deps, event),
  })
  // The second durable consumer of the accepted fact: the inviter's notice,
  // receipted apart from the new member's "You joined".
  registerConsumer({
    eventType: 'identity.invitation.accepted',
    consumerName: 'notification.on-identity-invitation-accepted-inviter',
    module: 'notification.identity-account-outbox-consumers',
    handler: (event) => handleInvitationAcceptedInviterNotice(deps, event),
  })
  registerConsumer({
    eventType: 'identity.beta_feedback.outcome_reached',
    consumerName: 'notification.on-identity-beta-feedback-outcome',
    module: 'notification.identity-account-outbox-consumers',
    handler: (event) => handleBetaFeedbackOutcomeEvent(deps, event),
  })
}
