import { Building2 } from 'lucide-react'
import { Badge, type BadgeVariant } from '#/components/ui/badge'
import {
  TimelineConnector,
  TimelineContent,
  TimelineIndicator,
  TimelineItem,
} from '#/components/ui/timeline'
import { TONE_FILL, TONE_INK } from '#/components/ui/tone'
import type { ReplyPublicationCheckResult } from '#/contexts/reputation/public-api'
import { cn } from '#/shared/class-names/utils'
import { GoogleLinkedText } from '../../../inbox/ui/google-review-anchor'
import type { GoogleReviewLink } from '../../../inbox/ui/google-review-link'
import { MESSAGE_PROSE_CLASS } from '../../../inbox/ui/guest-message'
import { INBOX_CHIP_STATIC_CLASS } from '../../../inbox/ui/page/inbox-chip'
import { personInitials } from '../../../../../components/ui/person-initials'
import { ReplyCheckStatus } from './reply-check-status'
import { ReplyMessageActions, type ReplyOnScreen } from './reply-message-actions'
import { reviewedGate, type ReviewedShown, type ReviewedThread } from './reviewed-return'
import {
  presentReplyMessage,
  type ReplyMessageTone,
  type ReplyMessageView,
} from './reply-message-view'
import { useReplyDraftChecks } from '#/contexts/reputation/replies/ui/use-reply-draft-checks'
import { resolveReplyView, type ReplyData } from '../composer/reply-status-view'
import {
  useReplyCheckRun,
  useReplyFocusReturn,
} from '#/contexts/reputation/replies/ui/use-reply-check-run'
import { formatExactTime, formatRelativeTime } from '../../../inbox/ui/page/utils'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

// The approval chip names the pending decision. Its solid property disc
// stays distinct from a teammate’s amber note, even with the same initial.
const CHIP_VARIANT = {
  neutral: 'outline',
  positive: 'positive',
  negative: 'negative',
  accent: 'warn',
} as const satisfies Record<ReplyMessageTone, BadgeVariant>

const INDICATOR_TONE_CLASS: Readonly<Record<ReplyMessageTone, string>> = {
  neutral: '',
  positive: `border-transparent ${TONE_FILL.positive} ${TONE_INK.positive}`,
  negative: `border-transparent ${TONE_FILL.negative} ${TONE_INK.negative}`,
  accent: 'border-transparent bg-primary text-primary-foreground',
}

/**
 * The property's initial — ONE letter, the plan's `H` for Hotel Elegance — taken
 * from the name's first word through `personInitials`, the one Unicode-safe
 * helper (PR 2 fact), rather than a second `charAt(0)` that splits a surrogate
 * pair. A property is a brand, not a person: `HE` would read as a teammate's
 * initials on a rail where a note's author draws exactly that shape.
 *
 * No property name at all draws the building glyph v1 used, rather than the `P`
 * of the `Property` placeholder the box prints — a letter the property does
 * not have.
 */
function propertyInitial(propertyName: string | null): string | null {
  const firstWord = propertyName?.trim().split(/\s+/u)[0]
  return personInitials(firstWord)
}

/**
 * The action row's React key, which is also the state a reject's focus return
 * waits for: a reject that lands remounts the row under exactly this key.
 */
function actionRowKey(replyId: string, status: string): string {
  return `${replyId}:${status}`
}

/**
 * The reply as a confirmation names it: which reply, at which state revision.
 * A reply Google shows has no revision and offers no confirmation.
 */
function shownReply(reply: NonNullable<ReplyData>): ReplyOnScreen | null {
  return 'stateRevision' in reply
    ? { id: reply.id, stateRevision: reply.stateRevision }
    : null
}

export type { ReviewedThread } from './reviewed-return'

/** The reply a reviewed decision must describe; Google's own reply has none. */
function reviewedShown(reply: ReplyData): ReviewedShown | null {
  return reply && 'stateRevision' in reply
    ? {
        id: reply.id,
        reviewId: reply.reviewId,
        stateRevision: reply.stateRevision,
        publicationCycle: reply.publicationCycle,
      }
    : null
}

/**
 * One wrapping line, flowed as text so a long milestone starts beside the chip
 * and a phone needs two lines at most. The property is named by the article,
 * not printed.
 */
function ReplyHeader({ view }: Readonly<{ view: ReplyMessageView }>): ReactNode {
  return (
    <div className="min-w-0 text-xs leading-7 text-muted-foreground">
      <span className="text-sm font-semibold text-foreground">Your reply</span>{' '}
      <span className="mx-1 inline-block">
        <Badge variant={CHIP_VARIANT[view.tone]} className={INBOX_CHIP_STATIC_CLASS}>
          {view.chip}
        </Badge>
      </span>{' '}
      <ReplyMeta chip={view.chip} meta={view.meta} />
    </div>
  )
}

/**
 * The milestone's word is left out where the chip already says it. The spaces
 * around the dot do not break, so the time never starts a line on its own.
 */
function ReplyMeta({
  chip,
  meta,
}: Readonly<{ chip: string; meta: ReplyMessageView['meta'] }>): ReactNode {
  if (!meta) return null
  return (
    <p className="inline">
      {meta.label === chip ? null : `${meta.label}\u00a0·\u00a0`}
      <time
        className="whitespace-nowrap"
        dateTime={meta.at.toISOString()}
        title={formatExactTime(meta.at)}
      >
        {formatRelativeTime(meta.at)}
      </time>
    </p>
  )
}

function ReplyDetail({
  detail,
  googleLink,
}: Readonly<{
  detail: ReplyMessageView['detail']
  googleLink: GoogleReviewLink | null
}>): ReactNode {
  if (!detail) return null
  return (
    <p className={cn(MESSAGE_PROSE_CLASS, 'mt-2 text-xs text-muted-foreground')}>
      <GoogleLinkedText text={detail} link={googleLink} />
    </p>
  )
}

function ReplyReason({
  reason,
}: Readonly<{ reason: ReplyMessageView['reason'] }>): ReactNode {
  if (!reason) return null
  return (
    <p className={cn(MESSAGE_PROSE_CLASS, 'mt-2 text-xs text-muted-foreground')}>
      <span className="font-medium text-foreground">Reason:</span> {reason}
    </p>
  )
}

type Props = Readonly<{
  reply: ReplyData
  propertyName: string | null
  review?: Readonly<{ reviewerName: string | null; sourceDate: Date }>
  /**
   * Where "look at the review on Google" in the detail and check lines goes
   * (`googleReviewLink`); null or absent leaves those words plain text.
   */
  googleLink?: GoogleReviewLink | null
  isSaving: boolean
  /** Whether the pane's published-reply editor is open — see `ReplyMessageActions`. */
  isEditing: boolean
  /** Confirms the reply this message shows, at the state revision it shows. */
  onApprove: (expectedReply: ReplyOnScreen) => Promise<unknown>
  onCheckDraft?: (
    text: string,
  ) => Promise<import('#/contexts/reputation/library/contracts').ReplyDraftCheckDto>
  onReject: (reason?: string) => Promise<unknown>
  /** Resolves what the check found; see `useReplyCheckRun`. */
  onCheck: () => Promise<ReplyPublicationCheckResult>
  onRetry: () => Promise<unknown>
  onDeleteReply: () => Promise<unknown>
  onEditPublished: () => void
  onEditRejected: () => void
  /**
   * The server's reviewed decision for this reply, from the same held detail.
   * Absent keeps the legacy actions. Present, approval, retry and editing a
   * published reply need a matching current decision, and a return replaces
   * approval or retry; see `reviewedGate`.
   */
  reviewed?: ReviewedThread
}>

/** A successful rejection remounts the actions; return focus to its new control. */
function useReplyRejection(
  reply: ReplyData,
  isSaving: boolean,
  onReject: Props['onReject'],
  articleRef: RefObject<HTMLElement | null>,
): Props['onReject'] {
  const target = reply?.id ?? null
  const focus = useReplyFocusReturn(
    articleRef,
    target,
    reply ? actionRowKey(reply.id, reply.status) : null,
    isSaving,
  )
  return (reason) => {
    focus.cancel()
    return onReject(reason).then((result) => {
      if (target) focus.request(target, actionRowKey(target, 'rejected'))
      return result
    })
  }
}

/**
 * A sent reply appears here while the reply box that sent it goes away, so the
 * card takes the lost focus to the next step. Asked for while the reply is
 * still a draft, and held until approval is on offer: before that the first
 * control would be Reject.
 */
function useSentReplyFocus(
  reply: ReplyData,
  isSaving: boolean,
  approvable: boolean,
  articleRef: RefObject<HTMLElement | null>,
): void {
  const focus = useReplyFocusReturn(
    articleRef,
    reply?.id ?? null,
    reply ? actionRowKey(reply.id, reply.status) : null,
    isSaving || !approvable,
  )
  useEffect(() => {
    if (reply?.status !== 'draft') return
    focus.request(reply.id, actionRowKey(reply.id, 'pending_approval'))
  })
}

/** Draft checks matter only while this message can approve the draft. */
function useApprovalDraftChecks(
  reply: ReplyData,
  approvable: boolean,
  onCheckDraft: Props['onCheckDraft'],
) {
  return useReplyDraftChecks(reply?.text ?? '', approvable ? onCheckDraft : undefined)
}

function messageActionGate(
  view: ReturnType<typeof presentReplyMessage>,
  reply: Props['reply'],
  reviewed: Props['reviewed'],
) {
  return view
    ? reviewedGate({ actions: view.actions, reply: reviewedShown(reply), reviewed })
    : null
}

function publicationIdentity(
  propertyName: Props['propertyName'],
  review: Props['review'],
) {
  return {
    author: propertyName ?? 'Property',
    reviewName: review?.reviewerName ?? undefined,
    reviewTime: review ? formatExactTime(review.sourceDate) : undefined,
  }
}

/**
 * The property's reply as ONE message in the thread (plan row 6), in the same
 * grammar as the guest's message and an internal note: avatar slot, title,
 * one prose measure. It replaced seven components across eight branches, each
 * of which had invented its own heading, badge placement and action row.
 *
 * It renders its own `TimelineItem`, like `HistoryEventNode`, because a draft
 * renders NOTHING here and the rail forbids an item around nothing
 * (`ui/timeline.tsx`: an empty item still draws a disc and a connector). So the
 * null check stays inside, where `presentReplyMessage` already decides it, and
 * `inbox-thread.tsx` never has to ask first. Rendered outside a `Timeline`
 * (`reply-message.stories.tsx`) the item is a plain flex row whose connector
 * hides itself as the last child.
 *
 * The meta line is a TIMESTAMP ONLY. `ReplyView` carries `createdBy`,
 * `approvedBy` and `rejectedBy` as bare `UserId` and no name exists anywhere
 * in the payload, so "Submitted by <name>" has no data source without a server
 * change. A raw id is never rendered and a name is never invented.
 *
 * The title is a `span`, exactly as the author in `NoteMessage`: as an `h2` it
 * is identical on every reply, so it added a level to the outline that could
 * not tell one entry from another. The article's `aria-label` already names
 * this region, with the property.
 *
 * `ReplyMessageActions` is keyed by reply identity because this message sits at
 * a fixed position under a thread row keyed by the constant `'reply'`: without
 * the key React carries its local state — a half-typed rejection reason —
 * across a reply-state change and across a change of item. The check's pending
 * state and status line, and the focus repair after a check or a reject, live
 * HERE, above that key, for the same reason in reverse: they must survive the
 * remount the action's own result causes, and put focus back when that remount
 * takes the focused button.
 */

export function ReplyMessage({
  reply,
  propertyName,
  review,
  googleLink = null,
  isSaving,
  isEditing,
  onApprove,
  onCheckDraft,
  onReject,
  onCheck,
  onRetry,
  onDeleteReply,
  onEditPublished,
  onEditRejected,
  reviewed,
}: Props): ReactNode {
  const view = presentReplyMessage(resolveReplyView(reply))
  const gate = messageActionGate(view, reply, reviewed)
  const approvable = gate?.actions.includes('approve') === true
  const draftChecks = useApprovalDraftChecks(reply, approvable, onCheckDraft)
  const articleRef = useRef<HTMLElement>(null)
  const checkRun = useReplyCheckRun(reply, onCheck, articleRef)
  const reject = useReplyRejection(reply, isSaving, onReject, articleRef)
  useSentReplyFocus(reply, isSaving, approvable, articleRef)
  // A draft lives in the composer, so it is not a thread message at all.
  if (!view || !gate || !reply) return null

  // The item carries the property's name or nothing; without one the author is
  // the neutral noun rather than a blank.
  const { author, reviewName, reviewTime } = publicationIdentity(propertyName, review)

  return (
    <TimelineItem className="pb-4">
      <TimelineIndicator className={INDICATOR_TONE_CLASS[view.tone]}>
        {propertyInitial(propertyName) ?? <Building2 />}
      </TimelineIndicator>
      <TimelineConnector />
      <TimelineContent>
        <article
          ref={articleRef}
          aria-label={`Reply from ${author}`}
          className="min-w-0 rounded-xl border bg-card p-3 md:p-4"
        >
          <ReplyHeader view={view} />

          {/* `text-sm` carries its own line-height, so the caller that sets the
            type scale restates the leading the shared measure asks for. */}
          <p
            className={cn(
              MESSAGE_PROSE_CLASS,
              'mt-3 text-sm leading-relaxed text-foreground md:text-[15px]',
            )}
          >
            {reply.text}
          </p>

          <ReplyDetail detail={view.detail} googleLink={googleLink} />

          {/* A colleague's words, labelled as such. Unprefixed, an authored
            reason sits in the same muted slot and the same type as RepKey's own
            failure sentences, and a reader cannot tell person from product. */}
          <ReplyReason reason={view.reason} />

          <ReplyMessageActions
            key={actionRowKey(reply.id, reply.status)}
            actions={gate.actions}
            returnOffer={gate.offer}
            reviewedNotice={gate.notice}
            propertyName={author}
            reviewName={reviewName}
            reviewTime={reviewTime}
            text={reply.text}
            replacesLiveReply={'liveGoogleReply' in reply}
            shown={shownReply(reply)}
            isSaving={isSaving}
            isChecking={checkRun.isChecking}
            isEditing={isEditing}
            onApprove={onApprove}
            draftChecks={draftChecks}
            onReject={reject}
            onCheck={checkRun.check}
            onRetry={onRetry}
            onDeleteReply={onDeleteReply}
            onEditPublished={onEditPublished}
            onEditRejected={onEditRejected}
          />
          <ReplyCheckStatus message={checkRun.statusMessage} googleLink={googleLink} />
        </article>
      </TimelineContent>
    </TimelineItem>
  )
}
