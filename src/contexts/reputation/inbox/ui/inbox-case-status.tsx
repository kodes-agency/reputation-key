import type { ReactNode } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Fact } from '#/components/ui/fact'
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { cn } from '#/shared/class-names/utils'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { FeedbackHandlingState, InboxItem } from '#/contexts/reputation/public-api'
import { INBOX_SOURCE_HANDLE_PERMISSION } from '#/contexts/reputation/inbox/ui/page/inbox-owner-control'
import { feedbackHandlingStatusLabel } from './feedback-handling-presentation'
import { CaseMenu } from './inbox-case-member'
import {
  CASE_FACT_PAD,
  CASE_FACT_PAD_UPPER,
  CaseFactMark,
} from './inbox-case-phone-layout'

/**
 * The status dot. `open` is ink, `closed` recedes to `border-strong`, and a
 * feedback item waiting on a handler is the warning amber — `--warn`, the ink
 * `TONE_CLASS.warning` uses. The dot is a glance cue only — it is `aria-hidden`, and the word beside it is always printed, so no
 * state is ever told by colour alone.
 *
 * `open` is not the accent: purple is interactive-only (contract, "Colour and
 * token rules"), and on an open item the status is a FACT, so a purple dot
 * beside a purple owner disc would tell the viewer `Open` could be pressed. Ink against a faded `border-strong` keeps open and closed apart
 * by lightness — which also survives a colour-blind reading — without
 * borrowing `--positive`, whose green already means "on time" one fact over.
 */
type StatusDot = 'open' | 'closed' | 'attention'

const DOT_CLASS: Readonly<Record<StatusDot, string>> = {
  open: 'bg-foreground',
  closed: 'bg-(--border-strong)',
  attention: 'bg-warn',
}

/**
 * The dot has to agree with the WORD, not with `item.status`, so a feedback
 * item reads open-ness from the same place `feedbackHandlingStatusLabel` does
 * (`feedback-handling-presentation.ts:153`): the handling cycle when the caller
 * may read it, the item's own status when the server withheld it. Otherwise a
 * cycle closed ahead of its item would print `Handled` beside an amber dot.
 */
function statusDot(item: InboxItem, handling: FeedbackHandlingState | null): StatusDot {
  if (item.sourceType !== 'feedback') return item.status === 'closed' ? 'closed' : 'open'
  return (handling?.status ?? item.status) === 'closed' ? 'closed' : 'attention'
}

type Props = Readonly<{
  item: InboxItem
  feedbackHandling: FeedbackHandlingState | null
  isPending: boolean
  onReopen: () => void
  /** The first of the facts under a phone's title, rather than the first of the row. */
  inFacts?: boolean
}>

/**
 * The member's whole visible text, and the whole of the trigger's accessible name: the
 * outcome is part of the status, not a decoration beside it, so a reader that only ever
 * hears the label still hears which outcome closed the work — which is also why an
 * outcome word this build cannot read has to be dropped rather than stringified into the
 * name. The feedback words, and which closed cycle earns which, are decided in the pure
 * presenter the thread's outcome rows share (`feedback-handling-presentation.ts`).
 */
function statusLabel(item: InboxItem, handling: FeedbackHandlingState | null): string {
  if (item.sourceType === 'feedback')
    return feedbackHandlingStatusLabel(handling, item.status)
  return item.status === 'closed' ? 'Closed' : 'Open'
}

/**
 * The status in the line of facts. A long outcome wraps under its own first word, and the
 * chevron of one that opens a menu never stands on a line alone: it and the last word are
 * one piece.
 */
function FactsLineWords({
  dot,
  label,
  opensMenu = false,
}: Readonly<{ dot: ReactNode; label: string; opensMenu?: boolean }>) {
  const lastWordAt = opensMenu ? label.lastIndexOf(' ') + 1 : label.length
  return (
    <>
      <CaseFactMark>{dot}</CaseFactMark>
      <span className="min-w-0">
        {label.slice(0, lastWordAt)}
        {opensMenu && (
          <span className="whitespace-nowrap">
            {label.slice(lastWordAt)}
            <ChevronDown
              className="ml-0.5 inline size-3.5 align-[-3px] opacity-60"
              aria-hidden="true"
            />
          </span>
        )}
      </span>
    </>
  )
}

/**
 * Reopening is a manager move: a viewer without `inbox.manage` sees the status
 * as plain text. Like the owner control, a caller with no move to make gets the
 * static fact rather than a menu the server would refuse.
 *
 * `update-inbox-status.ts:67` gates on `inbox.write`, then `:76` on
 * `canHandleInboxSource` — which is itself `inbox.write` **and**
 * `SOURCE_HANDLE_PERMISSION[sourceType]` (`inbox-access.server.ts:36`). Both server
 * conjuncts are reproduced below, for either source type, so nothing refused is
 * ever offered: `inbox.manage` does not imply `inbox.write` anywhere — the
 * client `can` is a flat membership test over `effectivePermissions`
 * (`usePermissions.ts:26`) with no permission implication rules — so a role
 * holding `inbox.manage` without `inbox.write` would otherwise be offered a
 * reopen the server throws on.
 *
 * `inbox.manage` is then added on top, deliberately narrowing the gate below
 * the server's: widening who may reopen is a product decision.
 */
export function useCanReopen(item: InboxItem): boolean {
  const { can } = usePermissions()
  return (
    item.status === 'closed' &&
    can('inbox.write') &&
    can(INBOX_SOURCE_HANDLE_PERMISSION[item.sourceType]) &&
    can('inbox.manage')
  )
}

/**
 * First member of the case toolbar: the group's from `md`, the first fact under the title
 * on a phone. An OPEN item has no status move to offer, because
 * `update-inbox-status.ts:165` refuses every manual close ("Every close is
 * source-specific" — Google observation closes review work, a manager's outcome closes
 * private feedback). The open status is a `Fact` — `ButtonGroupText` with the box taken
 * off: text and a dot, no chevron, nothing to press. Only a CLOSED item gets a trigger,
 * and its only item is `Reopen`, so the pane never carries a control named exactly
 * `Close` — the triage journey asserts there is none.
 *
 * The trigger keeps `aria-label="Work status: <label>"`. Three e2e journeys
 * open it by that name (`inbox-triage.spec.ts:117`,
 * `inbox-handling-cycle.spec.ts:358`, `activity-notification-facts.spec.ts:146`)
 * and the visible word is contained in it, so label-in-name holds.
 *
 * The item kind comes from `item.sourceType`, never from `feedbackHandling`:
 * `get-inbox-item-detail.server.ts:132` populates that field only for a caller holding
 * `feedback.handle` in the property's scope, so using it as the discriminator
 * would label a private-feedback item `Open`/`Closed` for everyone else.
 */
export function CaseStatus({
  item,
  feedbackHandling,
  isPending,
  onReopen,
  inFacts = false,
}: Props) {
  const canReopen = useCanReopen(item)
  const isFeedback = item.sourceType === 'feedback'
  const label = statusLabel(item, feedbackHandling)
  const labelClass = isFeedback ? 'min-w-0' : 'truncate'
  const dot = (
    <span
      aria-hidden="true"
      className={cn(
        'size-1.75 shrink-0 rounded-full',
        DOT_CLASS[statusDot(item, feedbackHandling)],
      )}
    />
  )

  if (!canReopen && inFacts) {
    return (
      <Fact className="items-start">
        <FactsLineWords dot={dot} label={label} />
      </Fact>
    )
  }
  if (!canReopen) {
    // No height of its own: the group stretches it to the controls beside
    // it. The word never drops — it is the one member whose label IS the
    // information. It gives only when the whole group is wider than the toolbar
    // (see `InboxCaseToolbar`) and after the owner has given all it can
    // (`inbox-owner-control.tsx`): a feedback outcome wraps so it stays
    // readable, a review's one word truncates.
    return (
      <Fact className="gap-2">
        {dot}
        <span className={labelClass}>{label}</span>
      </Fact>
    )
  }

  const name = `Work status: ${label}`
  return (
    <DropdownMenu>
      {inFacts ? (
        <DropdownMenuTrigger
          aria-label={name}
          disabled={isPending}
          className={cn(
            'flex min-w-0 items-start gap-1.5 rounded-sm text-left focus-ring disabled:opacity-50',
            // The date may stand on the line below a long outcome, and is pressed too.
            isFeedback ? CASE_FACT_PAD_UPPER : CASE_FACT_PAD,
          )}
        >
          <FactsLineWords dot={dot} label={label} opensMenu />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={isPending}
            aria-label={name}
            // `shrink min-w-0` undoes `Button`'s own `shrink-0` for this member
            // alone, so a long outcome wraps here while the controls beside it
            // keep their words (the owner's name gives first).
            wrap={isFeedback}
            className="min-w-0 shrink gap-2"
          >
            {dot}
            <span className={labelClass}>{label}</span>
            <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      )}
      <CaseMenu>
        {/* A menu ITEM is 44 px below `md` whatever it opens from: items stack edge to
            edge with no gap between neighbours. */}
        <DropdownMenuItem onSelect={onReopen}>
          <RotateCcw />
          Reopen
        </DropdownMenuItem>
      </CaseMenu>
    </DropdownMenu>
  )
}
