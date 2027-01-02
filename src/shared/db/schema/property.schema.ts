// Property context — Drizzle schema for properties table
// Per architecture: schemas live in shared/db/schema/ because Drizzle needs a single barrel.
// snake_case columns, camelCase field names.

import { sql } from 'drizzle-orm'
import {
  createdAtColumn,
  updatedAtColumn,
  deletedAtColumn,
  timezoneColumn,
} from '../columns'
import { googleConnections } from './google-connection.schema'
import { REPLY_LANGUAGE_TAG_SQL_PATTERN } from '../../reply-language-catalogue'
import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  index,
  uniqueIndex,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core'

export const properties = pgTable(
  'properties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    slug: varchar('slug', { length: 64 }).notNull(),
    timezone: timezoneColumn('timezone').notNull(),
    // Tenant-confirmed canonical BCP 47 tag used as the default language for
    // public review replies (for example, bg-Cyrl-BG). Nullable for legacy
    // properties that have not chosen a reply language yet.
    defaultReplyLanguage: varchar('default_reply_language', { length: 35 }),
    googleConnectionId: uuid('google_connection_id').references(
      () => googleConnections.id,
      { onDelete: 'set null' },
    ),
    // Canonical Google binding/profile columns. Provider resource suffixes are
    // stored only in the account/location fields.
    address: text('address'),
    gbpAccountId: varchar('gbp_account_id', { length: 255 }),
    gbpLocationId: varchar('gbp_location_id', { length: 255 }),
    profileVersion: integer('profile_version').notNull().default(1),
    googleBindingState: varchar('google_binding_state', { length: 40 })
      .notNull()
      .default('unbound'),
    googleReviewUri: varchar('google_review_uri', { length: 2048 }),
    googleReviewDestinationState: varchar('google_review_destination_state', {
      length: 32,
    })
      .notNull()
      .default('unavailable'),
    googleReviewDestinationRetrievedAt: timestamp(
      'google_review_destination_retrieved_at',
      { withTimezone: true },
    ),
    googleReviewDestinationSourceEpoch: integer('google_review_destination_source_epoch'),
    googleReviewDestinationProfileVersion: integer(
      'google_review_destination_profile_version',
    ),
    // Google's display name for the location's primary category ("Hotel",
    // "Italian restaurant"), read at import and relink. It is a hint that picks
    // the vocabulary a review analysis is steered with, never a venue type the
    // product shows or filters by (docs/BETA.md §3). Changing it moves no profile
    // version, source epoch or AI epoch, and re-analyses nothing.
    googlePrimaryCategory: varchar('google_primary_category', { length: 512 }),
    googlePrimaryCategoryUpdatedAt: timestamp('google_primary_category_updated_at', {
      withTimezone: true,
    }),
    // Erasure clears the request, fencing late discovery and its redelivery.
    googlePrimaryCategoryRefreshEventId: uuid('google_primary_category_refresh_event_id'),
    // Where this Property's Inbox starts, and the answer that was given about it.
    // A null line means every review counts as new work. A null answer means the
    // question is not answered yet, and the line of 30 days applies.
    inboxStartsAt: timestamp('inbox_starts_at', { withTimezone: true }),
    inboxHistory: varchar('inbox_history', { length: 16 }),
    profileSource: varchar('profile_source', { length: 32 }).notNull().default('legacy'),
    profileConfirmedAt: timestamp('profile_confirmed_at', { withTimezone: true }),
    profileConfirmedBy: varchar('profile_confirmed_by', { length: 255 }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: deletedAtColumn(),
    // B1.5: Lifecycle state machine (migration 0009)
    lifecycleState: varchar('lifecycle_state', { length: 20 })
      .notNull()
      .default('active'),
    lifecycleReason: text('lifecycle_reason'),
    lifecycleStateChangedAt: timestamp('lifecycle_state_changed_at', {
      withTimezone: true,
    }).defaultNow(),
    purgeScheduledFor: timestamp('purge_scheduled_for', { withTimezone: true }),
    lifecycleInitiatedBy: varchar('lifecycle_initiated_by', { length: 255 }),
    // Property locale facts. Country and timezone describe the business.
    countryCode: varchar('country_code', { length: 2 }),
    countrySource: text('country_source').default('organization_default'),
    timezoneSource: text('timezone_source').default('legacy'),
    timezoneResolvedAt: timestamp('timezone_resolved_at', { withTimezone: true }),
    sourceEpoch: integer('source_epoch').notNull().default(0),
    responsibleManagerRevision: integer('responsible_manager_revision')
      .notNull()
      .default(1),
    responsibilityNeededSince: timestamp('responsibility_needed_since', {
      withTimezone: true,
    }),
  },
  (t) => [
    uniqueIndex('properties_org_id_key').on(t.organizationId, t.id),
    uniqueIndex('properties_org_slug_unique')
      .on(t.organizationId, t.slug)
      .where(sql`deleted_at IS NULL`),
    index('properties_org_idx').on(t.organizationId),
    index('properties_org_lower_name_id_active_idx')
      .on(t.organizationId, sql`lower(${t.name})`, t.id)
      .where(sql`${t.deletedAt} IS NULL`),
    // The regenerated baseline creates this. It used to be built only by a
    // dedicated autocommit sidecar because CREATE INDEX CONCURRENTLY cannot run
    // inside the transactional migrator; a fresh database has no rows to lock,
    // so the ordinary declaration is enough.
    uniqueIndex('properties_org_gbp_location_id_unique')
      .on(t.organizationId, t.gbpLocationId)
      .where(sql`gbp_location_id IS NOT NULL AND deleted_at IS NULL`),
    // Migration 0009: lifecycle sweep lookup (all non-purged rows).
    index('properties_lifecycle_state_idx')
      .on(t.lifecycleState)
      .where(sql`lifecycle_state <> 'purged'`),
    check(
      'properties_google_binding_state_valid',
      sql`${t.googleBindingState} IN ('unbound', 'account_confirmation_required', 'active', 'disconnected')`,
    ),
    check(
      'properties_google_binding_tuple_valid',
      sql`(
        (${t.googleBindingState} = 'unbound' AND ${t.gbpAccountId} IS NULL AND ${t.gbpLocationId} IS NULL)
        OR (${t.googleBindingState} = 'account_confirmation_required' AND ${t.gbpAccountId} IS NULL AND ${t.gbpLocationId} IS NOT NULL)
        OR (${t.googleBindingState} IN ('active', 'disconnected') AND ${t.googleConnectionId} IS NOT NULL AND ${t.gbpAccountId} IS NOT NULL AND ${t.gbpLocationId} IS NOT NULL)
      )`,
    ),
    check(
      'properties_google_binding_suffix_valid',
      sql`(
        (${t.gbpAccountId} IS NULL OR (char_length(${t.gbpAccountId}) >= 1 AND char_length(${t.gbpAccountId}) <= 255 AND ${t.gbpAccountId} !~ '[/?#[:space:][:cntrl:]]'))
        AND (${t.gbpLocationId} IS NULL OR (char_length(${t.gbpLocationId}) >= 1 AND char_length(${t.gbpLocationId}) <= 255 AND ${t.gbpLocationId} !~ '[/?#[:space:][:cntrl:]]'))
      )`,
    ),
    check('properties_google_profile_version_valid', sql`${t.profileVersion} >= 1`),
    check(
      'properties_google_review_destination_valid',
      sql`(
        (
          ${t.googleReviewDestinationState} IN ('verified', 'awaiting_refresh')
          AND ${t.googleReviewUri} IS NOT NULL
          AND ${t.googleReviewUri} ~ '^https://'
          AND ${t.googleReviewDestinationRetrievedAt} IS NOT NULL
          AND ${t.googleReviewDestinationSourceEpoch} >= 0
          AND ${t.googleReviewDestinationProfileVersion} >= 1
        )
        OR (
          ${t.googleReviewDestinationState} = 'unavailable'
          AND ${t.googleReviewUri} IS NULL
          AND ${t.googleReviewDestinationRetrievedAt} IS NULL
          AND ${t.googleReviewDestinationSourceEpoch} IS NULL
          AND ${t.googleReviewDestinationProfileVersion} IS NULL
        )
      )`,
    ),
    check(
      'properties_google_primary_category_valid',
      sql`(
        ${t.googlePrimaryCategory} IS NULL
        OR (
          char_length(${t.googlePrimaryCategory}) BETWEEN 1 AND 512
          AND ${t.googlePrimaryCategory} = btrim(${t.googlePrimaryCategory})
          AND ${t.googlePrimaryCategoryUpdatedAt} IS NOT NULL
        )
      )`,
    ),
    check(
      'properties_default_reply_language_valid',
      sql`${t.defaultReplyLanguage} IS NULL OR ${t.defaultReplyLanguage} ~ ${sql.raw(`'${REPLY_LANGUAGE_TAG_SQL_PATTERN}'`)}`,
    ),
    check(
      'properties_google_profile_confirmation_valid',
      sql`(
        (${t.profileSource} = 'legacy' AND ${t.profileConfirmedAt} IS NULL AND ${t.profileConfirmedBy} IS NULL)
        OR (${t.profileSource} = 'tenant_confirmed' AND ${t.profileConfirmedAt} IS NOT NULL AND ${t.profileConfirmedBy} IS NOT NULL)
      )`,
    ),
    // Migration 0009: pins the lifecycle machine's persisted states.
    check(
      'properties_lifecycle_state_valid',
      sql`${t.lifecycleState} IN ('active', 'suspended', 'archived', 'disconnecting', 'purge_pending', 'purging', 'purged')`,
    ),
    check(
      'properties_responsible_manager_revision_positive',
      sql`${t.responsibleManagerRevision} >= 1`,
    ),
  ],
)

// Explicit workflow/notification responsibility. This is intentionally
// independent from Property access grants and Staff attribution.
export const propertyResponsibleManagers = pgTable(
  'property_responsible_managers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    userId: varchar('user_id', { length: 255 }).notNull(),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull(),
    effectiveTo: timestamp('effective_to', { withTimezone: true }),
    createdBy: varchar('created_by', { length: 255 }).notNull(),
    endReason: varchar('end_reason', { length: 500 }),
  },
  (t) => [
    index('property_rm_org_property_idx').on(t.organizationId, t.propertyId),
    index('property_rm_org_user_idx').on(t.organizationId, t.userId),
    uniqueIndex('property_rm_unique_active_manager')
      .on(t.organizationId, t.propertyId, t.userId)
      .where(sql`effective_to IS NULL`),
    foreignKey({
      name: 'property_rm_property_tenant_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('cascade'),
    check(
      'property_rm_interval_valid',
      sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
  ],
)
