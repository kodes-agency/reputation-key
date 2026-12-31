import type { NotificationDefaultInput, NotificationResetInput } from '../contracts'
import type {
  ConfigurableNotificationCategory,
  NotificationCategoryDefault,
  NotificationChannel,
  NotificationPreference,
} from '#/contexts/feed/public-api'
import {
  applyPreferencePatch,
  createSerialRunner,
  findCategoryDefault,
  findOwnPreference,
  preferenceRequestValues,
  preferenceRowKey,
  type PreferencePatch,
  type PreferenceValues,
} from './notification-preference-saves'
import { applyEverywhereInOrder } from './notification-apply-everywhere'

export type PreferenceUpdate = Readonly<{
  data: Readonly<
    {
      propertyId: string
      category: ConfigurableNotificationCategory
      channel: NotificationChannel
      applyToAllProperties?: boolean
    } & ReturnType<typeof preferenceRequestValues>
  >
}>

export type DefaultUpdate = Readonly<{ data: NotificationDefaultInput }>
export type PreferenceReset = Readonly<{ data: NotificationResetInput }>

type Snapshot = Readonly<{
  preferences: readonly NotificationPreference[]
  categoryDefaults: readonly NotificationCategoryDefault[]
}>

type PendingCategory = {
  pending: number
  /** Null means a completed reset or default save removed this own setting. */
  rows: Map<string, PreferenceValues | null>
  defaults: Map<NotificationChannel, PreferenceValues>
}

/** Saves, two-channel defaults and multi-Property resets share a category's queue. */
export function createNotificationPreferenceWrites() {
  const runner = createSerialRunner()
  const categories = new Map<ConfigurableNotificationCategory, PendingCategory>()

  const run = <T>(
    category: ConfigurableNotificationCategory,
    task: (current: PendingCategory) => Promise<T>,
  ): Promise<T> => {
    let current = categories.get(category)
    if (!current) {
      current = { pending: 0, rows: new Map(), defaults: new Map() }
      categories.set(category, current)
    }
    const state = current
    state.pending += 1
    return runner
      .run(category, () => task(state))
      .finally(() => {
        state.pending -= 1
        // The next gesture starts from the refetched snapshot. Queued gestures
        // retain earlier edits and completed resets before React renders it.
        if (state.pending === 0) categories.delete(category)
      })
  }

  const valuesFor = (
    current: PendingCategory,
    snapshot: Snapshot,
    propertyId: string,
    category: ConfigurableNotificationCategory,
    channel: NotificationChannel,
  ): PreferenceValues | undefined => {
    const key = preferenceRowKey(propertyId, category, channel)
    const own = current.rows.has(key)
      ? current.rows.get(key)
      : findOwnPreference(snapshot.preferences, propertyId, category, channel)
    return (
      own ??
      current.defaults.get(channel) ??
      findCategoryDefault(snapshot.categoryDefaults, category, channel)
    )
  }

  const save = async (
    current: PendingCategory,
    snapshot: Snapshot,
    propertyId: string,
    category: ConfigurableNotificationCategory,
    channel: NotificationChannel,
    patch: PreferencePatch,
    update: (input: PreferenceUpdate) => Promise<NotificationPreference>,
    applyToAllProperties = false,
  ) => {
    const values = applyPreferencePatch(
      category,
      channel,
      valuesFor(current, snapshot, propertyId, category, channel),
      patch,
    )
    const key = preferenceRowKey(propertyId, category, channel)
    // A later edit still asks for the earlier edit's values if its request
    // failed. A successful reset below replaces that intent with inheritance.
    current.rows.set(key, values)
    const saved = await update({
      data: {
        propertyId,
        category,
        channel,
        ...(applyToAllProperties ? { applyToAllProperties: true } : {}),
        ...preferenceRequestValues(values),
      },
    })
    current.rows.set(key, applyToAllProperties ? null : saved)
    if (applyToAllProperties) current.defaults.set(channel, saved)
    return saved
  }

  return {
    save(
      snapshot: Snapshot,
      propertyId: string,
      category: ConfigurableNotificationCategory,
      channel: NotificationChannel,
      patch: PreferencePatch,
      update: (input: PreferenceUpdate) => Promise<NotificationPreference>,
    ) {
      return run(category, (current) =>
        save(current, snapshot, propertyId, category, channel, patch, update),
      )
    },
    saveDefault(
      snapshot: Snapshot,
      category: ConfigurableNotificationCategory,
      channel: NotificationChannel,
      patch: PreferencePatch,
      update: (input: DefaultUpdate) => Promise<NotificationCategoryDefault>,
    ) {
      return run(category, async (current) => {
        const values = applyPreferencePatch(
          category,
          channel,
          current.defaults.get(channel) ??
            findCategoryDefault(snapshot.categoryDefaults, category, channel),
          patch,
        )
        current.defaults.set(channel, values)
        const saved = await update({
          data: { category, channel, ...preferenceRequestValues(values) },
        })
        current.defaults.set(channel, saved)
        return saved
      })
    },
    applyToAll(
      snapshot: Snapshot,
      propertyId: string,
      category: ConfigurableNotificationCategory,
      emailAllowed: boolean,
      update: (input: PreferenceUpdate) => Promise<NotificationPreference>,
    ) {
      return run(category, (current) =>
        applyEverywhereInOrder(emailAllowed, (channel) =>
          save(current, snapshot, propertyId, category, channel, {}, update, true),
        ),
      )
    },
    reset(
      data: NotificationResetInput,
      reset: (input: PreferenceReset) => Promise<void>,
    ) {
      return run(data.category, async (current) => {
        await reset({ data })
        current.rows.set(
          preferenceRowKey(data.propertyId, data.category, data.channel),
          null,
        )
      })
    },
  }
}
