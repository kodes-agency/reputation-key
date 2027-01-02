// Common column definitions for Drizzle schemas.
// Every business table includes createdAt, updatedAt, and optionally deletedAt.
// Per architecture: "Every business table includes: id, organization_id, created_at, updated_at.
// Soft-deletable tables include deleted_at."

import { customType, timestamp } from 'drizzle-orm/pg-core'
import { modernTimezone } from '#/shared/domain/timezones'

/** Standard `created_at` column — non-null timestamp with timezone, defaults to now(). */
export const createdAtColumn = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

/** Standard `updated_at` column — non-null timestamp with timezone, defaults to now(). */
export const updatedAtColumn = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

/** Standard `deleted_at` column — nullable timestamp with timezone. For soft-deletable tables. */
export const deletedAtColumn = () => timestamp('deleted_at', { withTimezone: true })

/**
 * A column that holds an IANA timezone, always under its modern name: this
 * PostgreSQL may not know the old one, and `AT TIME ZONE` then fails the whole
 * query. Writing converts here, once for every writer. Reading converts too, so
 * a row stored before this rule compares as the zone it is and not as a change.
 * Raw SQL passes this by and sees the stored text.
 */
export const timezoneColumn = customType<{ data: string; driverData: string }>({
  dataType: () => 'varchar(64)',
  toDriver: modernTimezone,
  fromDriver: modernTimezone,
})
