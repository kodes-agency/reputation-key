import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'
import { properties } from './property.schema'
import { propertyReplyVoices } from './reply-library.schema'

/** The seven written cases a scenario decision can select. */
export const REPLY_SCENARIO_VOICE_WRITTEN_CASES = Object.freeze([
  'serious',
  'money',
  'complaint',
  'mixed',
  'praise_with_issue',
  'praise',
  'unclear',
] as const)

/** Written cases, the three star groups and the single stars of a split group. */
export const REPLY_SCENARIO_VOICE_CASES = Object.freeze([
  ...REPLY_SCENARIO_VOICE_WRITTEN_CASES,
  'stars_1_2',
  'stars_3',
  'stars_4_5',
  'star_1',
  'star_2',
  'star_4',
  'star_5',
] as const)

/** `all` applies to every language; the others are exact reply language groups. */
export const REPLY_SCENARIO_VOICE_LANGUAGES = Object.freeze([
  'all',
  'en-Latn',
  'es-Latn',
  'bg-Cyrl',
] as const)

/** `base` is the whole case; the narrow topics apply only to a written case. */
export const REPLY_SCENARIO_VOICE_TOPICS = Object.freeze([
  'base',
  'parking',
  'waiting_time',
  'room_cleanliness',
] as const)

export const REPLY_VOICE_DETAIL_KINDS = Object.freeze(['contact', 'signer'] as const)

export type ReplyScenarioVoiceCase = (typeof REPLY_SCENARIO_VOICE_CASES)[number]
export type ReplyScenarioVoiceLanguage = (typeof REPLY_SCENARIO_VOICE_LANGUAGES)[number]
export type ReplyScenarioVoiceTopic = (typeof REPLY_SCENARIO_VOICE_TOPICS)[number]
export type ReplyVoiceDetailKind = (typeof REPLY_VOICE_DETAIL_KINDS)[number]

/** Bound on each JSON document, well above a complete set of language forms. */
const MAX_JSON_BYTES = 8192
const MAX_ROTATION_KEYS = 256

const quotedList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '))

/**
 * Contacts and signers an admin confirmed at one property. Only approved,
 * current details live here: a row is written when an admin confirms it, never
 * inferred from history, account defaults or the admin's own identity.
 */
export const replyVoiceDetails = pgTable(
  'reply_voice_details',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').notNull().defaultRandom(),
    kind: varchar('kind', { length: 16 }).$type<ReplyVoiceDetailKind>().notNull(),
    label: varchar('label', { length: 80 }).notNull(),
    forms: jsonb('forms').$type<Readonly<Record<string, unknown>>>().notNull(),
    revision: integer('revision').notNull().default(1),
    confirmedBy: varchar('confirmed_by', { length: 255 }).notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({
      name: 'reply_voice_details_pk',
      columns: [t.organizationId, t.propertyId, t.id],
    }),
    unique('reply_voice_details_kind_key').on(
      t.organizationId,
      t.propertyId,
      t.id,
      t.kind,
    ),
    foreignKey({
      name: 'reply_voice_details_property_tenant_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    check(
      'reply_voice_details_kind_valid',
      sql`${t.kind} IN (${quotedList(REPLY_VOICE_DETAIL_KINDS)})`,
    ),
    check(
      'reply_voice_details_label_valid',
      sql`char_length(${t.label}) BETWEEN 1 AND 80 AND ${t.label} = btrim(${t.label})`,
    ),
    check(
      'reply_voice_details_forms_valid',
      sql`jsonb_typeof(${t.forms}) = 'object' AND ${t.forms} <> '{}'::jsonb AND octet_length(${t.forms}::text) <= ${sql.raw(String(MAX_JSON_BYTES))}`,
    ),
    check('reply_voice_details_revision_positive', sql`${t.revision} >= 1`),
    check(
      'reply_voice_details_confirmed_by_valid',
      sql`char_length(btrim(${t.confirmedBy})) > 0`,
    ),
  ],
)

/**
 * Sparse property settings for one case, language and topic. A missing row
 * inherits; a row holds only explicit choices. Contact and signer references
 * stay in their own columns so the database checks property and kind.
 */
export const replyScenarioVoices = pgTable(
  'reply_scenario_voices',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    scenario: varchar('scenario', { length: 24 })
      .$type<ReplyScenarioVoiceCase>()
      .notNull(),
    language: varchar('language', { length: 16 })
      .$type<ReplyScenarioVoiceLanguage>()
      .notNull(),
    topic: varchar('topic', { length: 24 })
      .$type<ReplyScenarioVoiceTopic>()
      .notNull()
      .default('base'),
    settings: jsonb('settings')
      .$type<Readonly<Record<string, unknown>>>()
      .notNull()
      .default({}),
    contactId: uuid('contact_id'),
    contactKind: varchar('contact_kind', { length: 16 })
      .$type<'contact'>()
      .notNull()
      .default('contact'),
    signerId: uuid('signer_id'),
    signerKind: varchar('signer_kind', { length: 16 })
      .$type<'signer'>()
      .notNull()
      .default('signer'),
  },
  (t) => [
    primaryKey({
      name: 'reply_scenario_voices_pk',
      columns: [t.organizationId, t.propertyId, t.scenario, t.language, t.topic],
    }),
    foreignKey({
      name: 'reply_scenario_voices_property_voice_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [
        propertyReplyVoices.organizationId,
        propertyReplyVoices.propertyId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'reply_scenario_voices_contact_fk',
      columns: [t.organizationId, t.propertyId, t.contactId, t.contactKind],
      foreignColumns: [
        replyVoiceDetails.organizationId,
        replyVoiceDetails.propertyId,
        replyVoiceDetails.id,
        replyVoiceDetails.kind,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'reply_scenario_voices_signer_fk',
      columns: [t.organizationId, t.propertyId, t.signerId, t.signerKind],
      foreignColumns: [
        replyVoiceDetails.organizationId,
        replyVoiceDetails.propertyId,
        replyVoiceDetails.id,
        replyVoiceDetails.kind,
      ],
    }).onDelete('restrict'),
    check(
      'reply_scenario_voices_scenario_valid',
      sql`${t.scenario} IN (${quotedList(REPLY_SCENARIO_VOICE_CASES)})`,
    ),
    check(
      'reply_scenario_voices_language_valid',
      sql`${t.language} IN (${quotedList(REPLY_SCENARIO_VOICE_LANGUAGES)})`,
    ),
    check(
      'reply_scenario_voices_topic_valid',
      sql`${t.topic} IN (${quotedList(REPLY_SCENARIO_VOICE_TOPICS)}) AND (${t.topic} = 'base' OR ${t.scenario} IN (${quotedList(REPLY_SCENARIO_VOICE_WRITTEN_CASES)}))`,
    ),
    check(
      'reply_scenario_voices_settings_valid',
      sql`jsonb_typeof(${t.settings}) = 'object' AND octet_length(${t.settings}::text) <= ${sql.raw(String(MAX_JSON_BYTES))}`,
    ),
    check(
      'reply_scenario_voices_explicit',
      sql`${t.settings} <> '{}'::jsonb OR ${t.contactId} IS NOT NULL OR ${t.signerId} IS NOT NULL`,
    ),
    check(
      'reply_scenario_voices_reference_kinds_valid',
      sql`${t.contactKind} = 'contact' AND ${t.signerKind} = 'signer'`,
    ),
  ],
)

/**
 * Property-level order of the active library keys of one option set, oldest
 * use first. No review, reply, time or event is recorded here.
 */
export const replyLibraryRotation = pgTable(
  'reply_library_rotation',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    setKey: varchar('set_key', { length: 64 }).notNull(),
    orderedKeys: text('ordered_keys').array().notNull(),
  },
  (t) => [
    primaryKey({
      name: 'reply_library_rotation_pk',
      columns: [t.organizationId, t.propertyId, t.setKey],
    }),
    foreignKey({
      name: 'reply_library_rotation_property_tenant_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    check('reply_library_rotation_set_key_valid', sql`${t.setKey} ~ '^[0-9a-f]{64}$'`),
    check(
      'reply_library_rotation_keys_valid',
      sql`cardinality(${t.orderedKeys}) BETWEEN 1 AND ${sql.raw(String(MAX_ROTATION_KEYS))} AND array_ndims(${t.orderedKeys}) = 1 AND array_position(${t.orderedKeys}, NULL) IS NULL AND array_position(${t.orderedKeys}, '') IS NULL`,
    ),
  ],
)
