// Aggregated type of the notification server fns the notification surfaces
// consume. Routes construct the bundle and pass it as `notificationFns`; the
// hooks in notification-queries receive the relevant fn and wrap it internally.
// Type-only imports (typeof prop typing) — allowed by the boundary gate.
import type {
  getNotificationFeedHeadFn,
  getNotificationsFn,
  markNotificationReadFn,
  markNotificationUnreadFn,
  markAllNotificationsReadFn,
  dismissNotificationFn,
  dismissAllNotificationsFn,
  muteNotificationCategoryFn,
  getNotificationUserSettingsFn,
  restoreNotificationFn,
  undoNotificationCategoryMuteFn,
} from '#/contexts/feed/server/notifications'
import type { NotificationView } from '#/contexts/feed/public-api'
import type { InboxPropertyCounts } from '#/contexts/reputation/public-api'

export type NotificationServerFns = Readonly<{
  /** Atomic feed-head authority used by the bell and full feed. */
  getFeedHead: typeof getNotificationFeedHeadFn
  getList: typeof getNotificationsFn
  markRead: typeof markNotificationReadFn
  markUnread: typeof markNotificationUnreadFn
  markAllRead: typeof markAllNotificationsReadFn
  dismiss: typeof dismissNotificationFn
  dismissAll: typeof dismissAllNotificationsFn
  muteCategory: typeof muteNotificationCategoryFn
  /** A dismissal's Undo: the row comes back as it was. */
  restore: typeof restoreNotificationFn
  /** A mute's Undo: puts back what the mute replaced. */
  undoMuteCategory: typeof undoNotificationCategoryMuteFn
  /** Supplies the persisted `locale` + `timezone` used to format timestamps. */
  getUserSettings: typeof getNotificationUserSettingsFn
  /** The Inbox's Needs reply queue, counted by Property: an empty list names it. */
  getInboxPropertyCounts: (
    input: Readonly<{ data: Readonly<{ queue: 'reply' }> }>,
  ) => Promise<InboxPropertyCounts>
}>

/**
 * Every mutation a row can trigger. Bundled so the row, the popover and the
 * page all take one prop instead of six, and so stories can hand over `fn()`
 * spies in a single object.
 */
export type NotificationRowActions = Readonly<{
  /** Deep-link followed: mark read (if unread) and dismiss any open surface. */
  onActivate: (notification: NotificationView) => void
  onMarkRead: (notificationId: string) => void
  onMarkUnread: (notificationId: string) => void
  onDismiss: (notificationId: string) => void
  /** Disables the in-app channel for this row's category on this property. */
  onMuteCategory: (notification: NotificationView) => void
  /** A stack's "Mark all read": each of its rows, one announcement. */
  onMarkManyRead: (notificationIds: ReadonlyArray<string>) => void
  /** A stack's "Dismiss all": each of its rows, one toast with one Undo. */
  onDismissMany: (notificationIds: ReadonlyArray<string>) => void
}>
