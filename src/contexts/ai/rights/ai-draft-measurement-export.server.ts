// Reply drafting usage measurement in the AI Organization export: the
// retained generations of every Property whose Reply Drafting consent is
// enabled now, and the sparse Reply revision links that attribute them, as two
// allowlisted record lists. No operation, request key, actor, review, case or
// rating source leaves, and a v3 generation carries only `unrecorded`.
//
// A generation counts only under the consent it was drafted under: its
// operation must sit on the Property's current authorization lineage and
// Reply Drafting epoch, so a row outliving a withdrawal is never exported. A
// link is exported only for an exported generation adopted into that very
// reply, on the same review and Property. Its exclusive end is its recorded end
// or the reply's next change, whichever comes first, so a later change the
// export leaves out, or one whose generation was deleted after the end was
// recorded, never extends it. A null link is exported only where it ends an
// exported generation.

import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'

const UTC_TIMESTAMP_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
const CONTRACTS: ReadonlySet<string> = new Set(['v1', 'v2', 'v3'])
const EARLIER_RATING_BANDS: ReadonlySet<string> = new Set(['low', 'middle', 'high'])
const V3_RATING_BAND = 'unrecorded'

export const AI_EXPORT_DRAFT_MEASUREMENT_COLUMNS = [
  'measurement_id',
  'property_id',
  'contract',
  'intent',
  'trigger',
  'language',
  'tone',
  'rating_band',
  'provider_attempts',
  'outcome',
  'refusal_code',
  'latency_ms',
  'created_at',
  'draft_pressed',
  'try_again_pressed',
  'shorter_pressed',
  'tone_pressed',
  'shown_at',
  'superseded_at',
  'dismissed_at',
  'adopted_at',
  'submitted_at',
  'published_at',
  'undone_at',
  'edit_distance',
  'edited_before_submit',
] as const

export const AI_EXPORT_DRAFT_MEASUREMENT_LINK_COLUMNS = [
  'property_id',
  'reply_id',
  'reply_revision',
  'measurement_id',
  'ends_before_revision',
] as const

const EVENT_TIMES = [
  'created_at',
  'shown_at',
  'superseded_at',
  'dismissed_at',
  'adopted_at',
  'submitted_at',
  'published_at',
  'undone_at',
] as const

type ExportRow = Record<string, unknown>

export type DraftMeasurementExport = Readonly<{
  generations: ReadonlyArray<ExportRow>
  links: ReadonlyArray<ExportRow>
}>

/**
 * The generations the export may name, as `FROM … WHERE` over the aliases
 * `generation`, `merchant` and `operation`.
 */
function exportableGenerations(organizationId: string): SQL {
  return sql`FROM ai_draft_measurements AS generation
    INNER JOIN merchant_ai_enablement AS merchant
      ON merchant.organization_id = generation.organization_id
     AND merchant.property_id = generation.property_id
    INNER JOIN ai_operations AS operation
      ON operation.id = generation.operation_id
     AND operation.organization_id = generation.organization_id
     AND operation.property_id = generation.property_id
     AND operation.review_id = generation.review_id
    WHERE generation.organization_id = ${organizationId}
      AND generation.contract IN ('v1', 'v2', 'v3')
      AND merchant.state = 'enabled'
      AND merchant.capabilities @> ARRAY['reply_drafting']::text[]
      AND operation.capability = 'reply_drafting'
      AND operation.authorization_lineage_id = merchant.authorization_lineage_id
      AND operation.capability_fences->>'replyDraftingEpoch' = merchant.reply_drafting_epoch::text`
}

const utc = (column: (typeof EVENT_TIMES)[number]): SQL =>
  sql`to_char(generation.${sql.identifier(column)} AT TIME ZONE 'UTC', ${UTC_TIMESTAMP_FORMAT}) AS ${sql.identifier(column)}`

export function draftMeasurementsQuery(organizationId: string): SQL {
  return sql`SELECT
      generation.id::text AS measurement_id,
      generation.property_id::text AS property_id,
      generation.contract,
      generation.intent,
      generation.trigger,
      generation.language,
      generation.tone,
      generation.rating_band,
      generation.provider_attempts,
      generation.outcome,
      generation.refusal_code,
      generation.latency_ms,
      generation.draft_pressed,
      generation.try_again_pressed,
      generation.shorter_pressed,
      generation.tone_pressed,
      ${sql.join(EVENT_TIMES.map(utc), sql`, `)},
      generation.edit_distance,
      generation.edited_before_submit
    ${exportableGenerations(organizationId)}
    ORDER BY generation.property_id, generation.created_at, generation.id`
}

export function draftMeasurementLinksQuery(organizationId: string): SQL {
  return sql`WITH exported AS (
      SELECT generation.id, generation.property_id, generation.review_id,
             generation.adopted_reply_id
      ${exportableGenerations(organizationId)}
    ), chain AS (
      SELECT link.reply_id, link.reply_revision, link.generation_id,
             link.ends_before_revision, review.property_id,
             lead(link.reply_revision) OVER reply_order AS next_revision,
             exported.id IS NOT NULL AS attributed
      FROM ai_draft_measurement_links AS link
      INNER JOIN replies AS reply
        ON reply.id = link.reply_id
       AND reply.organization_id = ${organizationId}
      INNER JOIN reviews AS review
        ON review.id = reply.review_id
       AND review.organization_id = reply.organization_id
      LEFT JOIN exported
        ON exported.id = link.generation_id
       AND exported.property_id = review.property_id
       AND exported.review_id = review.id
       AND exported.adopted_reply_id = reply.id
      WINDOW reply_order AS (PARTITION BY link.reply_id ORDER BY link.reply_revision)
    ), bounded AS (
      SELECT chain.*,
             least(chain.ends_before_revision, chain.next_revision) AS bounded_end
      FROM chain
    ), marked AS (
      SELECT bounded.*,
             bounded.attributed
               AND (bounded.bounded_end IS NULL OR bounded.bounded_end > bounded.reply_revision)
               AS kept,
             lag(
               bounded.attributed
                 AND (bounded.bounded_end IS NULL OR bounded.bounded_end > bounded.reply_revision)
             ) OVER (PARTITION BY bounded.reply_id ORDER BY bounded.reply_revision)
               AS ends_kept
      FROM bounded
    )
    SELECT
      marked.property_id::text AS property_id,
      marked.reply_id::text AS reply_id,
      marked.reply_revision::text AS reply_revision,
      marked.generation_id::text AS measurement_id,
      CASE WHEN marked.generation_id IS NULL THEN NULL
           ELSE marked.bounded_end::text END AS ends_before_revision
    FROM marked
    WHERE (marked.generation_id IS NOT NULL AND marked.kept)
       OR (marked.generation_id IS NULL AND marked.ends_kept IS TRUE)
    ORDER BY marked.property_id, marked.reply_id, marked.reply_revision`
}

function inconsistent(reason: string): never {
  throw new Error(`AI draft measurement export is inconsistent: ${reason}`)
}

function revision(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) inconsistent('a revision is not safe')
  return parsed
}

function shapeGeneration(row: ExportRow): ExportRow {
  const contract = String(row.contract)
  if (!CONTRACTS.has(contract)) inconsistent('a generation has an unknown contract')
  const band = row.rating_band
  if (contract === 'v3' && band !== V3_RATING_BAND) {
    inconsistent('a v3 generation carries a rating band')
  }
  if (contract !== 'v3' && !EARLIER_RATING_BANDS.has(String(band))) {
    inconsistent('an earlier generation has no rating band of its contract')
  }
  const shaped = Object.fromEntries(
    AI_EXPORT_DRAFT_MEASUREMENT_COLUMNS.map((column) => [column, row[column] ?? null]),
  )
  // Earlier contracts never observed Undo.
  return contract === 'v3' ? shaped : { ...shaped, undone_at: null }
}

function shapeLink(row: ExportRow): ExportRow {
  const replyRevision = revision(row.reply_revision)
  const end = row.ends_before_revision == null ? null : revision(row.ends_before_revision)
  if (end !== null && end <= replyRevision) inconsistent('a link ends before it starts')
  return {
    property_id: row.property_id ?? null,
    reply_id: row.reply_id ?? null,
    reply_revision: replyRevision,
    measurement_id: row.measurement_id ?? null,
    ends_before_revision: end,
  }
}

function checkLinks(
  links: ReadonlyArray<ExportRow>,
  generationProperty: ReadonlyMap<string, unknown>,
): void {
  const revisions = new Set<string>()
  const replyProperty = new Map<unknown, unknown>()
  links.forEach((link, index) => {
    const key = `${String(link.reply_id)}:${String(link.reply_revision)}`
    if (revisions.has(key)) inconsistent('a reply revision appears twice')
    revisions.add(key)
    const filed = replyProperty.get(link.reply_id)
    if (filed !== undefined && filed !== link.property_id) {
      inconsistent('a reply is filed under two Properties')
    }
    replyProperty.set(link.reply_id, link.property_id)
    if (link.measurement_id !== null) {
      if (generationProperty.get(String(link.measurement_id)) !== link.property_id) {
        inconsistent('a link names a generation the export leaves out')
      }
      return
    }
    const previous = links[index - 1]
    if (
      !previous ||
      previous.reply_id !== link.reply_id ||
      previous.measurement_id === null ||
      link.ends_before_revision !== null
    ) {
      inconsistent('a null link ends no exported generation')
    }
  })
}

/**
 * Shapes both lists to their allowlists and refuses an export whose lists
 * disagree, so nothing leaves that the selection rules did not admit.
 * `links` must be ordered by Property, reply and revision.
 */
export function checkedDraftMeasurementExport(
  generationRows: ReadonlyArray<ExportRow>,
  linkRows: ReadonlyArray<ExportRow>,
): DraftMeasurementExport {
  const generations = generationRows.map(shapeGeneration)
  const generationProperty = new Map<string, unknown>()
  for (const generation of generations) {
    const id = String(generation.measurement_id)
    if (generationProperty.has(id)) inconsistent('a generation appears twice')
    generationProperty.set(id, generation.property_id)
  }
  const links = linkRows.map(shapeLink)
  checkLinks(links, generationProperty)
  return { generations, links }
}

/** Both lists from one snapshot the caller holds. */
export async function readDraftMeasurementExport(
  tx: Pick<Database, 'execute'>,
  organizationId: string,
): Promise<DraftMeasurementExport> {
  const generations = (await tx.execute(draftMeasurementsQuery(organizationId)))
    .rows as ExportRow[]
  const links = (await tx.execute(draftMeasurementLinksQuery(organizationId)))
    .rows as ExportRow[]
  return checkedDraftMeasurementExport(generations, links)
}
