import { useId } from 'react'
import { ButtonGroup } from '#/components/ui/button-group'
import { useIsMobile } from '#/components/hooks/use-mobile'
import { cn } from '#/shared/class-names/utils'
import { CASE_GROUP_CLASS, type CasePart } from './inbox-case-member'
import { CaseActions, CaseFact, CaseFactPair, CaseFacts } from './inbox-case-phone-layout'
import { ReplyDueDetail } from './inbox-case-reply-due'
import { CaseStatus, useCanReopen } from './inbox-case-status'
import type { InboxCaseToolbarProps } from './inbox-case-toolbar-props'
import { InboxDetailManagerActions } from './inbox-detail-manager-actions'
import { InboxOwnerControl } from '#/contexts/reputation/inbox/ui/page/inbox-owner-control'
import { InboxPriorityControl } from '#/contexts/reputation/inbox/ui/page/inbox-priority-control'

/**
 * Region 2 of the pane: the status, the owner, the priority and the escalation, in that
 * order (the two triage signals side by side, ADR 0071), and when the reply is due.
 *
 * From `md` the four are ONE `ButtonGroup` with the reply date on the trailing edge. A
 * control is an outlined button inside the group, a fact is plain text with a glyph and no
 * box (`Fact`, in `ui/fact.tsx`, with the group's edge rules in `inbox-case-member.tsx`),
 * and a detail is that text with a dotted underline. Nothing here is a pill.
 *
 * On a phone what IS and what can be DONE are apart. The facts (the status, the reply
 * date, `Escalated`, and whatever this viewer cannot change) are one line under the
 * header's title; Assign, Priority and Escalate are one row of equal buttons below it
 * (`inbox-case-phone-layout.tsx`). A member with both, such as an escalation a manager can
 * resolve, is drawn once for each `part`.
 *
 * Every prop arrives already derived by `inbox-case-toolbar-props.ts` — the
 * pane is at its line limit, and the selector is where the revision fence, the
 * pending predicate and `isEscalationActive` are unit-tested. Permissions are
 * NOT in the bag: each member reads them itself, beside the menu the gate decides.
 */
export function InboxCaseToolbar({
  item,
  target,
  feedbackHandling,
  assignmentOptions,
  currentUser,
  isPending,
  isEscalationActive,
  now,
  onReopen,
  onAssign,
  onEscalate,
  onResolveEscalation,
  prioritySuggestion,
  onSetPriority,
  priorityMenu,
}: InboxCaseToolbarProps) {
  const isPhone = useIsMobile()
  const escalatedId = useId()
  const canReopen = useCanReopen(item)
  const status = (
    <CaseStatus
      item={item}
      feedbackHandling={feedbackHandling}
      isPending={isPending}
      onReopen={onReopen}
      inFacts={isPhone}
    />
  )
  const replyDue = target !== null && (
    <ReplyDueDetail target={target} now={now} inFacts={isPhone} />
  )
  const owner = (part?: CasePart) => (
    <InboxOwnerControl
      assignedTo={item.assignedTo}
      sourceType={item.sourceType}
      assignmentOptions={assignmentOptions}
      currentUser={currentUser}
      isPending={isPending}
      onAssign={onAssign}
      part={part}
    />
  )
  const priority = (part?: CasePart) => (
    <InboxPriorityControl
      item={item}
      suggestion={prioritySuggestion}
      assignmentOptions={assignmentOptions}
      currentUser={currentUser}
      isPending={isPending}
      onSetPriority={onSetPriority}
      menuRef={priorityMenu}
      now={now}
      part={part}
    />
  )
  const escalation = (part?: CasePart) => (
    <InboxDetailManagerActions
      sourceType={item.sourceType}
      isEscalationActive={isEscalationActive}
      isPending={isPending}
      onEscalate={onEscalate}
      onResolveEscalation={onResolveEscalation}
      factId={escalatedId}
      part={part}
    />
  )

  if (isPhone) {
    const isFeedback = item.sourceType === 'feedback'
    const statusAndDate = (
      <>
        <CaseFact>{status}</CaseFact>
        <CaseFact>{replyDue}</CaseFact>
      </>
    )
    return (
      <section
        aria-label="Case status"
        className="@container flex shrink-0 flex-col border-b"
      >
        <div data-case-controls="" className="contents">
          {/* A status that opens a menu is pressed, and so is the date. A review's is one
              word, so the two stay side by side; an outcome fills its line, and the date
              stands below it. */}
          <CaseFacts stacked={canReopen && isFeedback}>
            {canReopen && !isFeedback ? (
              <CaseFactPair>{statusAndDate}</CaseFactPair>
            ) : (
              statusAndDate
            )}
            <CaseFact>{escalation('fact')}</CaseFact>
            <CaseFact>{owner('fact')}</CaseFact>
            <CaseFact>{priority('fact')}</CaseFact>
          </CaseFacts>
          <CaseActions>
            {owner('action')}
            {priority('action')}
            {escalation('action')}
          </CaseActions>
        </div>
      </section>
    )
  }

  return (
    // The row WRAPS; it does not scroll. A hidden-scrollbar `overflow-x-auto`
    // leaves nothing on screen to say more is there, and it clipped real states.
    //
    // The pane is not the window. The detail pane is never narrower than 472 px
    // (`InboxDetailPane`'s `minSize`), which is a 1280 px laptop with the app
    // sidebar open, and the toolbar has 424 px of it inside `lg:px-6`.
    // `[Open] [owner] [Priority] [Escalate]` for a long name is
    // 57 + 226 + 108 + 95 = 486 px, so the status must not be the member that
    // is squeezed to its dot: the `inbox-triage` journey has to see `Open`.
    // Three rules hold it at that floor: this section is the `@container` the
    // Priority control sizes itself by (below 32rem, Medium, Low and Not set are
    // a glyph square, and Urgent and High keep their word without the chevron or
    // the tag); the owner's name gives next (`md:flex-1`, in
    // `inbox-owner-control.tsx`); and only then does the status give. With
    // Priority beside them the reply-due detail takes the second line at the
    // floor, still on the trailing edge (`ml-auto` applies per flex line).
    //
    // With no scroll container there is no hidden scrollbar and no clipping of
    // the members' focus rings at the row's edges. `min-h-12`, not `h-12`, is
    // what lets the wrapped row grow.
    <section
      aria-label="Case status"
      className="@container flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-5 py-1 lg:px-6"
    >
      {/* No box of its own: the group is the row's flex item, and stories find every
          control by this element. */}
      <div data-case-controls="" className="contents">
        <ButtonGroup className={cn('min-w-0 max-w-full', CASE_GROUP_CLASS)}>
          {status}
          {owner()}
          {priority()}
          {escalation()}
        </ButtonGroup>
      </div>
      {replyDue}
    </section>
  )
}
