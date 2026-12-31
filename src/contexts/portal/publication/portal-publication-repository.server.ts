import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  max,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { z } from 'zod/v4'
import type { Database } from '#/shared/db'
import { portals, portalTokens } from '#/shared/db/schema/portal.schema'
import { properties } from '#/shared/db/schema/property.schema'
import { verifiedPublicationDestination } from './portal-publication-readiness.server'
import { destinationMatchesSnapshot } from './portal-working-copy-match.server'
import {
  portalPublicationActivations,
  portalPublicationSnapshots,
  portalPendingContentChanges,
} from '#/shared/db/schema/portal-publication.schema'
import type {
  PortalPublicationActivationRecord,
  PortalPublicationCursor,
  PortalPublicationRepository,
  ResolvedPortalPublication,
} from './portal-publication-repository.port.server'
import type { PresentedAddressDigest } from '../addresses/portal-token-codec.port.server'
import { verifyPortalPublicationSnapshot } from './portal-publication-snapshot.server'
import type {
  PortalPublicationActivation,
  PortalPublicationConfiguration,
  PortalPublicationSnapshot,
} from '../domain/portal-publication-snapshot'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { type PortalId, portalId as toPortalId, unbrand } from '#/shared/domain/ids'
import { trace } from '#/shared/observability/trace'
import {
  isLocalizedConfiguration,
  PRESENTATION_SCHEMA_VERSION,
} from '../domain/portal-publication-snapshot'
import {
  immersiveConfigurationFields,
  portalPresentationSchema,
} from './portal-immersive-configuration-schema.server'
import { snapshotMirrorColumns } from './portal-publication-snapshot-mapper.server'
import {
  readPortalWorkingCopy,
  readPortalWorkingCopyWithLook,
} from './portal-working-copy-reader.server'

const jsonScalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])
const publicationConfigurationBaseSchema = z.object({
  portal: z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      slug: z.string().min(1),
      description: z.string().nullable(),
      heroImageUrl: z.string().nullable(),
      theme: z.record(z.string(), jsonScalarSchema).nullable(),
      organizationName: z.string().min(1),
    })
    .readonly(),
  categories: z
    .array(
      z
        .object({
          id: z.string().min(1),
          title: z.string(),
          sortKey: z.string(),
        })
        .readonly(),
    )
    .readonly(),
  links: z
    .array(
      z
        .object({
          id: z.string().min(1),
          label: z.string().min(1),
          url: z.url({ protocol: /^https$/u }),
          categoryId: z.string().nullable(),
          sortKey: z.string(),
        })
        .readonly(),
    )
    .readonly(),
  reviewGateway: z
    .object({
      privateFeedbackThreshold: z.number().int().min(1).max(5),
      googleReview: z
        .object({
          status: z.literal('available'),
          uri: z.url({ protocol: /^https$/u }),
        })
        .readonly(),
    })
    .readonly(),
  googleReviewBinding: z
    .object({
      retrievedAt: z.iso.datetime({ offset: true }),
      sourceEpoch: z.number().int().min(0),
      profileVersion: z.number().int().min(1),
    })
    .readonly(),
})

const localizedContentSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    shortDescription: z.string().trim().min(1).max(500),
    heroImageUrl: z.string().nullable(),
  })
  .readonly()

const immersiveSchema = publicationConfigurationBaseSchema
  .pick({ reviewGateway: true, googleReviewBinding: true })
  .extend(immersiveConfigurationFields)
  .extend({
    reviewGateway: publicationConfigurationBaseSchema.shape.reviewGateway
      .unwrap()
      .extend({ skipPrivateRating: z.boolean().optional() })
      .readonly(),
  })

const publicationConfigurationSchema = z.discriminatedUnion('schemaVersion', [
  publicationConfigurationBaseSchema
    .extend({
      schemaVersion: z.literal(1),
      guestLocale: z.literal('en'),
      languagePackVersion: z.literal('guest-ui-en-v1'),
    })
    .readonly(),
  publicationConfigurationBaseSchema
    .extend({
      schemaVersion: z.literal(2),
      guestLocale: z.enum(['en', 'bg']),
      languagePackVersion: z.enum(['guest-ui-en-v1', 'guest-ui-bg-v1']),
      localeSet: z
        .array(z.enum(['en', 'bg']))
        .min(1)
        .max(2)
        .readonly(),
      languagePackVersions: z
        .object({
          en: z.literal('guest-ui-en-v1').optional(),
          bg: z.literal('guest-ui-bg-v1').optional(),
        })
        .readonly(),
      localizedContent: z
        .object({
          en: localizedContentSchema.optional(),
          bg: localizedContentSchema.optional(),
        })
        .readonly(),
      brandProfile: z
        .object({
          displayName: z.string().trim().min(1).max(120),
          logoUrl: z.string().nullable(),
          defaultHeroImageUrl: z.string().nullable(),
          primaryColor: z.string().regex(/^#[0-9a-f]{6}$/iu),
          backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/iu),
          textColor: z.string().regex(/^#[0-9a-f]{6}$/iu),
          version: z.number().int().positive(),
        })
        .readonly(),
    })
    .readonly(),
  immersiveSchema.readonly(),
  immersiveSchema
    .extend({
      schemaVersion: z.literal(PRESENTATION_SCHEMA_VERSION),
      presentation: portalPresentationSchema,
    })
    .strict()
    .readonly(),
])

type SnapshotRow = typeof portalPublicationSnapshots.$inferSelect
type ActivationRow = typeof portalPublicationActivations.$inferSelect

function activationFromRow(row: ActivationRow): PortalPublicationActivation {
  return {
    id: row.id,
    organizationId: row.organizationId,
    propertyId: row.propertyId,
    portalId: row.portalId,
    snapshotId: row.snapshotId,
    activationSequence: row.activationSequence,
    kind: row.kind,
    activatedBy: row.activatedBy,
    activatedAt: row.activatedAt,
    deactivatedAt: row.deactivatedAt,
    deactivationReason: row.deactivationReason,
  }
}

/** Versions a chart marks inside one window; far more than anyone publishes in 180 days. */
const MAX_ACTIVATIONS_BETWEEN = 100

/** The closing reasons that end a live run; `replaced` hands it to the next activation. */
const RUN_BREAKS: readonly ('disabled' | 'archived')[] = ['disabled', 'archived']

/**
 * A localized row keeps its own copy of the configuration's locale and look
 * facts. A row that disagrees with its configuration is never served.
 */
function mirrorColumnsMatchRow(
  configuration: PortalPublicationConfiguration,
  row: SnapshotRow,
): boolean {
  if (!isLocalizedConfiguration(configuration)) return true
  const mirror = snapshotMirrorColumns(configuration)
  return (
    canonicalizeRfc8785(mirror.localeSet) === canonicalizeRfc8785(row.localeSet) &&
    canonicalizeRfc8785(mirror.languagePackVersions) ===
      canonicalizeRfc8785(row.languagePackVersions) &&
    canonicalizeRfc8785(mirror.localizedContent) ===
      canonicalizeRfc8785(row.localizedContent) &&
    mirror.brandProfileVersion === row.brandProfileVersion
  )
}

/** Exported for the golden-snapshot tests; production reads go through the repository. */
export function snapshotFromRow(row: SnapshotRow): PortalPublicationSnapshot | null {
  const parsed = publicationConfigurationSchema.safeParse(row.configuration)
  if (!parsed.success) return null
  const configuration: PortalPublicationConfiguration = parsed.data
  if (
    configuration.guestLocale !== row.guestLocale ||
    configuration.languagePackVersion !== row.languagePackVersion ||
    !mirrorColumnsMatchRow(configuration, row)
  ) {
    return null
  }
  const snapshot: PortalPublicationSnapshot = {
    id: row.id,
    organizationId: row.organizationId,
    propertyId: row.propertyId,
    portalId: row.portalId,
    version: row.version,
    configurationDigest: row.configurationDigest,
    configuration,
    destinationUri: row.destinationUri,
    destinationRetrievedAt: row.destinationRetrievedAt,
    destinationSourceEpoch: row.destinationSourceEpoch,
    destinationProfileVersion: row.destinationProfileVersion,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  }
  return verifyPortalPublicationSnapshot(snapshot) ? snapshot : null
}

function activationRecordFromRows(
  activationRow: ActivationRow,
  snapshotRow: SnapshotRow,
): PortalPublicationActivationRecord | null {
  const snapshot = snapshotFromRow(snapshotRow)
  return snapshot ? { activation: activationFromRow(activationRow), snapshot } : null
}

/** The newest activation (or newest open one) in `scope`, with its snapshot row. */
const selectNewestActivation = (
  db: Pick<Database, 'select'>,
  scope: ReadonlyArray<SQL | undefined>,
  openOnly: boolean,
) =>
  db
    .select({
      activation: portalPublicationActivations,
      snapshot: portalPublicationSnapshots,
    })
    .from(portalPublicationActivations)
    .innerJoin(
      portalPublicationSnapshots,
      and(
        eq(
          portalPublicationSnapshots.organizationId,
          portalPublicationActivations.organizationId,
        ),
        eq(
          portalPublicationSnapshots.propertyId,
          portalPublicationActivations.propertyId,
        ),
        eq(portalPublicationSnapshots.portalId, portalPublicationActivations.portalId),
        eq(portalPublicationSnapshots.id, portalPublicationActivations.snapshotId),
      ),
    )
    .where(
      and(
        ...scope,
        openOnly ? isNull(portalPublicationActivations.deactivatedAt) : undefined,
      ),
    )
    .orderBy(desc(portalPublicationActivations.activationSequence))
    .limit(1)

export const readLiveRecord = async (
  db: Pick<Database, 'select'>,
  organizationId: string,
  portalId: string,
): Promise<PortalPublicationActivationRecord | null> => {
  const [row] = await selectNewestActivation(
    db,
    [
      eq(portalPublicationActivations.organizationId, unbrand(organizationId)),
      eq(portalPublicationActivations.portalId, unbrand(portalId)),
    ],
    true,
  )
  return row ? activationRecordFromRows(row.activation, row.snapshot) : null
}

const resolvableTokenAsOf = (asOf: Date) =>
  or(
    eq(portalTokens.status, 'active'),
    and(eq(portalTokens.status, 'rotating'), gte(portalTokens.gracePeriodEnds, asOf)),
  )

/**
 * What ties a presented address to its code row. A long address is its three hash
 * columns, as it has always been. A print code (ADR 0069) is its keyed hash in
 * either channel's column: the page needs the row only, so the channel does not
 * matter here.
 */
const workingCopyScope = (organizationId: string, portalId: string) => ({
  organizationId: unbrand(organizationId),
  portalId: unbrand(portalId),
})

const addressMatch = (digest: PresentedAddressDigest) =>
  digest.kind === 'short'
    ? [
        or(
          eq(portalTokens.qrPrintCodeHash, digest.printCodeHash),
          eq(portalTokens.nfcPrintCodeHash, digest.printCodeHash),
        ),
      ]
    : [
        eq(portalTokens.tokenIdentifier, digest.tokenIdentifier),
        eq(portalTokens.tokenHash, digest.tokenHash),
        eq(portalTokens.tokenKeyVersion, digest.tokenKeyVersion),
      ]

export const createPortalPublicationRepository = (
  db: Database,
): PortalPublicationRepository => ({
  loadWorkingCopy: (organizationId, portalId) =>
    trace('portalPublication.loadWorkingCopy', () =>
      readPortalWorkingCopy(db, workingCopyScope(organizationId, portalId)),
    ),

  loadWorkingCopyWithLook: (organizationId, portalId) =>
    trace('portalPublication.loadWorkingCopyWithLook', () =>
      readPortalWorkingCopyWithLook(db, workingCopyScope(organizationId, portalId)),
    ),

  getCursor: async (organizationId, portalId) =>
    trace('portalPublication.getCursor', async () => {
      const [snapshotRows, activationRows] = await Promise.all([
        db
          .select({ value: max(portalPublicationSnapshots.version) })
          .from(portalPublicationSnapshots)
          .where(
            and(
              eq(portalPublicationSnapshots.organizationId, unbrand(organizationId)),
              eq(portalPublicationSnapshots.portalId, unbrand(portalId)),
            ),
          ),
        db
          .select({ value: max(portalPublicationActivations.activationSequence) })
          .from(portalPublicationActivations)
          .where(
            and(
              eq(portalPublicationActivations.organizationId, unbrand(organizationId)),
              eq(portalPublicationActivations.portalId, unbrand(portalId)),
            ),
          ),
      ])
      return {
        nextSnapshotVersion: (snapshotRows[0]?.value ?? 0) + 1,
        nextActivationSequence: (activationRows[0]?.value ?? 0) + 1,
      } satisfies PortalPublicationCursor
    }),

  findSnapshotByVersion: async (organizationId, portalId, version) =>
    trace('portalPublication.findSnapshotByVersion', async () => {
      const [row] = await db
        .select()
        .from(portalPublicationSnapshots)
        .where(
          and(
            eq(portalPublicationSnapshots.organizationId, unbrand(organizationId)),
            eq(portalPublicationSnapshots.portalId, unbrand(portalId)),
            eq(portalPublicationSnapshots.version, version),
          ),
        )
        .limit(1)
      return row ? snapshotFromRow(row) : null
    }),

  findLiveRecord: (organizationId, portalId) =>
    trace('portalPublication.findLiveRecord', () =>
      readLiveRecord(db, organizationId, portalId),
    ),

  findActiveForPortal: (organizationId, portalId) =>
    trace('portalPublication.findActiveForPortal', async () => {
      const record = await readLiveRecord(db, organizationId, portalId)
      return record?.snapshot ?? null
    }),

  findCurrentAndLatestActivation: async (organizationId, propertyId, portalId) =>
    trace('portalPublication.findCurrentAndLatestActivation', async () => {
      const scope = [
        eq(portalPublicationActivations.organizationId, unbrand(organizationId)),
        eq(portalPublicationActivations.propertyId, unbrand(propertyId)),
        eq(portalPublicationActivations.portalId, unbrand(portalId)),
      ]
      const [latestRows, currentRows] = await Promise.all([
        selectNewestActivation(db, scope, false),
        selectNewestActivation(db, scope, true),
      ])
      const toRecord = (
        row: (typeof latestRows)[number] | undefined,
      ): PortalPublicationActivationRecord | null =>
        row ? activationRecordFromRows(row.activation, row.snapshot) : null
      return {
        latest: toRecord(latestRows[0]),
        current: toRecord(currentRows[0]),
      }
    }),

  listActivationsBetween: (organizationId, propertyId, portalId, window) =>
    trace('portalPublication.listActivationsBetween', async () => {
      const rows = await db
        .select({
          version: portalPublicationSnapshots.version,
          kind: portalPublicationActivations.kind,
          activatedAt: portalPublicationActivations.activatedAt,
        })
        .from(portalPublicationActivations)
        .innerJoin(
          portalPublicationSnapshots,
          and(
            eq(
              portalPublicationSnapshots.organizationId,
              portalPublicationActivations.organizationId,
            ),
            eq(
              portalPublicationSnapshots.propertyId,
              portalPublicationActivations.propertyId,
            ),
            eq(
              portalPublicationSnapshots.portalId,
              portalPublicationActivations.portalId,
            ),
            eq(portalPublicationSnapshots.id, portalPublicationActivations.snapshotId),
          ),
        )
        .where(
          and(
            eq(portalPublicationActivations.organizationId, unbrand(organizationId)),
            eq(portalPublicationActivations.propertyId, unbrand(propertyId)),
            eq(portalPublicationActivations.portalId, unbrand(portalId)),
            gte(portalPublicationActivations.activatedAt, window.startAt),
            lt(portalPublicationActivations.activatedAt, window.endAt),
          ),
        )
        .orderBy(asc(portalPublicationActivations.activationSequence))
        .limit(MAX_ACTIVATIONS_BETWEEN)
      return rows.flatMap((row) =>
        row.kind === 'publish' || row.kind === 'rollback'
          ? [{ version: row.version, kind: row.kind, activatedAt: row.activatedAt }]
          : [],
      )
    }),

  listActivationsForPortals: (organizationId, portalIds) =>
    trace('portalPublication.listActivationsForPortals', async () => {
      if (portalIds.length === 0) return []
      const activation = portalPublicationActivations
      const previous = alias(portalPublicationActivations, 'previous_activation')
      // One range per Portal on portal_sequence_unique. A row is kept when it is
      // open, ends a run, or starts one (no activation before it handed the run
      // over). Republishes inside a run are left out: they change no run.
      const rows = await db
        .select()
        .from(activation)
        .where(
          and(
            eq(activation.organizationId, unbrand(organizationId)),
            inArray(
              activation.portalId,
              portalIds.map((id) => unbrand(id)),
            ),
            or(
              isNull(activation.deactivatedAt),
              inArray(activation.deactivationReason, RUN_BREAKS),
              notExists(
                db
                  .select({ found: sql`1` })
                  .from(previous)
                  .where(
                    and(
                      eq(previous.organizationId, activation.organizationId),
                      eq(previous.portalId, activation.portalId),
                      eq(
                        previous.activationSequence,
                        sql`${activation.activationSequence} - 1`,
                      ),
                      eq(previous.deactivationReason, 'replaced'),
                    ),
                  ),
              ),
            ),
          ),
        )
        .orderBy(asc(activation.portalId), asc(activation.activationSequence))
      return rows.map(activationFromRow)
    }),

  listOpenPendingContentChanges: (organizationId, propertyId, portalId) =>
    trace('portalPublication.listOpenPendingContentChanges', async () => {
      const rows = await db
        .select({
          kind: portalPendingContentChanges.changeKind,
          key: portalPendingContentChanges.changeKey,
          sourceVersion: portalPendingContentChanges.sourceVersion,
          changedAt: portalPendingContentChanges.changedAt,
          changedBy: portalPendingContentChanges.changedBy,
        })
        .from(portalPendingContentChanges)
        .where(
          and(
            eq(portalPendingContentChanges.organizationId, unbrand(organizationId)),
            eq(portalPendingContentChanges.propertyId, unbrand(propertyId)),
            eq(portalPendingContentChanges.portalId, unbrand(portalId)),
            isNull(portalPendingContentChanges.resolvedAt),
          ),
        )
        .orderBy(
          asc(portalPendingContentChanges.changedAt),
          asc(portalPendingContentChanges.id),
        )
      return rows
    }),

  countOpenPendingContentChanges: (organizationId, portalIds) =>
    trace('portalPublication.countOpenPendingContentChanges', async () => {
      if (portalIds.length === 0) return []
      const rows = await db
        .select({
          portalId: portalPendingContentChanges.portalId,
          count: count(),
        })
        .from(portalPendingContentChanges)
        .where(
          and(
            eq(portalPendingContentChanges.organizationId, unbrand(organizationId)),
            inArray(
              portalPendingContentChanges.portalId,
              portalIds.map((id) => unbrand(id)),
            ),
            isNull(portalPendingContentChanges.resolvedAt),
          ),
        )
        .groupBy(portalPendingContentChanges.portalId)
        .orderBy(asc(portalPendingContentChanges.portalId))
      return rows.map((row) => ({
        portalId: toPortalId(row.portalId),
        count: row.count,
      }))
    }),

  listPortalsWithChangedDestination: (organizationId, portalIds) =>
    trace('portalPublication.listPortalsWithChangedDestination', async () => {
      const changed = new Set<PortalId>()
      if (portalIds.length === 0) return changed
      // Only the two bindings are needed. Never load a working copy or
      // an entire guest page per row of the overview.
      const live = portalPublicationActivations
      const snapshot = portalPublicationSnapshots
      const rows = await db
        .select({
          portalId: live.portalId,
          destinationUri: snapshot.destinationUri,
          destinationRetrievedAt: snapshot.destinationRetrievedAt,
          destinationSourceEpoch: snapshot.destinationSourceEpoch,
          destinationProfileVersion: snapshot.destinationProfileVersion,
          destination: {
            uri: properties.googleReviewUri,
            retrievedAt: properties.googleReviewDestinationRetrievedAt,
            sourceEpoch: properties.googleReviewDestinationSourceEpoch,
            profileVersion: properties.googleReviewDestinationProfileVersion,
          },
        })
        .from(live)
        .innerJoin(
          snapshot,
          and(
            eq(snapshot.organizationId, live.organizationId),
            eq(snapshot.propertyId, live.propertyId),
            eq(snapshot.portalId, live.portalId),
            eq(snapshot.id, live.snapshotId),
          ),
        )
        .innerJoin(
          properties,
          and(
            eq(properties.organizationId, live.organizationId),
            eq(properties.id, live.propertyId),
          ),
        )
        .where(
          and(
            eq(live.organizationId, unbrand(organizationId)),
            inArray(
              live.portalId,
              portalIds.map((id) => unbrand(id)),
            ),
            isNull(live.deactivatedAt),
            isNull(properties.deletedAt),
            eq(properties.googleReviewDestinationState, 'verified'),
          ),
        )
      for (const row of rows) {
        const destination = verifiedPublicationDestination({
          state: 'verified',
          ...row.destination,
        })
        if (destination && !destinationMatchesSnapshot(destination, row)) {
          changed.add(toPortalId(row.portalId))
        }
      }
      return changed
    }),

  resolveActiveByTokenDigest: async (digest, asOf) =>
    trace('portalPublication.resolveActiveByTokenDigest', async () => {
      const [row] = await db
        .select({
          tokenOrganizationId: portalTokens.organizationId,
          tokenPropertyId: portalTokens.propertyId,
          tokenPortalId: portalTokens.portalId,
          tokenVersion: portalTokens.version,
          snapshot: portalPublicationSnapshots,
        })
        .from(portalTokens)
        .innerJoin(
          portals,
          and(
            eq(portals.organizationId, portalTokens.organizationId),
            eq(portals.propertyId, portalTokens.propertyId),
            eq(portals.id, portalTokens.portalId),
          ),
        )
        .innerJoin(
          portalPublicationActivations,
          and(
            eq(portalPublicationActivations.organizationId, portalTokens.organizationId),
            eq(portalPublicationActivations.propertyId, portalTokens.propertyId),
            eq(portalPublicationActivations.portalId, portalTokens.portalId),
            isNull(portalPublicationActivations.deactivatedAt),
          ),
        )
        .innerJoin(
          portalPublicationSnapshots,
          and(
            eq(
              portalPublicationSnapshots.organizationId,
              portalPublicationActivations.organizationId,
            ),
            eq(
              portalPublicationSnapshots.propertyId,
              portalPublicationActivations.propertyId,
            ),
            eq(
              portalPublicationSnapshots.portalId,
              portalPublicationActivations.portalId,
            ),
            eq(portalPublicationSnapshots.id, portalPublicationActivations.snapshotId),
          ),
        )
        .where(
          and(
            ...addressMatch(digest),
            resolvableTokenAsOf(asOf),
            lte(portalPublicationActivations.activatedAt, asOf),
            eq(portals.publicationState, 'published'),
            isNull(portals.deletedAt),
          ),
        )
        .orderBy(desc(portalPublicationActivations.activationSequence))
        .limit(1)
      if (!row) return null
      const snapshot = snapshotFromRow(row.snapshot)
      if (!snapshot) return null
      return {
        token: {
          organizationId: row.tokenOrganizationId,
          propertyId: row.tokenPropertyId,
          portalId: row.tokenPortalId,
          version: row.tokenVersion,
        },
        snapshot,
      } satisfies ResolvedPortalPublication
    }),
})
