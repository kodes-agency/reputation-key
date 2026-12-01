import {
  currentCorrectionTips,
  effectiveValue,
} from '../readings/effective-readings.server'
import { readPortalLastScans } from './portal-last-scans.server'
//
// Answers for every requested Portal in six statements, however many there
// are: the governed sums (per Portal, per group the reading sat under, per
// measure), the groups every reading sat under (counted or not), the
// unattributed Google-open clicks, the evidence for every family and the personal
// Portal ids. It counts exactly what a single Portal's Results view counts, through
// the same definitions (portal-analytics-shared.server.ts) and the same evidence
// statement (portal-analytics-evidence.server.ts), so a row here can never disagree
// with that Portal's own Results.
//
// Each statement scans its big table once, filtered to the requested Portals,
// and groups before anything is joined. Never join Portal-sized sets to
// `metric_readings` or `outbox_events` here: the Fleet projection went quadratic
// that way.

import type { Database, Tx } from '#/shared/db'
import { metricReadings, portals as portalRows } from '#/shared/db/schema'
import { and, count, eq, gte, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm'
import { trace } from '#/shared/observability/trace'
import {
  portalGroupId,
  portalId as toPortalId,
  type OrganizationId,
  type PortalId,
  type PropertyId,
} from '#/shared/domain/ids'
import type {
  PortalResultsCell,
  PortalResultsOverviewRepository,
  PortalResultsPortalEvidence,
  PortalResultsReadingGroup,
  PortalResultsWindow,
} from './portal-results-overview-repository.port.server'
import { portalMetricEvidenceSql } from './portal-analytics-evidence.server'
import {
  PORTAL_DESTINATION_CLICK_KEY,
  PORTAL_RATING_KEY,
  countedPortalReadingWhere,
  foldEvidenceRows,
  governedPortalWhere,
  PORTAL_ANALYTICS_VERSION_IDS,
  portalEvidenceFamilies,
  withStatementTimeout,
  type EvidenceRow,
} from './portal-analytics-shared.server'

type Roster = Readonly<{
  /** Lower-cased, the way the database prints a uuid. */
  portalIds: readonly PortalId[]
  propertyIds: readonly PropertyId[]
}>

function windowedScope(
  organizationId: OrganizationId,
  roster: Roster,
  window: PortalResultsWindow,
): SQL | undefined {
  return and(
    eq(metricReadings.organizationId, organizationId),
    inArray(metricReadings.propertyId, [...roster.propertyIds]),
    inArray(metricReadings.portalId, [...roster.portalIds]),
    gte(metricReadings.eventAt, window.startAt),
    lt(metricReadings.eventAt, window.endAt),
  )
}

/** A counted cell of a Portal under the group its reading sat under. */
function cellOf(
  row: Readonly<{ portalId: string | null; groupId: string | null }>,
  metricKey: string,
  total: number,
  count: number,
): PortalResultsCell {
  return {
    portalId: toPortalId(row.portalId ?? ''),
    groupId: row.groupId === null ? null : portalGroupId(row.groupId),
    metricKey,
    total,
    count,
  }
}

async function readCells(
  db: Database,
  tx: Tx,
  scope: SQL | undefined,
): Promise<readonly PortalResultsCell[]> {
  const correctionTips = currentCorrectionTips(db)
  const value = effectiveValue(correctionTips)
  const rows = await tx
    .select({
      portalId: metricReadings.portalId,
      groupId: metricReadings.groupId,
      metricKey: metricReadings.metricKey,
      total: sql<number>`SUM(${value})`,
      count: count(value),
    })
    .from(metricReadings)
    .leftJoin(correctionTips, eq(correctionTips.readingId, metricReadings.id))
    .where(and(governedPortalWhere(scope), countedPortalReadingWhere(value)))
    .groupBy(metricReadings.portalId, metricReadings.groupId, metricReadings.metricKey)
  return rows.flatMap((row) =>
    row.portalId === null
      ? []
      : [cellOf(row, row.metricKey, Number(row.total ?? 0), Number(row.count ?? 0))],
  )
}

/**
 * How many private ratings gave each star, per Portal and group: the mix a
 * change in an average needs to know its own noise. Counted exactly as the
 * rating sums are. One cell per star, keyed `portal.rating.star.N`.
 */
async function readStarCells(
  db: Database,
  tx: Tx,
  scope: SQL | undefined,
): Promise<readonly PortalResultsCell[]> {
  const correctionTips = currentCorrectionTips(db)
  const value = effectiveValue(correctionTips)
  const rows = await tx
    .select({
      portalId: metricReadings.portalId,
      groupId: metricReadings.groupId,
      stars: sql<number>`${value}`,
      count: count(value),
    })
    .from(metricReadings)
    .leftJoin(correctionTips, eq(correctionTips.readingId, metricReadings.id))
    .where(
      and(
        governedPortalWhere(scope),
        countedPortalReadingWhere(value),
        eq(metricReadings.metricKey, PORTAL_RATING_KEY),
      ),
    )
    .groupBy(metricReadings.portalId, metricReadings.groupId, value)
  return rows.flatMap((row) =>
    row.portalId === null
      ? []
      : [
          cellOf(
            row,
            `${PORTAL_RATING_KEY}.star.${Number(row.stars)}`,
            Number(row.stars) * Number(row.count),
            Number(row.count),
          ),
        ],
  )
}

/** Google-open readings that never recorded which link was opened, per Portal. */
async function readUnattributedClicks(
  db: Database,
  tx: Tx,
  scope: SQL | undefined,
): Promise<ReadonlyMap<string, number>> {
  const correctionTips = currentCorrectionTips(db)
  const value = effectiveValue(correctionTips)
  const rows = await tx
    .select({ portalId: metricReadings.portalId, total: count(value) })
    .from(metricReadings)
    .leftJoin(correctionTips, eq(correctionTips.readingId, metricReadings.id))
    .where(
      and(
        governedPortalWhere(scope),
        eq(metricReadings.metricKey, PORTAL_DESTINATION_CLICK_KEY),
        isNull(metricReadings.portalDestinationKind),
      ),
    )
    .groupBy(metricReadings.portalId)
  return new Map(
    rows.flatMap((row) =>
      row.portalId === null ? [] : [[row.portalId, Number(row.total)]],
    ),
  )
}

/**
 * Every (Portal, group) pair any governed-family reading in the window sits
 * under, whatever its quality: a reading the counted sums leave out (an invalid
 * rating, a secondary-link click) still belongs to its group's evidence.
 */
async function readReadingGroups(
  tx: Tx,
  scope: SQL | undefined,
): Promise<readonly PortalResultsReadingGroup[]> {
  const rows = await tx
    .select({ portalId: metricReadings.portalId, groupId: metricReadings.groupId })
    .from(metricReadings)
    .where(
      and(
        scope,
        inArray(metricReadings.definitionVersionId, PORTAL_ANALYTICS_VERSION_IDS),
      ),
    )
    .groupBy(metricReadings.portalId, metricReadings.groupId)
  return rows.flatMap((row) =>
    row.portalId === null
      ? []
      : [
          {
            portalId: toPortalId(row.portalId),
            groupId: row.groupId === null ? null : portalGroupId(row.groupId),
          },
        ],
  )
}

export const createPortalResultsOverviewRepository = (
  db: Database,
  clock: () => Date,
): PortalResultsOverviewRepository => ({
  async readWindow({ organizationId, portals, window, withStarMix = false }) {
    return trace('metric.portalResultsOverview.readWindow', async () => {
      const computedAt = clock()
      if (portals.length === 0) {
        return { computedAt, cells: [], readingGroups: [], evidence: [] }
      }

      const roster: Roster = {
        portalIds: portals.map((portal) => toPortalId(portal.portalId.toLowerCase())),
        propertyIds: [
          ...new Set(portals.map((portal) => portal.propertyId.toLowerCase())),
        ] as PropertyId[],
      }
      const personal = await db
        .select({ id: portalRows.id })
        .from(portalRows)
        .where(
          and(
            eq(portalRows.organizationId, organizationId),
            inArray(portalRows.id, roster.portalIds),
            inArray(portalRows.propertyId, roster.propertyIds),
            eq(portalRows.kind, 'personal'),
          ),
        )
      const scope = windowedScope(organizationId, roster, window)
      const { cells, starCells, readingGroups, unattributed, evidenceRows, lastScans } =
        await withStatementTimeout(db, async (tx) => ({
          lastScans: await readPortalLastScans(
            db,
            tx,
            organizationId,
            portals,
            computedAt,
          ),
          cells: await readCells(db, tx, scope),
          starCells: withStarMix ? await readStarCells(db, tx, scope) : [],
          readingGroups: await readReadingGroups(tx, scope),
          unattributed: await readUnattributedClicks(db, tx, scope),
          evidenceRows: (
            await tx.execute(
              portalMetricEvidenceSql(portalEvidenceFamilies(), {
                organizationId,
                portalIds: roster.portalIds,
                propertyIds: roster.propertyIds,
                startDate: window.startAt,
                endDate: window.endAt,
              }),
            )
          ).rows as EvidenceRow[],
        }))

      const byPortal = foldEvidenceRows(
        evidenceRows,
        roster.portalIds,
        unattributed,
        computedAt,
      )
      const evidence: PortalResultsPortalEvidence[] = portals.map((portal, index) => {
        const found = byPortal.get(roster.portalIds[index] ?? '')
        if (!found) throw new Error('Portal metric evidence is incomplete')
        return { portalId: portal.portalId, evidence: found }
      })
      // The database prints ids lower-cased; hand back the caller's own spelling.
      const spelled = new Map(
        portals.map((portal) => [portal.portalId.toLowerCase(), portal.portalId]),
      )
      return {
        computedAt,
        lastScans: lastScans.flatMap((row) =>
          row.portalId
            ? [
                {
                  portalId: spelled.get(row.portalId) ?? toPortalId(row.portalId),
                  lastScanAt: new Date(row.lastScanAt),
                },
              ]
            : [],
        ),
        personalPortalIds: personal.map(
          (row) => spelled.get(row.id) ?? toPortalId(row.id),
        ),
        cells: cells.map((cell) => ({
          ...cell,
          portalId: spelled.get(cell.portalId) ?? cell.portalId,
        })),
        starCells: starCells.map((cell) => ({
          ...cell,
          portalId: spelled.get(cell.portalId) ?? cell.portalId,
        })),
        readingGroups: readingGroups.map((pair) => ({
          ...pair,
          portalId: spelled.get(pair.portalId) ?? pair.portalId,
        })),
        evidence,
      }
    })
  },
})
