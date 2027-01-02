// Feed notification surface — port for resolving inbox-item facts (ADR 0022).
// Self-contained DTOs: returns branded ids and content-free facts, exposes no
// inbox internals (mirrors the UserLookupPort convention, ADR 0008).
import type { ReviewId, OrganizationId, InboxItemId, UserId } from '#/shared/domain/ids'

/**
 * The render facts a notification needs about an inbox item (ADR 0046 r.8).
 *
 * Content-free by construction: the item's snippet, reviewer name, media, and
 * Google/provider rating are deliberately NOT here and must never be added.
 * A locally collected Portal rating may cross; `propertyName` is
 * tenant-authored, and `createdAt` only yields an age. The events themselves
 * carry ids only, which is why this seam exists.
 */
export type InboxItemFacts = Readonly<{
  propertyId: string
  /** Portal attribution for private feedback; null for Google reviews or missing sources. */
  portalId: string | null
  /** Current explicit Inbox assignee, independent from manager responsibility. */
  assignedTo: UserId | null
  /** Tenant-authored property name. Null when the property row is gone. */
  propertyName: string | null
  /** Locally collected Portal stars, or null for reviews/unrated feedback. */
  guestRating: number | null
  /** 'review' (Google-sourced) or 'feedback' (portal-sourced). */
  sourceType: string
  /** When the item entered the inbox. */
  createdAt: Date
}>

/**
 * Exact current Handling Cycle authority used by durable notification
 * admission and revalidated again when the queued notification is delivered.
 * It intentionally carries identifiers and workflow revisions only.
 */
export type HandlingCycleNotificationFacts = InboxItemFacts &
  Readonly<{
    sourceId: string
    currentCycleNumber: number
    currentSourceRevision: number
    stateRevision: number
    status: 'open' | 'closed'
  }>

/**
 * Exact current Response Target reminder authority. The tuple in the durable
 * event is looked up again before fan-out and again before materialization so
 * a completed target, superseded cycle, or changed responsibility cannot
 * produce a stale notification.
 */
export type ResponseTargetReminderNotificationFacts = HandlingCycleNotificationFacts &
  Readonly<{
    sourceType: 'review' | 'feedback'
    targetKind: 'google_review_response' | 'private_feedback_handling'
    reminderKind: 'halfway' | 'target_passed'
    scheduledFor: Date
    /**
     * The target time itself — what the reminder is about. Read from the same
     * immutable snapshot the slot belongs to, so it is the target the reader
     * is being reminded of and not a later policy's.
     */
    dueAt: Date
  }>

export type ResponseTargetReminderNotificationLookup = Readonly<{
  inboxItemId: InboxItemId
  organizationId: OrganizationId
  cycleNumber: number
  targetKind: 'google_review_response' | 'private_feedback_handling'
  reminderKind: 'halfway' | 'target_passed'
  scheduledFor: Date
}>

export type InboxItemLookupPort = Readonly<{
  /** Resolve the inbox-item id for a review (sourceType=review, sourceId=reviewId).
   *  Null when the review's inbox item has been hard-deleted. */
  findInboxItemByReviewId(
    reviewId: ReviewId,
    orgId: OrganizationId,
  ): Promise<InboxItemId | null>

  /** Render facts for one inbox item. Null when the item is gone. */
  findInboxItemFacts(
    inboxItemId: InboxItemId,
    orgId: OrganizationId,
  ): Promise<InboxItemFacts | null>

  /**
   * Whether the item arrived as Google history: its first Handling Cycle's
   * Response Target was observed as `historical_onboarding`, a past review an
   * import brought in. History is never announced as new (ADR 0046). False
   * for private feedback, a live or legacy Review, and an item that is gone.
   */
  isHistoricalOnboardingItem(
    inboxItemId: InboxItemId,
    orgId: OrganizationId,
  ): Promise<boolean>

  /** Resolve the current source cycle/head together with content-free item facts. */
  findHandlingCycleNotificationFacts(
    inboxItemId: InboxItemId,
    orgId: OrganizationId,
  ): Promise<HandlingCycleNotificationFacts | null>

  /** Resolve one released reminder only while its exact target remains active. */
  findResponseTargetReminderNotificationFacts(
    input: ResponseTargetReminderNotificationLookup,
  ): Promise<ResponseTargetReminderNotificationFacts | null>

  /**
   * Everyone who has written a note on this item. Identifiers only — the note
   * text never crosses this seam — so a later note can reach the people
   * already talking about the item (I15).
   */
  findNoteAuthors(
    inboxItemId: InboxItemId,
    orgId: OrganizationId,
  ): Promise<ReadonlyArray<UserId>>

  /**
   * When the current wait began: the start of the current Handling Cycle's
   * measured Response Target. Null when nothing is waiting — the item is
   * closed, the target was met, or it is not measured.
   */
  findWaitingSince(inboxItemId: InboxItemId, orgId: OrganizationId): Promise<Date | null>

  /**
   * How many of a Property's Google review items are open right now — still
   * owed a reply. It is the second number the import summary carries (ADR
   * 0046, amended 2026-09-24), and it counts the history an import brought in
   * as well as live reviews, because both are work waiting on the reader.
   * Older reviews (shared/db/older-reviews.ts) are left out.
   *
   * Deliberately NOT restricted to `measured` targets: performance
   * eligibility decides what the analytics measure, not what somebody owes an
   * answer to. Counted when the notice is built, not when the import ended,
   * because an Inbox item is projected asynchronously from `review.created` —
   * see the adapter and CONTEXT.md.
   */
  countOpenReviewItemsForProperty(
    propertyId: string,
    orgId: OrganizationId,
  ): Promise<number>

  /**
   * Whether a review fact recorded for this Property at or before `recordedAt`
   * has yet to reach the Inbox: its item not projected, or a reply
   * observation not yet applied. Until it has, the open count above is not
   * an answer about that moment — too low for items still coming, too high
   * for replies still waiting to close theirs.
   */
  hasPendingReviewProjections(
    propertyId: string,
    orgId: OrganizationId,
    recordedAt: Date,
  ): Promise<boolean>
}>
