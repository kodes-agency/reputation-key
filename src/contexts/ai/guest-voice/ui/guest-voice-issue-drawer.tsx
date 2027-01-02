import { useEffect, useEffectEvent, useRef, type RefObject } from 'react'
import { BackButton } from '#/components/ui/back-link'
import { Button } from '#/components/ui/button'
import { RegionError } from '#/components/ui/region-error'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
} from '#/components/ui/sheet'
import {
  RESPONSIVE_DETAIL_SHEET,
  SheetDetailTitle as SheetTitle,
} from '#/components/ui/sheet-layouts'
import { ReadableBadge } from '#/components/ui/readable-badge'
import { Skeleton } from '#/components/ui/skeleton'
import type { GuestVoiceDetailResult, GuestVoiceDetailTarget } from '../contracts'
import { GUEST_VOICE_REASON_LABELS } from '../guest-voice-labels.contracts'
import { GuestVoiceIssueDetails } from './guest-voice-issue-details'
import { GuestVoiceConcernDetails } from './guest-voice-concern-details'
import { GuestVoiceTopicDetails } from './guest-voice-topic-details'
import { GuestVoiceIssueActions } from './guest-voice-issue-actions'
import { useGuestVoice } from './guest-voice-context'
import { GuestVoiceCoverage } from './guest-voice-coverage'
import { GuestVoiceTopicIcon } from './guest-voice-topic-icon'
import { GuestVoiceTopicBadge } from './guest-voice-every-topic'
import { windowDates, topicLabel, sameWords, shownName } from './guest-voice-words'
import type { GuestVoiceRetry } from './guest-voice-reads'
import type { GuestVoiceDetailNavigation } from './use-guest-voice-detail-navigation'

/**
 * What the sheet shows. The host (route) produces it; the sheet stays mounted through
 * every state, so focus and its place on the page survive a recheck.
 * - `pending`: first read of this target, nothing shown yet.
 * - `revalidating`: the page refreshed and the earlier detail was retired; its body,
 *   actions and title are hidden until the recheck answers.
 * - `changed`: the recheck disagreed with the page twice; evidence hidden, manual retry.
 * - `access_denied`: a property or session refusal; no protected data.
 * - `error`: the read failed; `reload` means a stale tab whose reload was declined.
 */
export type GuestVoiceDrawerRead =
  | GuestVoiceDetailResult
  | Readonly<{ status: 'pending' }>
  | Readonly<{ status: 'revalidating' }>
  | (Readonly<{ status: 'changed' }> & GuestVoiceRetry)
  | Readonly<{ status: 'access_denied' }>
  | (Readonly<{ status: 'error'; reload?: boolean }> & GuestVoiceRetry)

type ReadyDetail = Extract<GuestVoiceDetailResult, { status: 'ready' }>
type ReadyDrawer = ReadyDetail['drawer']

/**
 * The heading: the current detail's own title once it is ready. Before that only a
 * fixed label (topic, reported reason) or the current page's title for this target, so
 * a retired read can never put a remembered private title back.
 */
export function drawerTitle(
  drawer: ReadyDrawer | null,
  target: GuestVoiceDetailTarget,
  knownTitle: string | undefined,
): string {
  if (drawer) {
    if (drawer.kind === 'topic') return topicLabel(drawer.topic)
    return drawer.kind === 'issue' ? shownName(drawer.title) : drawer.title
  }
  if (target.kind === 'topic') return topicLabel(target.topic)
  if (target.kind === 'concern')
    return knownTitle ?? GUEST_VOICE_REASON_LABELS[target.reason]
  return knownTitle ?? 'Review details'
}

function GuestVoiceDrawerHeader({
  drawer,
  title,
  titleRef,
  navigation,
}: Readonly<{
  drawer: ReadyDrawer | null
  title: string
  titleRef: RefObject<HTMLHeadingElement | null>
  navigation?: GuestVoiceDetailNavigation
}>) {
  const back = navigation?.backLabel()
  const topicPeriod = drawer?.kind === 'topic' ? drawer.coverage.selected : null
  return (
    <SheetHeader className="shrink-0 border-b pr-14">
      {back ? (
        <BackButton
          label={`Back to ${back}`}
          onClick={navigation?.back}
          className="self-start"
        />
      ) : null}
      {drawer?.kind === 'topic' ? (
        <GuestVoiceTopicBadge assessment={drawer.assessment} />
      ) : drawer?.kind === 'issue' && !sameWords(title, topicLabel(drawer.topic)) ? (
        <ReadableBadge variant="neutral">
          <GuestVoiceTopicIcon topic={drawer.topic} title={drawer.title.text} />
          {topicLabel(drawer.topic)}
        </ReadableBadge>
      ) : null}
      <SheetTitle ref={titleRef} tabIndex={-1}>
        {title}
      </SheetTitle>
      <SheetDescription>
        {topicPeriod
          ? windowDates(topicPeriod.startLocalDate, topicPeriod.endLocalDate)
          : drawer?.kind === 'concern'
            ? 'Serious report from customers'
            : 'Counts and examples from this period'}
      </SheetDescription>
      {drawer && !topicPeriod ? (
        <div data-slot="guest-voice-detail-coverage">
          <GuestVoiceCoverage coverage={drawer.coverage.selected} />
        </div>
      ) : null}
    </SheetHeader>
  )
}

function GuestVoiceDrawerDetails({ drawer }: Readonly<{ drawer: ReadyDrawer }>) {
  switch (drawer.kind) {
    case 'issue':
      return <GuestVoiceIssueDetails drawer={drawer} />
    case 'concern':
      return <GuestVoiceConcernDetails drawer={drawer} />
    case 'topic':
      return <GuestVoiceTopicDetails drawer={drawer} />
  }
}

function DrawerSkeleton({ label }: Readonly<{ label: string }>) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-4">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-28 w-full" />
    </div>
  )
}

const DETAIL_STATUS_WORDS: Readonly<
  Record<Exclude<GuestVoiceDetailResult['status'], 'ready' | 'not_found'>, string>
> = {
  refresh_required: 'The period has changed. Refreshing the page…',
  disabled: 'AI analysis is off for this property.',
  preparing: 'These review details are still being prepared.',
  failed: 'These review details couldn’t be read. Try again later.',
  unknown_total:
    'This period holds more reviews than one read can cover, so these details can’t be counted.',
}

function GuestVoiceDrawerBody({
  read,
  onClose,
}: Readonly<{ read: GuestVoiceDrawerRead; onClose: () => void }>) {
  switch (read.status) {
    case 'ready':
      return <GuestVoiceDrawerDetails drawer={read.drawer} />
    case 'pending':
      return <DrawerSkeleton label="Reading review details" />
    case 'revalidating':
      return <DrawerSkeleton label="Checking these details against the updated figures" />
    case 'changed':
      return (
        <RegionError
          size="compact"
          message="These figures changed while they were being checked."
          onRetry={read.onRetry}
          retrying={read.retrying}
        />
      )
    case 'error':
      return read.reload ? (
        <p role="status" className="text-sm text-muted-foreground">
          A newer version of Reputation Key is available. Reload the page to see these
          details.
        </p>
      ) : (
        <RegionError
          size="compact"
          message="These review details couldn’t be loaded."
          onRetry={read.onRetry}
          retrying={read.retrying}
        />
      )
    case 'access_denied':
      return (
        <p role="status" className="text-sm text-muted-foreground">
          You no longer have access to these details.
        </p>
      )
    case 'not_found':
      return (
        <div className="flex flex-col items-start gap-3">
          <p role="status" className="text-sm text-muted-foreground">
            This result is no longer in the updated figures for this property and period.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Back to the figures
          </Button>
        </div>
      )
    default:
      return (
        <p role="status" className="text-sm text-muted-foreground">
          {DETAIL_STATUS_WORDS[read.status]}
        </p>
      )
  }
}

function GuestVoiceDrawerFooter({ drawer }: Readonly<{ drawer: ReadyDrawer | null }>) {
  const { inboxSearchPermitted } = useGuestVoice()
  if (!drawer || !inboxSearchPermitted) return null
  if (
    drawer.kind === 'topic'
      ? !drawer.reviewSet || !drawer.assessment.mentionedReviewCount
      : drawer.evidence.access === 'refused'
  )
    return null
  return (
    <SheetFooter variant="safe-area-actions">
      <GuestVoiceIssueActions drawer={drawer} />
    </SheetFooter>
  )
}

/** Focus that fell out of the sheet (its control was hidden by a recheck) returns to the title. */
function keepFocusInSheet(title: HTMLHeadingElement | null) {
  if (!title) return
  const dialog = title.closest('[role="dialog"]')
  const active = document.activeElement
  if (!active || active === document.body || !dialog?.contains(active))
    title.focus({ preventScroll: true })
}

export function GuestVoiceIssueDrawer({
  target,
  read,
  onClose,
  navigation,
  knownTitle,
}: Readonly<{
  target: GuestVoiceDetailTarget
  read: GuestVoiceDrawerRead
  onClose: () => void
  navigation?: GuestVoiceDetailNavigation
  /** The current page read's title for this target, never a retired one. */
  knownTitle?: string
}>) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const ready = read.status === 'ready' ? read.drawer : null
  const title = drawerTitle(ready, target, knownTitle)
  const restoreDetail = useEffectEvent(() => navigation?.ready(title))
  useEffect(() => {
    // A new body (another target, a recheck, an answer) may have removed the focused
    // control: focus stays in the sheet, on its title, before any saved place returns.
    keepFocusInSheet(titleRef.current)
    if (ready) restoreDetail()
  }, [read.status, ready, title])
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent
        layout={RESPONSIVE_DETAIL_SHEET}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          titleRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          if (navigation) {
            event.preventDefault()
            navigation.restorePage()
          }
        }}
      >
        <GuestVoiceDrawerHeader
          drawer={ready}
          title={title}
          titleRef={titleRef}
          navigation={navigation}
        />
        <div
          data-slot="guest-voice-detail-body"
          ref={navigation?.scrollRef}
          aria-busy={read.status === 'pending' || read.status === 'revalidating'}
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 md:p-5"
        >
          <GuestVoiceDrawerBody read={read} onClose={onClose} />
        </div>
        <GuestVoiceDrawerFooter drawer={ready} />
      </SheetContent>
    </Sheet>
  )
}
