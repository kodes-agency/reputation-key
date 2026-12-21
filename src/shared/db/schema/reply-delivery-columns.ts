import { sql } from 'drizzle-orm'
import {
  check,
  uuid,
  integer,
  bigint,
  varchar,
  timestamp,
  jsonb,
} from 'drizzle-orm/pg-core'

// Rebuild the column objects for each table sharing the same scoped reply key.
export const replyScopeColumns = () => ({
  organizationId: varchar('organization_id', { length: 255 }).notNull(),
  propertyId: uuid('property_id').notNull(),
  reviewId: uuid('review_id').notNull(),
  replyId: uuid('reply_id').notNull(),
})

// Nullable for earlier client generations. The current UUID for publication
// is always read independently of either kind of stored authorship.
export const replyOriginColumns = () => ({
  originOperationId: uuid('origin_operation_id'),
  originSourceEpoch: integer('origin_source_epoch'),
  originSourceRevision: bigint('origin_source_revision', { mode: 'number' }),
  originBaseReplyStateRevision: bigint('origin_base_reply_state_revision', {
    mode: 'number',
  }),
  originReplyDraftingEpoch: integer('origin_reply_drafting_epoch'),
  originPropertyProfileVersion: integer('origin_property_profile_version'),
  originAiProfileVersion: varchar('origin_ai_profile_version', { length: 100 }),
  originReplyTemplateId: varchar('origin_reply_template_id', { length: 64 }),
  originReplyTemplateCatalogueVersion: varchar(
    'origin_reply_template_catalogue_version',
    { length: 100 },
  ),
  originReplyTemplateCatalogueDigest: varchar('origin_reply_template_catalogue_digest', {
    length: 64,
  }),
  originConcreteLanguageTag: varchar('origin_concrete_language_tag', {
    length: 35,
  }),
  originTemplateGroup: varchar('origin_template_group', { length: 35 }),
  aiDraftExpiresAt: timestamp('ai_draft_expires_at', { withTimezone: true }),
  submittedInputVersion: uuid('submitted_input_version'),
  originKind: varchar('origin_kind', { length: 10 }).$type<
    'manual' | 'local' | 'provider'
  >(),
  originInputVersion: uuid('origin_input_version'),
  originSelectionId: uuid('origin_selection_id'),
  originWriter: jsonb('origin_writer'),
  adoptionId: uuid('adoption_id'),
  detailBlocks: jsonb('detail_blocks'),
})

export const replyDeliveryChecks = () => [
  check(
    'replies_adoption_identity_valid',
    sql.raw("(adoption_id IS NOT NULL) = (origin_kind IS NOT DISTINCT FROM 'provider')"),
  ),
  check(
    'replies_submission_input_valid',
    sql.raw(
      `(submitted_input_version IS NULL OR (source = 'internal' AND status = 'pending_approval'))`,
    ),
  ),
  check(
    'replies_delivery_origin_valid',
    sql.raw(`((
  (origin_kind IS NULL AND origin_input_version IS NULL AND origin_selection_id IS NULL AND origin_writer IS NULL AND origin_ai_profile_version IS DISTINCT FROM 'reply-draft-v5')
  OR (source = 'internal' AND template_layer IS NULL AND template_ref IS NULL
      AND template_revision IS NULL AND template_wording_key IS NULL AND (
    (origin_kind = 'manual' AND authorship = 'human' AND origin_input_version IS NULL AND origin_selection_id IS NULL AND origin_writer IS NULL)
    OR (origin_kind = 'local' AND authorship = 'human' AND origin_input_version IS NOT NULL AND origin_selection_id IS NOT NULL AND origin_writer IS NULL AND reply_language_tag IS NOT NULL)
    OR (origin_kind = 'provider' AND authorship = 'ai_assisted' AND origin_input_version IS NOT NULL
      AND origin_selection_id IS NULL AND origin_operation_id IS NOT NULL AND origin_ai_profile_version = 'reply-draft-v5'
      AND reply_language_tag IS NOT NULL AND origin_concrete_language_tag = reply_language_tag
      AND origin_writer IS NOT NULL AND jsonb_typeof(origin_writer) = 'object'
      AND origin_writer->>'version' = '5' AND octet_length(origin_writer::text) BETWEEN 16 AND 8192)
  ))
) IS TRUE)`),
  ),
  check(
    'replies_detail_blocks_valid',
    sql.raw(`(detail_blocks IS NULL OR (origin_kind IS NOT NULL AND
  CASE WHEN jsonb_typeof(detail_blocks) = 'array' THEN
    jsonb_array_length(detail_blocks) BETWEEN 1 AND 4 AND octet_length(detail_blocks::text) <= 8192
  ELSE false END))`),
  ),
]
