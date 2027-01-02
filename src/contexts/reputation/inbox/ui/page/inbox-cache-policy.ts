// InboxCachePolicy — deep module owning the inbox cache-invalidation policy.
//
// The inbox hooks/pages no longer know:
//   - the query-key topology (detail/notes/history are SIBLINGS per
//     item, so each is invalidated by name rather than through a prefix)
//   - that Handling History commits in the command's own transaction and so
//     is invalidated immediately
//   - which folder caches (lists / counts / last-visit-count) go stale when an
//     item moves between folders
//   - the reply-poll predicate (poll while a reply publish is pending; while
//     automatic Google checks still own an uncertain publish, the detail polls
//     each minute and the list reads at the next automatic check's due time)
//   - where a reply command's result belongs: the cached item of the review
//     the command named, not whichever item is open when it settles
//
// Lives in reputation/inbox/ui/page/ (not shared/queries/) because the write-through
// reply type comes from the inbox context — shared must not import a context.

import { type InfiniteData, type QueryClient } from '@tanstack/react-query'
import { matchesExpectedReply, type ReplyRevision } from '#/shared/reply/reply-revision'
import { savedReplyFields } from '../../../replies/saved-reply.contracts'
import type { ReplyEditorDetails } from '../../../replies/reply-editor-inputs.contracts'
import { dashboardKeys, inboxKeys } from '#/shared/queries/query-keys'
import { isUncertainReplyStillChecked } from '#/shared/domain/reply-queue-stage'
import {
  refreshAfterPendingReads,
  rereadAfterGoogleReplyFound,
} from './inbox-google-check-cache'
import type {
  FeedbackHandlingCommandResult,
  InboxItem,
  InboxItemDetailResult,
  ReplyPublicationCheckOutcome,
} from '#/contexts/reputation/public-api'

export type InboxReplyCacheChange = Readonly<{
  kind: 'draft_saved' | 'state_changed'
  /** A Google check may have replaced or removed the previous live text. */
  googleCheckOutcome?: ReplyPublicationCheckOutcome
  reviewed?: Readonly<{ before: ReplyRevision | null; after: ReplyEditorDetails }>
  reply: InboxItemDetailResult['reply']
  /**
   * The review the command was issued for, read from the command's own input.
   * Never the pane's current item: the pane builds one reply command family
   * and is not remounted per item, so a pending mutation settles through the
   * options of whatever item is open by then (query-core mutationObserver.ts
   * `setOptions` hands a pending mutation the new options).
   */
  reviewId: string
}>

/** Poll cadence while a detail reply still has a bounded background owner. */
export const REPLY_POLL_INTERVAL_MS = 3000

/**
 * The paged, enriched list is five times heavier than a detail read. A 15s
 * cadence keeps manager-visible progress current without issuing it every 3s.
 */
export const INBOX_LIST_REPLY_POLL_INTERVAL_MS = 15_000

/**
 * D8: cadence while an uncertain publish (publish_failed + ambiguous) still has
 * a reconcile_due_at. The server reads Google on a ladder of 15 minutes to 72
 * hours (`AMBIGUOUS_RECONCILE_LADDER_MS`), so a one-minute read is ample and
 * cheap; the in-flight age ceiling does not apply because the due time itself
 * says a background owner remains, and each read refreshes that evidence.
 */
export const UNCERTAIN_REPLY_POLL_INTERVAL_MS = 60_000

/**
 * How long past its due time a still-checked row keeps the LIST polling: two
 * runs of the sweep that advances it (`reconcile-ambiguous-publications`,
 * `schedule: 'every:300000'` in src/shared/jobs/job-definitions.ts). A row still unmoved
 * after that has a stalled sweep, which no browser read can advance.
 */
export const UNCERTAIN_REPLY_LIST_DUE_SLACK_MS = 10 * 60_000

/**
 * Browser-side ceiling for in-flight polling. An approved publication leaves
 * the in-flight states within about 25 minutes: the 15-minute propagation grace
 * for an uncertain send or an accepted write
 * (`UNCERTAIN_SEND_PROPAGATION_GRACE_MS`, `PROVIDER_OBSERVATION_PROPAGATION_GRACE_MS`)
 * or the 20-minute recovery delay, plus the five-minute sweep. After that it is
 * published, not published, or an uncertain publish with its own slower cadence.
 */
export const REPLY_POLL_MAX_AGE_MS = 30 * 60 * 1000

export const POLLED_PUBLICATION_STATES: Readonly<Record<string, true>> = {
  requested: true,
  authorized: true,
  sending: true,
  pending_observation: true,
}

type ReplyPollingCandidate = Readonly<{
  status: string
  publicationState?: string | null
  /** Absent on a Google-observed reply, which nothing polls. */
  reconcileDueAt?: Date | string | null
  updatedAt: Date | string
}>

function isReplyStillCheckedAutomatically(reply: ReplyPollingCandidate): boolean {
  return isUncertainReplyStillChecked({
    ...reply,
    publicationState: reply.publicationState ?? null,
  })
}

/** Active publication ownership, without applying the browser age ceiling. */
function isReplyPublicationInFlight(
  reply: ReplyPollingCandidate | null | undefined,
): boolean {
  return (
    reply?.status === 'approved' &&
    !!reply.publicationState &&
    Object.hasOwn(POLLED_PUBLICATION_STATES, reply.publicationState)
  )
}

/**
 * Any background owner still advancing the reply, in flight or on the
 * automatic read ladder, without the browser age ceiling. List settlement
 * detection uses it: a row leaving this set may have changed queues.
 */
export function isReplyPolled(reply: ReplyPollingCandidate | null | undefined): boolean {
  return (
    !!reply &&
    (isReplyPublicationInFlight(reply) || isReplyStillCheckedAutomatically(reply))
  )
}

function timeMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value)
}

function isReplyWithinPollingAge(reply: ReplyPollingCandidate, nowMs: number): boolean {
  const updatedAtMs = timeMs(reply.updatedAt)
  return Number.isFinite(updatedAtMs) && nowMs - updatedAtMs < REPLY_POLL_MAX_AGE_MS
}

// Poll only while a registered background component can still advance the
// publication. The worker/reconciler deadline is 25 minutes; the browser stops
// in-flight polling after 30 minutes even if a stale cache snapshot never
// observes settlement. An uncertain publish still on the automatic read ladder
// polls every minute; terminal ambiguity and every other state do not poll.
export function replyRefetchInterval(
  reply: ReplyPollingCandidate | null | undefined,
  nowMs = Date.now(),
): number | false {
  if (!reply) return false
  if (isReplyPublicationInFlight(reply)) {
    return isReplyWithinPollingAge(reply, nowMs) ? REPLY_POLL_INTERVAL_MS : false
  }
  return isReplyStillCheckedAutomatically(reply)
    ? UNCERTAIN_REPLY_POLL_INTERVAL_MS
    : false
}

/**
 * A still-checked row changes only when the sweep reads it at its due time, so
 * the list reads then rather than every minute: a list read re-reads every
 * loaded page, and a 72-hour ladder at one read a minute is ~4,300 of them. At
 * or past the due time it reads each minute while the sweep takes the row, and
 * stops once the row is `UNCERTAIN_REPLY_LIST_DUE_SLACK_MS` overdue. The open
 * detail pane keeps D8's one-minute cadence (`replyRefetchInterval`): it is
 * one cheap read, and it is where a manager watches the reply.
 */
function listRowRefetchInterval(
  reply: ReplyPollingCandidate | null | undefined,
  nowMs: number,
): number | false {
  if (!reply) return false
  if (isReplyPublicationInFlight(reply)) {
    return isReplyWithinPollingAge(reply, nowMs)
      ? INBOX_LIST_REPLY_POLL_INTERVAL_MS
      : false
  }
  if (!isReplyStillCheckedAutomatically(reply) || !reply.reconcileDueAt) return false
  const untilDueMs = timeMs(reply.reconcileDueAt) - nowMs
  if (!Number.isFinite(untilDueMs) || untilDueMs < -UNCERTAIN_REPLY_LIST_DUE_SLACK_MS) {
    return false
  }
  return Math.max(UNCERTAIN_REPLY_POLL_INTERVAL_MS, untilDueMs)
}

/** Poll the loaded rows at the fastest cadence any one of them needs. */
export function inboxListReplyRefetchInterval(
  items: ReadonlyArray<Pick<InboxItem, 'replyState'>> | null | undefined,
  nowMs = Date.now(),
): number | false {
  let interval: number | false = false
  for (const { replyState } of items ?? []) {
    const rowInterval = listRowRefetchInterval(replyState, nowMs)
    if (rowInterval !== false && (interval === false || rowInterval < interval)) {
      interval = rowInterval
    }
  }
  return interval
}

/**
 * Every loaded page at once. Taking the first page that polls let a slow
 * still-checked row on page 1 set the cadence for an in-flight row on page 2.
 */
export function inboxListPagesRefetchInterval(
  pages:
    | ReadonlyArray<Readonly<{ items: ReadonlyArray<Pick<InboxItem, 'replyState'>> }>>
    | undefined,
  nowMs = Date.now(),
): number | false {
  return inboxListReplyRefetchInterval(
    (pages ?? []).flatMap((page) => page.items),
    nowMs,
  )
}

/** What a polled detail read said about its reply, for change detection. */
export type ReplyPublicationObservation = Readonly<{
  itemId: string
  status: string | null
  publicationState: string | null
  isPolled: boolean
}>

export function observeReplyPublication(
  itemId: string,
  reply: ReplyPollingCandidate | null | undefined,
): ReplyPublicationObservation {
  return {
    itemId,
    status: reply?.status ?? null,
    publicationState: reply?.publicationState ?? null,
    isPolled: isReplyPolled(reply),
  }
}

/**
 * True when a background read moved a reply a background owner was advancing
 * (in flight or still checked, `isReplyPolled`): its status or publication
 * state changed on the same item. That can move the item
 * between queues (Waiting for Google ⇄ Needs reply), so lists and counts are
 * stale. First reads, selection changes and replies nothing polls are not
 * transitions; mutation results are recorded before they reach the cache.
 */
export function polledReplyPublicationChanged(
  previous: ReplyPublicationObservation | null,
  current: ReplyPublicationObservation,
): boolean {
  return (
    previous !== null &&
    previous.isPolled &&
    previous.itemId === current.itemId &&
    (previous.status !== current.status ||
      previous.publicationState !== current.publicationState)
  )
}

// ── Folder caches ───────────────────────────────────────────────
// A status change moves the item between folders → sibling list caches,
// folder-count badges, and the global new-count badge are all stale.

/**
 * Overview and the property list name and count the open work of these folders.
 * Neither is on screen beside the Inbox, so they are only marked old: the next
 * visit reads them again, and no request is sent from here.
 */
function markPropertyPagesOld(qc: QueryClient): void {
  for (const queryKey of [dashboardKeys.properties(), dashboardKeys.fleets()])
    void qc.invalidateQueries({ queryKey, refetchType: 'none' })
}

/** Resolves once the lists on screen have been re-read. */
function invalidateFolderCaches(qc: QueryClient): Promise<void> {
  const listsReread = qc.invalidateQueries({ queryKey: inboxKeys.lists() })
  invalidateFolderSummaryCaches(qc)
  return listsReread
}

function invalidateFolderSummaryCaches(qc: QueryClient): void {
  qc.invalidateQueries({ queryKey: inboxKeys.counts() })
  qc.invalidateQueries({ queryKey: inboxKeys.lastVisitCount() })
  markPropertyPagesOld(qc)
}

// One detail read can both close the item and confirm its reply. The two
// observers run together and refresh the same queues and counts.
const refreshingQueues = new WeakSet<QueryClient>()

function refreshReplyQueues(qc: QueryClient): void {
  if (refreshingQueues.has(qc)) return
  refreshingQueues.add(qc)
  queueMicrotask(() => refreshingQueues.delete(qc))
  refreshAfterPendingReads(qc, { queryKey: inboxKeys.lists() })
  void qc.invalidateQueries({ queryKey: inboxKeys.counts() })
  markPropertyPagesOld(qc)
}

/**
 * The Handling History row is written in the SAME transaction as the command
 * that caused it, so by the time a command's `onSuccess` runs the new event is
 * already readable — no lag. The detail thread reads
 * `history(id)` and nothing else refreshes it: a command's result is
 * write-through patched into `detail(id)`, and the four item reads are
 * siblings rather than descendants of it (`query-keys.ts`), so even a path that
 * does re-read a detail (`onReplyCommandFailed`) never carries the refresh.
 */
function invalidateHistory(qc: QueryClient, id: string): void {
  qc.invalidateQueries({ queryKey: inboxKeys.history(id) })
}

/** Where `detail(id)` holds the item id. */
const DETAIL_ID_INDEX = inboxKeys.detail('').length - 1

/**
 * The ids of the cached items whose review is `reviewId`. A reply belongs to a
 * review, so this is where a reply command's result goes — found by the
 * detail's own `item.sourceId`, the same field the pane reads the command's
 * `reviewId` from (inbox-detail-content.tsx `useReplyActions`). `details()`
 * matches item details only: notes and history are its siblings.
 */
function cachedItemIdsForReview(qc: QueryClient, reviewId: string): string[] {
  return qc
    .getQueriesData<InboxItemDetailResult>({ queryKey: inboxKeys.details() })
    .filter(([, detail]) => detail?.item.sourceId === reviewId)
    .map(([key]) => String(key[DETAIL_ID_INDEX]))
}

// A retry can already have read another writer’s later revision.
function isOlderDraftSave(
  current: InboxItemDetailResult['reply'],
  { kind, reply }: InboxReplyCacheChange,
) {
  return (
    kind === 'draft_saved' &&
    current &&
    'stateRevision' in current &&
    reply &&
    'stateRevision' in reply &&
    (current.id === reply.id
      ? current.stateRevision > reply.stateRevision
      : current.status === 'draft')
  )
}

function matchesReviewedCacheBase(
  old: InboxItemDetailResult,
  { before, after }: NonNullable<InboxReplyCacheChange['reviewed']>,
): boolean {
  const { item, reply, replyEditor } = old
  if (
    item.propertyId !== after.propertyId ||
    item.sourceId !== after.reviewId ||
    old.replyInputVersion !== after.replyInputVersion ||
    replyEditor?.status !== 'current' ||
    !matchesExpectedReply(replyEditor.expectedReply, before) ||
    replyEditor.voiceVersion !== after.voiceVersion ||
    replyEditor.profileVersion !== after.profileVersion ||
    replyEditor.catalogueVersion !== after.catalogueVersion
  )
    return false
  return reply ? 'stateRevision' in reply && matchesExpectedReply(reply, before) : !before
}

// A draft save or submission returns only the edited row. Keep the public
// wording until an authorized detail read or publication replaces it.
function withLiveReply(
  previous: InboxItemDetailResult['reply'],
  next: InboxItemDetailResult['reply'],
) {
  if (!previous || previous.kind === 'google_observation' || !previous.liveGoogleReply)
    return next
  if (!next) return previous.liveGoogleReply
  return next.status !== 'published' && next.id === previous.id
    ? { ...next, liveGoogleReply: previous.liveGoogleReply }
    : next
}

// A check can confirm that someone else answered without returning their
// words. An empty reply normally opens the editor. Wait for the detail read
// to replace this cache entry before offering any reply actions.
type CachedDetail = InboxItemDetailResult & {
  awaitingGoogleReply?: { previousErrors: number }
}

// A command can update part of the detail after its read failed. Preserve
// the read failure (including a required reload) until a fresh read succeeds.
export function patchCachedDetail(
  qc: QueryClient,
  id: string,
  update: (detail: CachedDetail | undefined) => CachedDetail | undefined,
) {
  const queryKey = inboxKeys.detail(id)
  const query = qc.getQueryCache().find<CachedDetail>({ queryKey, exact: true })
  if (query?.state.status === 'error') {
    if (query.state.data) query.setState({ data: update(query.state.data) })
    return
  }
  qc.setQueryData<CachedDetail>(queryKey, update)
}

export function awaitingGoogleReply(detail: CachedDetail | undefined) {
  return detail?.awaitingGoogleReply
}

function patchReply(qc: QueryClient, change: InboxReplyCacheChange): void {
  for (const itemId of cachedItemIdsForReview(qc, change.reviewId)) {
    const queryKey = inboxKeys.detail(itemId)
    const state = qc.getQueryState<InboxItemDetailResult>(queryKey)
    const before = state?.data
    patchCachedDetail(qc, itemId, (old) => {
      if (!old) return old
      if (change.googleCheckOutcome === 'different_reply_on_google')
        return {
          ...old,
          reply: null,
          awaitingGoogleReply: { previousErrors: state?.errorUpdateCount ?? 0 },
        }
      if (change.reviewed) {
        if (!matchesReviewedCacheBase(old, change.reviewed)) return old
        const { after } = change.reviewed
        const row = change.reply
        if (
          row &&
          (row.kind === 'google_observation' ||
            row.status !== 'draft' ||
            row.source !== 'internal' ||
            row.reviewId !== after.reviewId ||
            row.publicationCycle !== after.observedCycle ||
            !matchesExpectedReply(row, after.expectedReply))
        )
          return old
        if (!row && (after.expectedReply || after.action || after.observedCycle !== null))
          return old
        // Project again at the shared boundary, even when a caller hands us
        // a structurally assignable response that also carries a receipt.
        return {
          ...old,
          reply: withLiveReply(old.reply, row ? savedReplyFields(row) : null),
          replyEditor: after,
        }
      }
      if (isOlderDraftSave(old.reply, change)) return old
      return {
        ...old,
        reply: change.googleCheckOutcome
          ? change.reply
          : withLiveReply(old.reply, change.reply),
      }
    })
    // Neither the restarted draft after Delete nor the current public
    // wording after a Google check comes back with the command.
    const hadLiveReply = before?.reply && 'liveGoogleReply' in before.reply
    if (
      before?.replyEditor ||
      change.googleCheckOutcome ||
      (hadLiveReply && !change.reply)
    )
      void qc.invalidateQueries({ queryKey, exact: true })
    if (
      change.googleCheckOutcome === 'live_on_google' ||
      change.googleCheckOutcome === 'different_reply_on_google'
    )
      rereadAfterGoogleReplyFound(qc, itemId, 'started')
  }
}
/**
 * Command snapshots deliberately omit list/detail enrichments. They are
 * authoritative for every other field, including explicit nulls.
 */
export function mergeInboxCommandItem(cached: InboxItem, command: InboxItem): InboxItem {
  return {
    ...cached,
    ...command,
    rating: cached.rating,
    snippet: cached.snippet,
    reviewSourceRevision: cached.reviewSourceRevision,
    reviewerName: cached.reviewerName,
    propertyName: cached.propertyName,
    contentAvailability: cached.contentAvailability,
    unavailableReason: cached.unavailableReason,
    reviewLanguageCode: cached.reviewLanguageCode,
    attention: cached.attention,
  }
}

function patchItem(qc: QueryClient, item: InboxItem): void {
  patchCachedDetail(qc, item.id, (old) =>
    old ? { ...old, item: mergeInboxCommandItem(old.item, item) } : old,
  )
}

type InboxListCache = InfiniteData<Readonly<{ items: ReadonlyArray<InboxItem> }>>

/** The item's fence brought forward to `commandRevision`, and never back. */
const withCommandRevision =
  (id: string, commandRevision: number) =>
  <T extends InboxItem>(item: T): T =>
    item.id === id && item.commandRevision < commandRevision
      ? { ...item, commandRevision }
      : item

/**
 * A command left the item on `commandRevision`: bring its row up to it in every
 * cached list. The detail is one cached copy of the item; each list holds
 * another, one per queue and filter the manager has opened, and the bulk
 * commands take their fence from those rows (`buildBulkReopenCommands`), not
 * from the detail. A row left behind is refused by the server on the next bulk
 * command that includes it, and a bulk assign is refused whole.
 *
 * Written through rather than re-read: a list read is the heaviest request the
 * Inbox makes, and the revision is the only thing on the row that a note or a
 * correction changes and a command reads. Forward only, because a read that
 * landed meanwhile may already hold a newer one.
 *
 * A command is not a verified list read. Patch only the data of a successful
 * list: `setQueryData` would turn a refused Customer voice list back into a
 * success, count a read after mount and cancel any pending invalidation.
 *
 * A list read already in flight when the command lands (the reply poll, "Load
 * more") can put the older revision back on the row. A bulk assign refused for
 * it re-reads the list (`use-inbox-bulk-commands.ts`), so the next try works.
 */
function advanceListRowFence(qc: QueryClient, id: string, commandRevision: number): void {
  const advance = withCommandRevision(id, commandRevision)
  for (const query of qc.getQueryCache().findAll({ queryKey: inboxKeys.lists() })) {
    if (query.state.status !== 'success') continue
    const list = query.state.data as InboxListCache | undefined
    const isBehind = list?.pages.some((page) =>
      page.items.some((item) => item.id === id && item.commandRevision < commandRevision),
    )
    if (!list || !isBehind) continue
    const pages = list.pages.map((page) => ({ ...page, items: page.items.map(advance) }))
    query.setState({ data: { ...list, pages } })
  }
}

// ── The policy ──────────────────────────────────────────────────

export const inboxCachePolicy = {
  /** The server confirmed a successful Inbox visit watermark. */
  async onInboxVisited(qc: QueryClient): Promise<void> {
    await qc.invalidateQueries({ queryKey: inboxKeys.lastVisitCount() })
  },

  /**
   * A bulk command settled: a reopen (complete or partial), an assignment, or
   * an assignment the server refused whole because one row was behind. None of
   * them returns item snapshots, so every Inbox folder projection is re-read,
   * and the rows carry what the server holds before the next bulk command.
   * Resolves once the list on screen has been re-read, for the caller that
   * must not offer its command again before then.
   */
  onBulkCommandSettled(qc: QueryClient): Promise<void> {
    return invalidateFolderCaches(qc)
  },

  /**
   * A status command returned the authoritative Inbox item snapshot. Close,
   * reopen, assign, escalate and resolve-escalation all land here, and every
   * one of them appends a Handling History row, so the detail thread is stale
   * the moment this resolves.
   */
  onItemStatusChanged(qc: QueryClient, item: InboxItem): void {
    patchItem(qc, item)
    // The lists are re-read below; until that read lands their rows would
    // still send the revision this command just spent.
    advanceListRowFence(qc, item.id, item.commandRevision)
    invalidateHistory(qc, item.id)
    invalidateFolderCaches(qc)
  },

  /**
   * A private-feedback handling command carries both authoritative surfaces.
   * Initial completion moves folders; a correction only advances the command
   * fence and append-only outcome history.
   */
  onFeedbackHandlingChanged(
    qc: QueryClient,
    result: FeedbackHandlingCommandResult,
    statusChanged: boolean,
  ): void {
    patchCachedDetail(qc, result.item.id, (old) =>
      old
        ? {
            ...old,
            item: mergeInboxCommandItem(old.item, result.item),
            feedbackHandling: result.feedbackHandling,
          }
        : old,
    )
    // A correction writes a new append-only outcome revision without moving
    // folders, so history goes stale on BOTH branches — before the early
    // return, not after it. So does the row's fence, and after a correction no
    // list is re-read to bring it forward.
    advanceListRowFence(qc, result.item.id, result.item.commandRevision)
    invalidateHistory(qc, result.item.id)
    if (!statusChanged) return
    invalidateFolderCaches(qc)
  },

  /**
   * A reply command returned the authoritative detail snapshot. Draft
   * autosaves remain detail-only; every workflow transition refreshes governed
   * list state so approval chips and publication polling start immediately.
   */
  onReplyChanged(qc: QueryClient, change: InboxReplyCacheChange): void {
    patchReply(qc, change)
    if (change.kind === 'state_changed') refreshReplyQueues(qc)
  },

  /**
   * Whether a reply command's result is about the item `id` — the one the
   * pane has open when the command settles. False when the manager moved to
   * another item while it was in flight, so nothing about that result may be
   * recorded or said as if it were this item's.
   */
  isReplyChangeForItem(qc: QueryClient, id: string, change: InboxReplyCacheChange) {
    const detail = qc.getQueryData<InboxItemDetailResult>(inboxKeys.detail(id))
    return detail?.item.sourceId === change.reviewId
  },

  /**
   * A reply command a manager issued was refused or failed: submit, confirm,
   * reject, delete, retry, edit or "Check Google again". The usual cause of a
   * refusal is a pane that is behind: another manager or tab already moved the
   * reply (rejected it, rewrote it, published it, took it out of every
   * checkable state, `check-reply-publication.server.ts` NOTHING_TO_CHECK), and
   * nothing polls a reply that waits for a person (`replyRefetchInterval`). So
   * the review's detail, the lists and the counts are re-read, and the pane
   * shows the reply as it is instead of offering the refused command again.
   *
   * One re-read for the whole family. A refused Confirm & publish is no other
   * case: its confirmation names the reply and state revision the dialog was
   * opened on, the server refuses it once the stored reply is another one or
   * has moved on, and what the manager needs next is the reply as it is, to
   * read it and confirm that one by reopening the dialog.
   *
   * This read replaces the thread message's action row and can close the
   * editor, and the two confirmations are drawn inside them. The cache is
   * re-read at once all the same; it is the pane that keeps the reply it shows
   * until an open confirmation is dismissed
   * (`use-reply-confirmation-hold.ts`), so the refusal is still in its dialog
   * when the read lands.
   */
  async onReplyCommandFailed(qc: QueryClient, reviewId: string): Promise<void> {
    const reads = cachedItemIdsForReview(qc, reviewId).map((itemId) =>
      qc.invalidateQueries({ queryKey: inboxKeys.detail(itemId), exact: true }),
    )
    refreshReplyQueues(qc)
    await Promise.all(reads)
  },

  /**
   * A feedback-handling command was refused or failed. Its four fences
   * (command revision, cycle, source and state revision) are read from the
   * detail, and it is never re-sent against a newer state
   * (`use-feedback-handling-mutations.ts`), so a refusal means the detail is
   * behind and stays behind: another manager recorded an outcome, a note moved
   * the revision, the guest wrote again. The item, its history and the folders
   * are re-read, and the next attempt is made against what the server holds.
   */
  onFeedbackHandlingFailed(qc: QueryClient, id: string): void {
    // A new internal note also advances the command revision.
    qc.invalidateQueries({ queryKey: inboxKeys.notes(id), exact: true })
    qc.invalidateQueries({ queryKey: inboxKeys.detail(id), exact: true })
    invalidateHistory(qc, id)
    invalidateFolderCaches(qc)
  },

  /**
   * A note was added. The note command advances the Inbox command revision in
   * the same transaction, so carry that authoritative fence forward before a
   * manager can issue another command — from the still-open detail view, or
   * from the list with a bulk command that includes this row.
   */
  onNoteAdded(qc: QueryClient, id: string, resultingCommandRevision: number): void {
    const advance = withCommandRevision(id, resultingCommandRevision)
    patchCachedDetail(qc, id, (old) => (old ? { ...old, item: advance(old.item) } : old))
    advanceListRowFence(qc, id, resultingCommandRevision)
    qc.invalidateQueries({ queryKey: inboxKeys.notes(id) })
  },

  /**
   * A detail poll saw its reply change status or publication state (D8). The
   * item may have moved queues, so the lists and queue counts are stale; the
   * detail query already holds the new read and is not invalidated.
   */
  onPolledReplyChanged(qc: QueryClient): void {
    refreshReplyQueues(qc)
  },

  /**
   * A reply observed by list polling settled or left the loaded folder.
   * The list query already owns that refetch; invalidating it here would loop.
   */
  onListReplySettled(qc: QueryClient): void {
    invalidateFolderSummaryCaches(qc)
  },

  /**
   * The item's status changed server-side (detected while polling — e.g. a
   * published reply auto-closed the item). The server wrote that transition's
   * Handling History row in the same transaction as the status flip, so the
   * thread is stale too — and polling stops the moment the reply settles, so
   * nothing later would refetch it.
   */
  onItemFolderChanged(qc: QueryClient, id: string): void {
    invalidateHistory(qc, id)
    refreshReplyQueues(qc)
    void qc.invalidateQueries({ queryKey: inboxKeys.lastVisitCount() })
  },
} as const

export type InboxCachePolicy = typeof inboxCachePolicy
