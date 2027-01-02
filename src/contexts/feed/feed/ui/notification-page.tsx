// The full notification surface at /notifications.
//
// The bell popover is a quick view; this is the history, read the way the bell
// is (D1): Needs you, most pressing first; Updates and All by day, on the
// reader's clock. One 768 px column, rows naming their Property,
// same-kind arrivals stacked, and the bulk actions that are too
// destructive to sit in a popover header alone. A reader with several
// Properties can filter to one; the bulk actions then reach only its rows.
//
// Honest scope note: the server excludes DISMISSED rows and rows whose category
// the user opted out of in-app, so "all" means every notification still
// addressed to you — not an audit log. The description says so rather than
// implying a completeness the endpoint does not provide.

import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useMemo, useRef } from 'react'
import { CheckCheck, Settings2, Trash2 } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { PageHeader } from '#/components/layout/page-header'
import { PageShell } from '#/components/layout/page-shell'
import { useNotificationFormat, useNotifications } from './notification-queries'
import { useNotificationMutations } from './notification-mutations'
import { NotificationAnnouncer, useNotificationAnnouncer } from './notification-announcer'
import { NotificationFilterTabs } from './notification-filter-tabs'
import { NotificationListBody } from './notification-list-body'
import {
  NotificationPropertyFilter,
  offersPropertyFilter,
} from './notification-property-filter'
import { byUrgency, groupByDay, type NotificationFilter } from './notification-filters'
import { ReplyBacklogLine } from './reply-backlog-line'
import type { NotificationRowActions, NotificationServerFns } from './types'

const PAGE_SIZE = 50

const EMPTY_TITLES: Partial<Record<NotificationFilter, string>> = {
  // Unread updates can be a tab away, so this list speaks for itself only.
  needs_you: 'No new notices need you',
  updates: 'No updates yet',
  all: 'No new notices',
}

type Props = Readonly<{
  notificationFns: NotificationServerFns
  organizationId: string
  /** The route's `filter`; the tabs are links that change it. */
  filter: NotificationFilter
  /** The reader's Properties, for the filter; it is offered with two or more. */
  properties: ReadonlyArray<Readonly<{ id: string; name: string }>>
  /** The Property the page is filtered to, or null for all of them. */
  propertyId: string | null
  onPropertyChange: (propertyId: string | null) => void
}>

/** Every notification, or the filtered Property's, asked about first. */
function DismissAll({
  property,
  hidden,
  disabled,
  onConfirm,
  onConfirmedClose,
}: Readonly<{
  property: Readonly<{ name: string }> | null
  hidden: boolean
  disabled: boolean
  onConfirm: () => void
  /** Where focus goes once it is confirmed: the emptied list, which it changed. */
  onConfirmedClose: () => void
}>) {
  const confirmed = useRef(false)
  return (
    <ConfirmationDialog
      trigger={
        // Hidden, not unmounted: confirming empties the list at once, and the
        // dialog must still be there to hand focus to it.
        <Button variant="ghost" size="sm" hidden={hidden} disabled={disabled}>
          <Trash2 aria-hidden="true" />
          Dismiss all
        </Button>
      }
      onCloseAutoFocus={(event) => {
        if (!confirmed.current) return
        confirmed.current = false
        // Never back to the button, which is gone, and never to <body>.
        event.preventDefault()
        onConfirmedClose()
      }}
      title={
        property
          ? `Dismiss all notifications about ${property.name}?`
          : 'Dismiss all notifications?'
      }
      description={`${
        property
          ? `This hides every notification about ${property.name} currently addressed to you. Other properties' notifications stay.`
          : 'This hides every notification currently addressed to you.'
      } It does not change the underlying reviews, feedback, or other work.`}
      cancelLabel="Keep notifications"
      confirmLabel="Dismiss all"
      // Optimistic: the list empties at once and a failure is the mutation's
      // toast, so the dialog closes as it is pressed.
      onConfirm={() => {
        confirmed.current = true
        onConfirm()
      }}
    />
  )
}

export function NotificationPage({
  notificationFns,
  organizationId,
  filter,
  properties,
  propertyId,
  onPropertyChange,
}: Props) {
  // A Property the reader no longer has, or a filter they are not offered,
  // reads the whole feed, not an empty one.
  const property = offersPropertyFilter(properties)
    ? (properties.find((candidate) => candidate.id === propertyId) ?? null)
    : null
  const scope = property?.id
  const tenantScope = useTenantScope()
  const { announcement, announce } = useNotificationAnnouncer()
  const listRef = useRef<HTMLDivElement>(null)
  const list = useNotifications(
    tenantScope,
    notificationFns.getFeedHead,
    notificationFns.getList,
    organizationId,
    PAGE_SIZE,
    filter,
    true,
    scope,
  )
  const format = useNotificationFormat(
    tenantScope,
    notificationFns.getUserSettings,
    organizationId,
  )
  const mutations = useNotificationMutations(
    tenantScope,
    notificationFns,
    organizationId,
    announce,
  )

  // Needs you is one list, most pressing first; the others read by day.
  const groups = useMemo(
    () =>
      filter === 'needs_you'
        ? list.notifications.length === 0
          ? []
          : [
              {
                key: 'needs-you',
                label: 'Most pressing first',
                notifications: byUrgency(list.notifications),
              },
            ]
        : groupByDay(list.notifications, format.timeZone),
    [filter, list.notifications, format.timeZone],
  )

  // Offered while the active tab holds unread rows, and it marks only those:
  // tidying Workflow must not clear urgent Action-needed or account notices.
  // It goes once they are read, so focus moves to the list it changed.
  const offersMarkAllRead = list.filterUnreadCount > 0 && !mutations.isMarkingAllRead
  const markAllRead = () => {
    mutations.markAllRead(filter, scope)
    listRef.current?.focus()
  }

  // "Dismiss all" acts on every notification (or the filtered Property's), not
  // on a tab's, so only All, which lists what it takes, offers it. A failed read
  // says nothing about what is there, so it keeps the button.
  const nothingToDismiss =
    !list.isLoading && list.error === null && list.notifications.length === 0

  // Following a row's CTA marks it read, exactly as it does in the popover —
  // there is just no surface to close here.
  const actions: NotificationRowActions = {
    ...mutations,
    onActivate: (notification) => {
      if (notification.status === 'unread') mutations.onMarkRead(notification.id)
    },
  }

  return (
    <PageShell tier="narrow" className="space-y-4 md:space-y-4">
      <PageHeader
        title="Notifications"
        actions={
          <Button asChild variant="ghost">
            <Link to="/settings/notifications" search={{ propertyId: scope }}>
              <Settings2 aria-hidden="true" />
              My notification settings
            </Link>
          </Button>
        }
      />
      <NotificationAnnouncer announcement={announcement} />
      {offersPropertyFilter(properties) && (
        <div className="flex">
          <NotificationPropertyFilter
            properties={properties}
            propertyId={scope ?? null}
            onChange={onPropertyChange}
          />
        </div>
      )}
      <NotificationFilterTabs
        value={filter}
        actions={
          <>
            {offersMarkAllRead && (
              <Button variant="ghost" size="sm" onClick={markAllRead}>
                <CheckCheck aria-hidden="true" />
                Mark all read
              </Button>
            )}
            {filter === 'all' && (
              <DismissAll
                property={property}
                hidden={nothingToDismiss}
                disabled={mutations.isDismissingAll}
                onConfirm={() => mutations.dismissAll(scope)}
                onConfirmedClose={() => listRef.current?.focus()}
              />
            )}
          </>
        }
      >
        <NotificationListBody
          groups={groups}
          isLoading={list.isLoading}
          isLoadingMore={list.isLoadingMore}
          error={list.error}
          loadMoreError={list.loadMoreError}
          hasMore={list.hasMore}
          onRetry={list.refetch}
          onLoadMore={list.loadMore}
          actions={actions}
          format={format}
          headingLevel={2}
          stack
          listRef={listRef}
          emptyTitle={EMPTY_TITLES[filter]}
          emptyAction={
            filter === 'needs_you' && (
              <ReplyBacklogLine
                getInboxPropertyCounts={notificationFns.getInboxPropertyCounts}
                propertyId={scope}
              />
            )
          }
        />
      </NotificationFilterTabs>
      <p className="text-sm text-muted-foreground">
        Dismissed notifications and categories you’ve muted are hidden.
      </p>
    </PageShell>
  )
}
