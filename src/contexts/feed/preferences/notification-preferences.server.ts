import {
  isLowRatingThreshold,
  type LowRatingThreshold,
} from '../domain/notification-low-ratings'
import { and, eq, isNotNull, isNull, inArray } from 'drizzle-orm'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  getAccessiblePropertyIdsForPermission,
  type PropertyAccessLookup,
} from '#/shared/domain/property-access'
import type { Database } from '#/shared/db'
import {
  notificationPreferences,
  notificationPropertyDeliveryWindows,
  notificationUserSettings,
} from '#/shared/db/schema/notification.schema'
import {
  notificationPreferenceId,
  organizationId as toOrgId,
  propertyId as toPropertyId,
  userId as toUserId,
} from '#/shared/domain/ids'
import type {
  ConfigurableNotificationCategory,
  NotificationCadence,
  NotificationCategory,
  NotificationCategoryDefault,
  NotificationChannel,
  NotificationPreference,
  NotificationPropertyDeliveryWindow,
  NotificationUserSettings,
  PersonalDeliveryWindow,
} from '../domain/notification-types'
import {
  resolveCategoryPreference,
  resolveDeliveryWindow as applyPropertyWindowOverride,
  type CategoryPreferenceValues,
} from '../domain/notification-preference-resolution'
import type { NotificationQuietHoursInput, NotificationResetInput } from './contracts'
import { notificationError } from '../domain/notification-errors'

type StoredPreferenceRow = typeof notificationPreferences.$inferSelect
type PreferenceRow = StoredPreferenceRow & { propertyId: string }
type DeliveryWindowRow = typeof notificationPropertyDeliveryWindows.$inferSelect
type UserSettingsRow = typeof notificationUserSettings.$inferSelect

/** A stored Low-ratings threshold; anything else, and every other category, is none. */
const maxRatingOf = (value: number | null): LowRatingThreshold | null =>
  isLowRatingThreshold(value) ? value : null

/** A row with a Property is that Property's own answer; one without is the person's default. */
const isPropertyRow = (row: StoredPreferenceRow): row is PreferenceRow =>
  row.propertyId !== null

const preferenceFromRow = (row: PreferenceRow): NotificationPreference => {
  const category = row.category as NotificationCategory
  const channel = row.channel as NotificationChannel
  return {
    id: notificationPreferenceId(row.id),
    userId: toUserId(row.userId),
    organizationId: toOrgId(row.organizationId),
    propertyId: toPropertyId(row.propertyId),
    category,
    channel,
    enabled: row.enabled,
    cadence: row.cadence as NotificationCadence,
    maxRating: maxRatingOf(row.maxRating),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const categoryDefaultFromRow = (
  row: StoredPreferenceRow,
): NotificationCategoryDefault => {
  const category = row.category as ConfigurableNotificationCategory
  const channel = row.channel as NotificationChannel
  return {
    userId: toUserId(row.userId),
    organizationId: toOrgId(row.organizationId),
    category,
    channel,
    enabled: row.enabled,
    cadence: row.cadence as NotificationCadence,
    maxRating: maxRatingOf(row.maxRating),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * `time` columns read back as `HH:mm:ss`; every surface and the delivery
 * policy speak `HH:mm`. A window stored with equal times is read as no window
 * at all, which is how delivery has always treated it — the CHECK refuses new
 * ones, and an older row must not make an otherwise valid save fail.
 */
const windowFromRow = (
  row: Readonly<{
    quietHoursStart: string | null
    quietHoursEnd: string | null
    urgentBypassEnabled: boolean
  }>,
): PersonalDeliveryWindow => {
  const start = row.quietHoursStart?.slice(0, 5) ?? null
  const end = row.quietHoursEnd?.slice(0, 5) ?? null
  const real = start !== null && start !== end
  return {
    quietHoursStart: real ? start : null,
    quietHoursEnd: real ? end : null,
    urgentBypassEnabled: row.urgentBypassEnabled,
  }
}

const propertyWindowFromRow = (
  row: DeliveryWindowRow,
): NotificationPropertyDeliveryWindow => ({
  userId: toUserId(row.userId),
  organizationId: toOrgId(row.organizationId),
  propertyId: toPropertyId(row.propertyId),
  ...windowFromRow(row),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
})

const userSettingsFromRow = (row: UserSettingsRow): NotificationUserSettings => ({
  userId: toUserId(row.userId),
  organizationId: toOrgId(row.organizationId),
  locale: row.locale,
  timezone: row.timezone,
  ...windowFromRow(row),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
})

const refuseMandatory = (category: NotificationCategory): void => {
  if (category === 'mandatory') {
    throw notificationError(
      'invalid_input',
      'Mandatory notifications cannot be configured',
    )
  }
}

const preferenceScope = (
  userId: string,
  orgId: string,
  propertyId: string,
  category: string,
  channel?: string,
) =>
  and(
    eq(notificationPreferences.userId, userId),
    eq(notificationPreferences.organizationId, orgId),
    eq(notificationPreferences.propertyId, propertyId),
    eq(notificationPreferences.category, category),
    channel === undefined ? undefined : eq(notificationPreferences.channel, channel),
  )

const defaultScope = (
  userId: string,
  orgId: string,
  category?: string,
  channel?: string,
) =>
  and(
    eq(notificationPreferences.userId, userId),
    eq(notificationPreferences.organizationId, orgId),
    isNull(notificationPreferences.propertyId),
    category === undefined ? undefined : eq(notificationPreferences.category, category),
    channel === undefined ? undefined : eq(notificationPreferences.channel, channel),
  )

const propertyWindowScope = (userId: string, orgId: string, propertyId?: string) =>
  and(
    eq(notificationPropertyDeliveryWindows.userId, userId),
    eq(notificationPropertyDeliveryWindows.organizationId, orgId),
    propertyId === undefined
      ? undefined
      : eq(notificationPropertyDeliveryWindows.propertyId, propertyId),
  )

/**
 * The one settings row a person holds in an Organization. Two readers want
 * different parts of it — the delivery window and the whole settings record —
 * and both must agree on which row that is.
 */
const userSettingsRow = async (db: Database, userId: string, orgId: string) => {
  const rows = await db
    .select()
    .from(notificationUserSettings)
    .where(
      and(
        eq(notificationUserSettings.userId, userId),
        eq(notificationUserSettings.organizationId, orgId),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

const scopedPreference = async (
  db: Database,
  userId: string,
  orgId: string,
  propertyId: string,
  category: string,
  channel: string,
): Promise<CategoryPreferenceValues | null> => {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(preferenceScope(userId, orgId, propertyId, category, channel))
    .limit(1)
  if (!rows[0] || !isPropertyRow(rows[0])) return null
  const preference = preferenceFromRow(rows[0])
  return {
    enabled: preference.enabled,
    cadence: preference.cadence,
    maxRating: preference.maxRating,
  }
}

// The person's default is the preference row with no Property.
const storedCategoryDefault = async (
  db: Database,
  userId: string,
  orgId: string,
  category: string,
  channel: string,
): Promise<NotificationCategoryDefault | null> => {
  const [row] = await db
    .select()
    .from(notificationPreferences)
    .where(defaultScope(userId, orgId, category, channel))
    .limit(1)
  return row ? categoryDefaultFromRow(row) : null
}

const categoryDefault = async (
  db: Database,
  userId: string,
  orgId: string,
  category: string,
  channel: string,
): Promise<CategoryPreferenceValues | null> => {
  const stored = await storedCategoryDefault(db, userId, orgId, category, channel)
  if (!stored) return null
  return {
    enabled: stored.enabled,
    cadence: stored.cadence,
    maxRating: stored.maxRating,
  }
}

const personalWindow = async (
  db: Database,
  userId: string,
  orgId: string,
): Promise<PersonalDeliveryWindow | null> => {
  const row = await userSettingsRow(db, userId, orgId)
  return row ? windowFromRow(row) : null
}

const propertyWindow = async (
  db: Database,
  userId: string,
  orgId: string,
  propertyId: string,
): Promise<PersonalDeliveryWindow | null> => {
  const rows = await db
    .select()
    .from(notificationPropertyDeliveryWindows)
    .where(propertyWindowScope(userId, orgId, propertyId))
    .limit(1)
  return rows[0] ? windowFromRow(rows[0]) : null
}

const writePreference = async (
  db: Database,
  preference: NotificationPreference,
  set: Readonly<{
    enabled: boolean
    cadence?: NotificationCadence
    maxRating?: number | null
    updatedAt: Date
  }>,
): Promise<NotificationPreference> => {
  refuseMandatory(preference.category)
  const rows = await db
    .insert(notificationPreferences)
    .values({
      id: preference.id as string,
      userId: preference.userId as string,
      organizationId: preference.organizationId as string,
      propertyId: preference.propertyId as string,
      category: preference.category,
      channel: preference.channel,
      enabled: preference.enabled,
      cadence: preference.cadence,
      maxRating: preference.maxRating ?? null,
      createdAt: preference.createdAt,
      updatedAt: preference.updatedAt,
    })
    .onConflictDoUpdate({
      target: [
        notificationPreferences.userId,
        notificationPreferences.organizationId,
        notificationPreferences.propertyId,
        notificationPreferences.category,
        notificationPreferences.channel,
      ],
      set,
    })
    .returning()
  if (!rows[0] || !isPropertyRow(rows[0]))
    throw notificationError('insert_failed', 'Preference UPSERT returned no row')
  return preferenceFromRow(rows[0])
}

export const resolveForDelivery = async (
  db: Database,
  userId: string,
  orgId: string,
  propertyId: string,
  category: string,
  channel: string,
): Promise<CategoryPreferenceValues> => {
  const property = await scopedPreference(
    db,
    userId,
    orgId,
    propertyId,
    category,
    channel,
  )
  const personalDefault = await categoryDefault(db, userId, orgId, category, channel)
  return resolveCategoryPreference({
    category: category as NotificationCategory,
    channel: channel as NotificationChannel,
    property,
    personalDefault,
  })
}

export const resolveDeliveryWindow = async (
  db: Database,
  userId: string,
  orgId: string,
  propertyId: string | null,
): Promise<PersonalDeliveryWindow> => {
  const personal = await personalWindow(db, userId, orgId)
  const override =
    propertyId === null ? null : await propertyWindow(db, userId, orgId, propertyId)
  return applyPropertyWindowOverride(personal, override)
}

/** One Property's own row for a category and channel, or null when it inherits. */
export const findPropertyPreference = scopedPreference

/**
 * Removes one Property's own row, so it inherits the person's default
 * again: how a mute taken from the bell is undone when that Property had
 * no row of its own before it.
 */
export const deletePropertyPreference = async (
  db: Database,
  userId: string,
  orgId: string,
  propertyId: string,
  category: NotificationCategory,
  channel: NotificationChannel,
): Promise<void> => {
  refuseMandatory(category)
  await db
    .delete(notificationPreferences)
    .where(preferenceScope(userId, orgId, propertyId, category, channel))
}

export const upsert = (db: Database, preference: NotificationPreference) =>
  writePreference(db, preference, {
    enabled: preference.enabled,
    cadence: preference.cadence,
    maxRating: preference.maxRating ?? null,
    updatedAt: preference.updatedAt,
  })

/**
 * Semantic category mute: insert governed defaults when no row exists, but
 * on conflict change only the enabled flag. An existing cadence must
 * survive a mute action taken from the notification feed.
 */
export const upsertEnabled = (db: Database, preference: NotificationPreference) =>
  writePreference(db, preference, {
    enabled: preference.enabled,
    updatedAt: preference.updatedAt,
  })

/** A confirmation authorizes one channel at the versions the person saw. */
export const resetPropertyCategory = async (
  db: Database,
  userId: string,
  orgId: string,
  reviewed: NotificationResetInput,
): Promise<void> => {
  const { propertyId, category } = reviewed
  refuseMandatory(category)
  const scope = preferenceScope(userId, orgId, propertyId, category, reviewed.channel)
  await db.transaction(async (tx) => {
    // Match saveCategoryDefault's lock order. A stale page must not remove
    // an override created or changed from the bell or an unsubscribe link.
    const [personal] = await tx
      .select()
      .from(notificationPreferences)
      .where(defaultScope(userId, orgId, category, reviewed.channel))
      .for('update')
    const [property] = await tx
      .select()
      .from(notificationPreferences)
      .where(scope)
      .for('update')
    if (
      property?.id !== reviewed.preferenceId ||
      property.updatedAt.toISOString() !== reviewed.updatedAt ||
      (personal?.updatedAt.toISOString() ?? null) !== reviewed.defaultUpdatedAt
    ) {
      throw notificationError(
        'invalid_input',
        'Your choices changed. Refresh and review them again.',
      )
    }
    await tx.delete(notificationPreferences).where(scope)
  })
}

export const saveCategoryDefault = async (
  db: Database,
  categoryDefaultRow: NotificationCategoryDefault,
  followingPropertyId: string | null,
): Promise<NotificationCategoryDefault> => {
  refuseMandatory(categoryDefaultRow.category)
  return db.transaction(async (tx) => {
    // The same answer as a preference row with no Property: what reads use.
    const rows = await tx
      .insert(notificationPreferences)
      .values({
        userId: categoryDefaultRow.userId as string,
        organizationId: categoryDefaultRow.organizationId as string,
        propertyId: null,
        category: categoryDefaultRow.category,
        channel: categoryDefaultRow.channel,
        enabled: categoryDefaultRow.enabled,
        cadence: categoryDefaultRow.cadence,
        maxRating: categoryDefaultRow.maxRating ?? null,
        createdAt: categoryDefaultRow.createdAt,
        updatedAt: categoryDefaultRow.updatedAt,
      })
      .onConflictDoUpdate({
        target: [
          notificationPreferences.userId,
          notificationPreferences.organizationId,
          notificationPreferences.category,
          notificationPreferences.channel,
        ],
        targetWhere: isNull(notificationPreferences.propertyId),
        set: {
          enabled: categoryDefaultRow.enabled,
          cadence: categoryDefaultRow.cadence,
          maxRating: categoryDefaultRow.maxRating ?? null,
          updatedAt: categoryDefaultRow.updatedAt,
        },
      })
      .returning()
    // Editing the default directly never deletes a property exception.
    if (followingPropertyId !== null)
      await tx
        .delete(notificationPreferences)
        .where(
          preferenceScope(
            categoryDefaultRow.userId,
            categoryDefaultRow.organizationId,
            followingPropertyId,
            categoryDefaultRow.category,
            categoryDefaultRow.channel,
          ),
        )
    if (!rows[0]) {
      throw notificationError('insert_failed', 'Category default UPSERT returned no row')
    }
    return categoryDefaultFromRow(rows[0])
  })
}

/** Apply the feed's current read scope before naming exceptions. Defaults
 * are personal and survive even when no property is currently accessible. */
export const readNotificationPreferences =
  (db: Database, propertyAccess: PropertyAccessLookup) => async (ctx: AuthContext) => {
    const { userId, organizationId } = ctx
    const visible = await getAccessiblePropertyIdsForPermission(
      propertyAccess,
      ctx,
      'notification.read',
    )
    const [preferences, categoryDefaults, propertyWindows] = await Promise.all([
      findByUser(db, userId, organizationId, visible),
      findCategoryDefaults(db, userId, organizationId),
      findPropertyDeliveryWindows(db, userId, organizationId, visible),
    ])
    return { preferences, categoryDefaults, propertyWindows }
  }

export const findByUser = async (
  db: Database,
  userId: string,
  orgId: string,
  visible: readonly string[] | null = null,
): Promise<NotificationPreference[]> => {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.organizationId, orgId),
        visible
          ? inArray(notificationPreferences.propertyId, [...visible])
          : isNotNull(notificationPreferences.propertyId),
      ),
    )
  return rows.filter(isPropertyRow).map(preferenceFromRow)
}

export const findCategoryDefaults = async (
  db: Database,
  userId: string,
  orgId: string,
): Promise<NotificationCategoryDefault[]> => {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(defaultScope(userId, orgId))
  return rows.map(categoryDefaultFromRow)
}

export const findPropertyDeliveryWindows = async (
  db: Database,
  userId: string,
  orgId: string,
  visible: readonly string[] | null = null,
): Promise<NotificationPropertyDeliveryWindow[]> => {
  const rows = await db
    .select()
    .from(notificationPropertyDeliveryWindows)
    .where(
      and(
        propertyWindowScope(userId, orgId),
        visible
          ? inArray(notificationPropertyDeliveryWindows.propertyId, [...visible])
          : undefined,
      ),
    )
  return rows.map(propertyWindowFromRow)
}

export const upsertPropertyDeliveryWindow = async (
  db: Database,
  window: NotificationPropertyDeliveryWindow,
): Promise<NotificationPropertyDeliveryWindow> => {
  const rows = await db
    .insert(notificationPropertyDeliveryWindows)
    .values({
      userId: window.userId as string,
      organizationId: window.organizationId as string,
      propertyId: window.propertyId as string,
      quietHoursStart: window.quietHoursStart,
      quietHoursEnd: window.quietHoursEnd,
      urgentBypassEnabled: window.urgentBypassEnabled,
      createdAt: window.createdAt,
      updatedAt: window.updatedAt,
    })
    .onConflictDoUpdate({
      target: [
        notificationPropertyDeliveryWindows.userId,
        notificationPropertyDeliveryWindows.organizationId,
        notificationPropertyDeliveryWindows.propertyId,
      ],
      set: {
        quietHoursStart: window.quietHoursStart,
        quietHoursEnd: window.quietHoursEnd,
        urgentBypassEnabled: window.urgentBypassEnabled,
        updatedAt: window.updatedAt,
      },
    })
    .returning()
  const row = rows[0]
  if (!row) {
    throw notificationError(
      'insert_failed',
      'Property delivery window UPSERT returned no row',
    )
  }
  return propertyWindowFromRow(row)
}

/** The override and urgent bypass are one window (ADR 0046). Never clear
 * a different window from the one reviewed, even if a retry arrives late. */
export const followPersonalWindow = async (
  db: Database,
  userId: string,
  orgId: string,
  propertyId: string,
  reviewed: NotificationQuietHoursInput['reviewed'],
): Promise<void> => {
  await db.transaction(async (tx) => {
    const [personal] = await tx
      .select()
      .from(notificationUserSettings)
      .where(
        and(
          eq(notificationUserSettings.userId, userId),
          eq(notificationUserSettings.organizationId, orgId),
        ),
      )
      .for('update')
    const scope = propertyWindowScope(userId, orgId, propertyId)
    const [current] = await tx
      .select()
      .from(notificationPropertyDeliveryWindows)
      .where(scope)
      .for('update')
    const next = applyPropertyWindowOverride(
      personal ? windowFromRow(personal) : null,
      null,
    )
    if (
      !reviewed ||
      current?.updatedAt.toISOString() !== reviewed.updatedAt ||
      next.quietHoursStart !== reviewed.quietHoursStart ||
      next.quietHoursEnd !== reviewed.quietHoursEnd ||
      next.urgentBypassEnabled !== reviewed.urgentBypassEnabled
    ) {
      throw notificationError(
        'invalid_input',
        'Your quiet hours changed. Refresh and review them again.',
      )
    }
    await tx.delete(notificationPropertyDeliveryWindows).where(scope)
  })
}

export const getUserSettings = async (
  db: Database,
  userId: string,
  orgId: string,
): Promise<NotificationUserSettings | null> => {
  const row = await userSettingsRow(db, userId, orgId)
  return row ? userSettingsFromRow(row) : null
}

export const upsertUserSettings = async (
  db: Database,
  settings: NotificationUserSettings,
): Promise<NotificationUserSettings> => {
  const rows = await db
    .insert(notificationUserSettings)
    .values({
      userId: settings.userId as string,
      organizationId: settings.organizationId as string,
      locale: settings.locale,
      timezone: settings.timezone,
      quietHoursStart: settings.quietHoursStart,
      quietHoursEnd: settings.quietHoursEnd,
      urgentBypassEnabled: settings.urgentBypassEnabled,
      createdAt: settings.createdAt,
      updatedAt: settings.updatedAt,
    })
    .onConflictDoUpdate({
      target: [notificationUserSettings.userId, notificationUserSettings.organizationId],
      set: {
        locale: settings.locale,
        timezone: settings.timezone,
        quietHoursStart: settings.quietHoursStart,
        quietHoursEnd: settings.quietHoursEnd,
        urgentBypassEnabled: settings.urgentBypassEnabled,
        updatedAt: settings.updatedAt,
      },
    })
    .returning()
  const row = rows[0]
  if (!row)
    throw notificationError('insert_failed', 'User settings UPSERT returned no row')
  return userSettingsFromRow(row)
}
