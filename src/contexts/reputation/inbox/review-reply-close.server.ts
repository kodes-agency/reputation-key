// Inbox context — closing a Review Handling Cycle on a reply Google shows.
//
// Two writers close a Review cycle on Google's reply truth, both inside
// Review's exact-current observation permit: the `inbox.on-reply-observed`
// consumer, and the projection rebuild when it recreates a missing item whose
// review Google already answers. They share the row lock and the close here;
// only the consumer records facts and a receipt.

import { and, eq, sql } from 'drizzle-orm'
import {
  inboxHandlingCycleTransitions,
  inboxItems,
} from '#/shared/db/schema/inbox.schema'
import type { DomainEvent } from '#/shared/events/events'
import type { Tx } from '#/shared/outbox/commit'
import type { InboxItem } from '../domain/inbox-types'
import { inboxError } from '../domain/inbox-errors'
import { closeHandlingCycle } from '../domain/handling-cycles'
import { isAnsweringGoogleReply } from '../domain/inbox-rules'
import type { HandlingCycleHead } from '../domain/inbox-types'
import type {
  HandlingCycleCreationAnchor,
  ReviewCycleCreationAnchor,
} from './command-store.port.server'
import type { ReviewCurrentReplyObservationPermit } from '#/contexts/reputation/reviews/reply-observation-authority.port.server'
import { transitionInsert } from './review-handling-cycle-store.server'
import { completeGoogleReviewTarget } from '../response-targets/google-review-target-completion.server'
import {
  assertObservationMatchesItem,
  lifecycleFactFor,
  type PersistedItem,
} from './inbox-command-guards.server'
import { inboxItemFromRow } from './inbox-mapper.server'
import { cycleHeadItemColumns, persistedHeadFromItemRow } from './inbox-cycle-head.server'
import { advanceHeadAcrossSourceEpochCarry } from './review-epoch-carry-head.server'

/** Under the item lock, a repeated deletion can still undo a Google answer
 * closure. A later closure (e.g. source loss after reopening) must stand. */
export async function closedByGoogleReply(tx: Tx, head: HandlingCycleHead) {
  const transitions = inboxHandlingCycleTransitions
  const [closure] = await tx
    .select({ reason: transitions.transitionReason })
    .from(transitions)
    .where(
      and(
        eq(transitions.organizationId, head.organizationId),
        eq(transitions.inboxItemId, head.inboxItemId),
        eq(transitions.stateRevision, head.stateRevision),
        eq(transitions.kind, 'closed'),
      ),
    )
    .limit(1)
  return (
    closure?.reason === 'confirmed_on_google' ||
    closure?.reason === 'external_reply_observed'
  )
}

/**
 * The Inbox row carries the Handling Cycle facts, so one row lock covers the
 * cycle and the item. A Review-attested epoch carry advances only the exact-material
 * fence under this lock; cycle, state, and status stay unchanged because the
 * normalized material did not create work.
 */
export async function lockReviewRowsForObservation(
  tx: Tx,
  item: InboxItem,
  observation: ReviewCurrentReplyObservationPermit,
): Promise<Readonly<{ headRow: HandlingCycleHead; itemRow: PersistedItem }>> {
  const itemRows = await tx
    .select()
    .from(inboxItems)
    .where(
      and(
        eq(inboxItems.id, item.id),
        eq(inboxItems.organizationId, item.organizationId),
        eq(inboxItems.propertyId, observation.propertyId),
        eq(inboxItems.sourceType, 'review'),
        eq(inboxItems.sourceId, observation.reviewId),
      ),
    )
    .for('update')
    .limit(1)
  const itemRow = itemRows[0]
  let headRow = itemRow ? persistedHeadFromItemRow(itemRow) : null
  if (!itemRow || !headRow) {
    throw inboxError('not_found', 'Review Inbox item or Handling Cycle head not found')
  }

  if (headRow.currentSourceRevision !== observation.materialReviewRevision) {
    const carriedFrom = observation.sourceEpochCarryFromMaterialReviewRevision
    if (
      carriedFrom === null ||
      headRow.currentSourceRevision !== carriedFrom ||
      observation.materialReviewRevision !== carriedFrom + 1
    ) {
      throw inboxError(
        'revision_conflict',
        'Review Inbox Handling Cycle is not current for this observation',
      )
    }
    const carriedHead = await advanceHeadAcrossSourceEpochCarry(tx, {
      item,
      head: headRow,
      carriedFrom,
    })
    if (!carriedHead) {
      throw inboxError(
        'revision_conflict',
        'Review Inbox Handling Cycle changed during source-epoch carry',
      )
    }
    headRow = carriedHead
  }
  return { headRow, itemRow }
}

/**
 * Google now shows the reply this cycle was working towards: complete the
 * Response Target, close the cycle, and close the Inbox row under the fences
 * the observation was read with. Returns the closed item and the cycle fact;
 * the caller decides whether to record it (`triggerEventId` is null for the
 * rebuild, which records no fact). The close is dated when Google was seen
 * answering; the rows are stamped `recordedAt`, by default the same instant.
 * Only two moments use Google's own reply time instead: the Response Target's
 * completion and the item's first reply, both kept between the target's start
 * and the observation. A reply is seen when RepKey next reads Google, which can
 * be hours after it was written.
 */
export async function closeReviewCycleOnGoogleReply(
  tx: Tx,
  input: Readonly<{
    item: InboxItem
    headRow: HandlingCycleHead
    itemRow: PersistedItem
    observation: ReviewCurrentReplyObservationPermit
    triggerEventId: string | null
    recordedAt?: Date
  }>,
): Promise<Readonly<{ item: InboxItem; cycleFact: DomainEvent }>> {
  const { item, headRow, itemRow, observation } = input
  const recordedAt = input.recordedAt ?? observation.observedAt
  const { completedAt: repliedOnGoogleAt } = await completeGoogleReviewTarget(
    tx,
    headRow,
    observation.observedAt,
    observation.providerReplyUpdatedAt,
  )
  const decision = closeHandlingCycle({
    current: headRow,
    closeReason:
      observation.resolution === 'confirmed_on_google'
        ? 'confirmed_on_google'
        : 'external_reply_observed',
    actorType: 'provider',
    actorUserId: null,
    triggerEventId: input.triggerEventId,
    closedAt: observation.observedAt,
  })
  if (decision.isErr()) throw decision.error
  await tx
    .insert(inboxHandlingCycleTransitions)
    .values(transitionInsert(decision.value.transition, observation.observedAt))
  const [updatedItem] = await tx
    .update(inboxItems)
    .set({
      status: 'closed',
      ...cycleHeadItemColumns(decision.value.head),
      closedAt: observation.observedAt,
      ...(itemRow.firstReplyPublishedAt === null
        ? { firstReplyPublishedAt: repliedOnGoogleAt }
        : {}),
      commandRevision: sql<number>`${inboxItems.commandRevision} + 1`,
      updatedAt: recordedAt,
    })
    .where(
      and(
        eq(inboxItems.id, item.id),
        eq(inboxItems.organizationId, item.organizationId),
        eq(inboxItems.stateRevision, headRow.stateRevision),
        eq(inboxItems.status, 'open'),
      ),
    )
    .returning()
  if (!updatedItem) {
    throw inboxError(
      'revision_conflict',
      'Review Handling Cycle changed during reply close',
    )
  }
  return {
    item: inboxItemFromRow(updatedItem),
    cycleFact: lifecycleFactFor(decision.value.transition),
  }
}

/**
 * The rebuild may close the item it creates only on a permit for that exact
 * item showing a reply that answers the revision its first cycle opens on —
 * what `inbox.on-reply-observed` closes on. Anything else is a caller bug.
 */
function assertPermitAnswersNewItem(
  observation: ReviewCurrentReplyObservationPermit,
  item: InboxItem,
  anchor: ReviewCycleCreationAnchor,
): void {
  assertObservationMatchesItem(observation, item)
  if (
    item.sourceType !== 'review' ||
    !isAnsweringGoogleReply(observation) ||
    observation.materialReviewRevision !== anchor.materialReviewRevision
  ) {
    throw inboxError(
      'invalid_input',
      'Review observation permit does not answer the revision this item opens on',
    )
  }
}

type InsertItemIdempotent = (
  tx: Tx,
  item: InboxItem,
  anchor: HandlingCycleCreationAnchor,
) => Promise<Readonly<{ item: InboxItem; created: boolean }>>

/**
 * The rebuild's create for a review Google already answers, inside Review's
 * permit: insert the item and its first cycle, then close it as the consumer
 * would. The cycle opens no later than Google was seen answering, so Handling
 * History never shows the close before the open; the rows are stamped with
 * the repair's own time, never back-dated. An existing item is left alone.
 */
export async function insertReviewItemAnsweredOnGoogle(
  tx: Tx,
  input: Readonly<{
    item: InboxItem
    anchor: ReviewCycleCreationAnchor
    observation: ReviewCurrentReplyObservationPermit
    now: Date
  }>,
  insertItem: InsertItemIdempotent,
): Promise<Readonly<{ item: InboxItem; created: boolean }>> {
  const { anchor, observation, now } = input
  assertPermitAnswersNewItem(observation, input.item, anchor)
  const answeredAt = observation.observedAt
  const inserted = await insertItem(tx, input.item, {
    sourceRevision: anchor.materialReviewRevision,
    openedReason: 'review_observed',
    actorType: 'provider',
    triggerEventId: null,
    openedAt: answeredAt < now ? answeredAt : now,
  })
  if (!inserted.created) return inserted
  const rows = await lockReviewRowsForObservation(tx, inserted.item, observation)
  const closed = await closeReviewCycleOnGoogleReply(tx, {
    ...rows,
    item: inserted.item,
    observation,
    triggerEventId: null,
    recordedAt: answeredAt > now ? answeredAt : now,
  })
  return { item: closed.item, created: true }
}
