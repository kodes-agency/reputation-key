// Notification bell + popover.
//
// `organizationId` is REQUIRED. It used to default to the literal
// `'no-active-organization'`, so the public-route header wrote into a different
// cache namespace than the app shell: the same signed-in user saw two different
// unread counts depending on which page they were on.
//
// The bell is on every page, /login and the guest Portal included (the public
// Header imports it even where it hides), but the popover body — rows, row
// menu, templates, filter tabs — matters only once it is opened. It is split
// out of the first-paint closure the bundle budget guards, and fetched when
// the pointer reaches the bell or the bell takes focus, so it is usually in
// place before the click. The trigger, the badge and the polling head stay
// eager.
//
// On a phone the bell opens a full-screen sheet instead (D8): the popover was
// a floating card a few rows tall. The sheet is not modal, like the popover:
// a modal Radix dialog sets `pointer-events: none` on the page and hides its
// siblings from screen readers, and the toaster and the live regions are
// siblings — the Undo a dismissal offers could be neither pressed nor heard.

import type { TenantScope } from '#/shared/queries/tenant-scope'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '#/components/ui/sheet'
import { useIsMobile } from '#/components/hooks/use-mobile'
import { Skeleton } from '#/components/ui/skeleton'
import { useNotificationFormat, useNotifications } from './notification-queries'
import { useNotificationMutations } from './notification-mutations'
import { NotificationAnnouncer, useNotificationAnnouncer } from './notification-announcer'
import { lazyPopoverBody } from './notification-popover-loader'
import { NotificationSheetHeader } from './notification-sheet-header'
import { useUrgentArrivalToasts } from './notification-urgent-arrivals'
import type { NotificationServerFns, NotificationRowActions } from './types'
import type { NotificationView } from '#/contexts/feed/public-api'

const loadPopoverContent = () => import('./notification-popover-content')
// A failed load renders "Couldn't load notifications" in the popover, not the
// route error page (notification-popover-loader.tsx).
const NotificationPopoverContent = lazyPopoverBody(() =>
  loadPopoverContent().then((module) => module.NotificationPopoverContent),
)

/**
 * Starts fetching the body before the click. Only a head start: a failure here
 * is nobody's yet, and opening the bell imports again, which shows it.
 */
const preloadPopoverContent = () => {
  loadPopoverContent().catch(() => undefined)
}

/** Stands in for the popover body while its chunk arrives; in the sheet, with its header. */
function PopoverContentFallback({ onClose }: Readonly<{ onClose?: () => void }>) {
  return (
    <>
      {onClose && <NotificationSheetHeader onClose={onClose} />}
      <div role="status" aria-busy="true" className="flex flex-col gap-3 p-4">
        <span className="sr-only">Loading notifications…</span>
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </>
  )
}

/**
 * The page behind the phone sheet stays put. The sheet is not modal (so the
 * toasts stay pressable), and a non-modal Radix dialog locks no scroll: a
 * drag on its header or past the end of its list moved the page, which had
 * jumped by the time the sheet closed.
 */
function useLockPageScroll(locked: boolean) {
  useEffect(() => {
    if (!locked) return
    const root = document.documentElement
    const previous = root.style.overflow
    root.style.overflow = 'hidden'
    return () => {
      root.style.overflow = previous
    }
  }, [locked])
}

const PAGE_SIZE = 20
/** Half the 1rem the width cap leaves, so the popover never touches an edge. */
const POPOVER_VIEWPORT_MARGIN_PX = 8
/** The list group in the popover body (notification-list-body.tsx). */
const NOTIFICATION_LIST_SELECTOR = '[data-notification-list]'

/**
 * A press on a toast is not a press outside the bell. The toast that confirms a
 * dismissal or a mute offers Undo, and closing the popover under that click
 * hid the very row Undo brought back until the bell was opened again.
 */
function keepOpenForToasts(event: Event): void {
  const target = event.target
  if (target instanceof Element && target.closest('[data-sonner-toaster]')) {
    event.preventDefault()
  }
}

/**
 * Radix focuses the first tabbable control on open: "Mark all read", with no
 * ring after a pointer open, so one stray Space or Enter (or a fast double
 * Enter on the bell) marked every notification read. Focus starts on the list
 * instead, where a key press changes nothing and Tab reaches the rows. While
 * the body's chunk is still loading, the popover itself holds focus and the
 * body takes it over when it arrives.
 */
function focusListOnOpen(event: Event): void {
  event.preventDefault()
  const popover = event.currentTarget
  if (!(popover instanceof HTMLElement)) return
  ;(popover.querySelector<HTMLElement>(NOTIFICATION_LIST_SELECTOR) ?? popover).focus()
}

/**
 * What the badge counts, in words: the notices still waiting on the reader (D2),
 * not every unread row. With none of those, unread updates are still new.
 */
function bellInWords(count: number, unreadCount: number): string {
  if (count > 0) return `${count} notification${count === 1 ? ' needs' : 's need'} you`
  return unreadCount > 0 ? 'No new notices need you' : 'No new notices'
}

// Screen-reader live region announcing the bell's state.
function NotificationAriaLive({
  count,
  unreadCount,
}: Readonly<{ count: number; unreadCount: number }>) {
  return (
    <span aria-live="polite" className="sr-only">
      {bellInWords(count, unreadCount)}
    </span>
  )
}

type Props = Readonly<{
  /** The shell's identity, independent of the current page's own-account scope. */
  scope: TenantScope
  notificationFns: NotificationServerFns
  organizationId: string
}>

export function NotificationPanel({ scope, notificationFns, organizationId }: Props) {
  const [open, setOpen] = useState(false)
  const isPhone = useIsMobile()
  useLockPageScroll(isPhone && open)
  const { announcement, announce } = useNotificationAnnouncer()

  // The badge and the Needs-you list are one snapshot. Polling the shared head
  // while closed keeps the bell current without a second, racing count
  // request. The badge counts what still waits on the reader (D2); unread news
  // shows in Updates with its dot, and does not raise the badge.
  const needsYou = useNotifications(
    scope,
    notificationFns.getFeedHead,
    notificationFns.getList,
    organizationId,
    PAGE_SIZE,
    'needs_you',
    true,
  )
  const count = needsYou.filterUnreadCount
  // Something urgent arriving while the bell is closed says so (D9).
  const openBell = useCallback(() => setOpen(true), [])
  useUrgentArrivalToasts({
    scope: organizationId,
    rows: needsYou.notifications,
    ready: !needsYou.isLoading && needsYou.error === null,
    bellOpen: open,
    openBell,
  })
  const format = useNotificationFormat(
    scope,
    notificationFns.getUserSettings,
    organizationId,
  )
  const mutations = useNotificationMutations(
    scope,
    notificationFns,
    organizationId,
    announce,
  )

  const actions: NotificationRowActions = {
    ...mutations,
    onActivate: (notification: NotificationView) => {
      setOpen(false)
      if (notification.status === 'unread') mutations.onMarkRead(notification.id)
    },
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    // Refetch the head, never invalidate: invalidating the org subtree used
    // to evict settings caches, while refetching the old infinite query
    // replayed every history page already loaded.
    if (next) needsYou.refetch()
  }
  // A plain Button, not an IconButton: the bell is in the first-paint closure (the
  // public header mounts it), and the tooltip primitives are not (the bundle budget).
  const bell = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="relative"
      onPointerEnter={preloadPopoverContent}
      onFocus={preloadPopoverContent}
      aria-label={`Notifications${count > 0 ? `, ${count} ${count === 1 ? 'needs' : 'need'} you` : ''}`}
    >
      {/* The badge sits on the glyph: on a phone the button is far wider than it. */}
      <span className="relative">
        <Bell aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground"
          >
            {count > 9 ? '9+' : count}
          </span>
        )}
      </span>
    </Button>
  )
  const body = (sheet: boolean) => (
    <Suspense
      fallback={
        <PopoverContentFallback onClose={sheet ? () => setOpen(false) : undefined} />
      }
    >
      <NotificationPopoverContent
        scope={scope}
        needsYou={{
          notifications: needsYou.notifications,
          isLoading: needsYou.isLoading,
          isLoadingMore: needsYou.isLoadingMore,
          error: needsYou.error,
          loadMoreError: needsYou.loadMoreError,
          hasMore: needsYou.hasMore,
          onRetry: needsYou.refetch,
          onLoadMore: needsYou.loadMore,
        }}
        unreadCount={needsYou.unreadCount}
        isMarkingAllRead={mutations.isMarkingAllRead}
        onMarkAllRead={() => mutations.markAllRead('all')}
        actions={actions}
        format={format}
        notificationFns={notificationFns}
        organizationId={organizationId}
        onViewAll={() => setOpen(false)}
        {...(sheet
          ? { Title: SheetTitle, onClose: () => setOpen(false), fill: true }
          : {})}
      />
    </Suspense>
  )

  return (
    <>
      {isPhone ? (
        <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
          <SheetTrigger asChild>{bell}</SheetTrigger>
          {/* Named by its title, which the body renders; the close button is
              the body's too, in its header beside "Mark all read". */}
          <SheetContent
            side="bottom"
            showCloseButton={false}
            // The visible title names it (aria-labelledby wins while it is
            // mounted); this is the name if neither body nor stand-in has one.
            aria-label="Notifications"
            aria-describedby={undefined}
            onOpenAutoFocus={focusListOnOpen}
            onInteractOutside={keepOpenForToasts}
            className="top-0 gap-0"
          >
            {body(true)}
          </SheetContent>
        </Sheet>
      ) : (
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverTrigger asChild>{bell}</PopoverTrigger>
          {/* Radix gives PopoverContent role="dialog"; an unnamed dialog is a
              serious axe violation, so the panel names itself. It is positioned
              `fixed`, where the page cannot scroll to a clipped edge, so it is
              capped to the viewport on both axes (24rem was 64px too wide for a
              320px phone) and its list scrolls inside it, footer in reach. */}
          <PopoverContent
            align="end"
            aria-label="Notifications"
            onOpenAutoFocus={focusListOnOpen}
            onInteractOutside={keepOpenForToasts}
            collisionPadding={POPOVER_VIEWPORT_MARGIN_PX}
            className="flex max-h-(--radix-popover-content-available-height) w-[min(24rem,calc(100vw-1rem))] flex-col p-0"
          >
            {body(false)}
          </PopoverContent>
        </Popover>
      )}
      <NotificationAriaLive count={count} unreadCount={needsYou.unreadCount} />
      <NotificationAnnouncer announcement={announcement} />
    </>
  )
}
