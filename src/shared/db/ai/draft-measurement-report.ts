import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'

export type DraftReportFilter = Readonly<{ since?: string; propertyId?: string }>

/**
 * V3 allows at most one attempt per operation. Count each operation directly,
 * without a join to advisory generations, links or events that can disappear
 * or multiply. A failed classifier and an unused repair still cost money.
 * The time filter selects whole requests by their first retained operation.
 */
function operationBreakdown(filter: DraftReportFilter) {
  return sql`(
    WITH operations AS (
      SELECT draft_stage,actual_micros,
        min(created_at) OVER request AS started,
        row_number() OVER request AS ordinal,
        bool_and(draft_stage='classify') OVER request AS classifier_only,
        CASE
          WHEN draft_settlement='released' THEN 'released'
          WHEN state IN ('failed','cancelled') AND cost_window_id IS NULL
            AND draft_settlement IS NULL THEN 'refused'
          WHEN execution_attempt=0 THEN 'pending'
          WHEN draft_settlement IN ('known_success','known_other','known_output_invalid')
            AND budget_settled_at IS NOT NULL AND actual_micros IS NOT NULL THEN 'known'
          ELSE 'unresolved'
        END AS charge
      FROM ai_operations
      WHERE draft_stage IS NOT NULL
        AND (${filter.propertyId ?? null}::uuid IS NULL OR property_id=${filter.propertyId ?? null}::uuid)
      WINDOW request AS (PARTITION BY organization_id,property_id,actor_user_id,review_id,draft_request_key)
    ), stages AS (
      SELECT * FROM operations
      WHERE (${filter.since ?? null}::timestamptz IS NULL OR started>=${filter.since ?? null}::timestamptz)
    ), costs AS (
      SELECT name,jsonb_build_object(
        'knownCharges',count(*) FILTER(WHERE charge='known'),
        'knownMicros',coalesce(sum(actual_micros) FILTER(WHERE charge='known'),0),
        'released',count(*) FILTER(WHERE charge='released'),
        'zeroSpendRefusals',count(*) FILTER(WHERE charge='refused'),
        'unresolved',count(*) FILTER(WHERE charge='unresolved'),
        'pending',count(*) FILTER(WHERE charge='pending'),
        'spendMicros',CASE WHEN count(charge)>0 AND NOT bool_or(charge IN ('pending','unresolved'))
          THEN coalesce(sum(actual_micros) FILTER(WHERE charge='known'),0) END
      ) AS summary
      FROM (VALUES ('classify'),('write'),('repair'),('all')) AS names(name)
      LEFT JOIN stages ON name='all' OR name=draft_stage
      GROUP BY name
    )
    SELECT summary || jsonb_build_object(
      'population','Retained v3 requests by start time. Local-only actions have no operation.',
      'requests',(SELECT count(*) FROM stages WHERE ordinal=1),
      'classifierOnly',(SELECT count(*) FROM stages WHERE ordinal=1 AND classifier_only),
      'byStage',(SELECT jsonb_object_agg(name,summary) FROM costs WHERE name<>'all')
    ) FROM costs WHERE name='all'
  )`
}

/**
 * Queries only aggregate expressions. No row, identifier or text is returned.
 * Rating bands are never reported; v3 rows carry no rating at all.
 */
export async function readDraftMeasurementReport(
  db: Database,
  filter: DraftReportFilter,
): Promise<unknown> {
  const result = await db.execute(sql`
    WITH scoped AS (
      SELECT contract, trigger, "case", outcome, refusal_code, provider_attempts, latency_ms,
        adopted_at IS NOT NULL AS adopted, submitted_at IS NOT NULL AS submitted, edit_distance,
        published_at IS NOT NULL AS published, shown_at IS NOT NULL AS shown,
        dismissed_at IS NOT NULL AS dismissed, superseded_at IS NOT NULL AS superseded,
        draft_pressed, try_again_pressed, shorter_pressed, tone_pressed,
        undone_at IS NOT NULL AS undone
      FROM ai_draft_measurements
      WHERE (${filter.since ?? null}::timestamptz IS NULL OR created_at >= ${filter.since ?? null}::timestamptz)
        AND (${filter.propertyId ?? null}::uuid IS NULL OR property_id = ${filter.propertyId ?? null}::uuid)
    ), groups AS (
      SELECT contract, trigger, "case", count(*) AS generations FROM scoped GROUP BY contract, trigger, "case"
    ), refusals AS (
      SELECT refusal_code, count(*) AS count FROM scoped WHERE outcome = 'refused' GROUP BY refusal_code
    ) SELECT jsonb_build_object(
      'v3Operations', ${operationBreakdown(filter)},
      'generations', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY contract, trigger, "case") FROM groups g), '[]'::jsonb),
      'refusals', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY refusal_code) FROM refusals r), '[]'::jsonb),
      'totals', count(*), 'adopted', count(*) FILTER (WHERE adopted),
      'adoptionRate', count(*) FILTER (WHERE adopted)::double precision / nullif(count(*) FILTER (WHERE outcome = 'ready'), 0),
      'editDistanceMedian', percentile_cont(0.5) WITHIN GROUP (ORDER BY edit_distance) FILTER (WHERE adopted),
      'editDistanceP90', percentile_cont(0.9) WITHIN GROUP (ORDER BY edit_distance) FILTER (WHERE adopted),
      'editDistanceUnavailable', count(*) FILTER (WHERE submitted AND edit_distance IS NULL),
      'sentUnchangedShare', count(*) FILTER (WHERE submitted AND edit_distance = 0)::double precision / nullif(count(*) FILTER (WHERE submitted AND edit_distance IS NOT NULL), 0),
      'rewriteRate', count(*) FILTER (WHERE provider_attempts = 2)::double precision / nullif(count(*), 0),
      'latencyMedianMs', percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms),
      'latencyP90Ms', percentile_cont(0.9) WITHIN GROUP (ORDER BY latency_ms),
      'latencyP99Ms', percentile_cont(0.99) WITHIN GROUP (ORDER BY latency_ms),
      'shown', count(*) FILTER (WHERE shown), 'dismissed', count(*) FILTER (WHERE dismissed),
      'superseded', count(*) FILTER (WHERE superseded), 'submitted', count(*) FILTER (WHERE submitted),
      'published', count(*) FILTER (WHERE published),
      'undo', jsonb_build_object(
        'population', 'ready v3 generations; earlier contracts have no Undo observation',
        'readyV3', count(*) FILTER (WHERE contract = 'v3' AND outcome = 'ready'),
        'undone', count(*) FILTER (WHERE contract = 'v3' AND outcome = 'ready' AND undone),
        'unobserved', count(*) FILTER (WHERE contract <> 'v3' AND outcome = 'ready')),
      'buttons', jsonb_build_object('draft', count(*) FILTER (WHERE draft_pressed), 'try_again', count(*) FILTER (WHERE try_again_pressed), 'shorter', count(*) FILTER (WHERE shorter_pressed), 'tone', count(*) FILTER (WHERE tone_pressed))
    ) AS report FROM scoped
  `)
  return (result.rows[0] as { report: unknown }).report
}
