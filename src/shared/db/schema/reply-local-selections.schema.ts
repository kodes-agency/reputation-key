import { sql } from 'drizzle-orm'
import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
  foreignKey,
  unique,
  index,
  check,
} from 'drizzle-orm/pg-core'
import { replyScopeColumns } from './reply-delivery-columns'
import { reviews, replies } from './review.schema'
import { reviewSourceContents } from './review-source-content.schema'

/** A wording key may identify a rating. It expires with the input, even when
 * the manager's words outlive it. The Reply keeps only an opaque selection ID. */
export const replyLocalSelections = pgTable(
  'reply_local_selections',
  {
    selectionId: uuid('selection_id').primaryKey().defaultRandom(),
    ...replyScopeColumns(),
    inputVersion: uuid('input_version').notNull(),
    route: varchar('route', { length: 24 })
      .$type<'rating' | 'short_phrase' | 'explicit_template' | 'library_load'>()
      .notNull(),
    choice: jsonb('choice').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    unique('reply_local_selections_reply_unique').on(
      t.organizationId,
      t.reviewId,
      t.replyId,
    ),
    foreignKey({
      name: 'reply_local_selections_review_fk',
      columns: [t.organizationId, t.propertyId, t.reviewId],
      foreignColumns: [reviews.organizationId, reviews.propertyId, reviews.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'reply_local_selections_reply_fk',
      columns: [t.organizationId, t.reviewId, t.replyId],
      foreignColumns: [replies.organizationId, replies.reviewId, replies.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'reply_local_selections_source_fk',
      columns: [t.reviewId],
      foreignColumns: [reviewSourceContents.reviewId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'reply_local_selections_input_fk',
      columns: [t.organizationId, t.propertyId, t.reviewId, t.inputVersion],
      foreignColumns: [
        reviewSourceContents.organizationId,
        reviewSourceContents.propertyId,
        reviewSourceContents.reviewId,
        reviewSourceContents.replyInputVersion,
      ],
    })
      .onUpdate('restrict')
      .onDelete('cascade'),
    index('reply_local_selections_expiry_idx').on(t.expiresAt, t.selectionId),
    check(
      'reply_local_selections_route_valid',
      sql.raw(`(route IN ('rating','short_phrase','explicit_template','library_load'))`),
    ),
    check(
      'reply_local_selections_choice_valid',
      sql.raw(`((jsonb_typeof(choice) = 'object' AND choice->>'version' = '1'
  AND octet_length(choice::text) BETWEEN 16 AND 8192
  AND NOT choice ?| ARRAY['text','body','rating','star','contact','signature','actor','operationId','token','requestKey','preparation']) IS TRUE)`),
    ),
  ],
)
