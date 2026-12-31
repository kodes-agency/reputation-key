import { createPortalRatingGoalGuard } from '#/contexts/reporting/monthly-goals/portal-rating-goal-guard.server'
// Review & publish (round 4, slice 31) against real PostgreSQL: the change list
// comes from the page-edit ledger and the pending-change fence a real write
// leaves behind, read from the instant the newest version was published, and a
// republish takes every one of them.

import { beforeEach, describe, expect, it } from 'vitest'
import { getDb } from '#/shared/db'
import { setupIntegrationDb } from '#/shared/testing/integration-helpers'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import { userId } from '#/shared/domain/ids'
import { approvePortalApprovedDestination } from '../destinations/manage-portal-approved-destinations.server'
import { createPortalApprovedDestinationRepository } from '../destinations/portal-approved-destination-repository.server'
import { portalPublicationPublished, portalUpdated } from '../domain/events'
import { buildPortalPublicationSnapshot } from './portal-publication-snapshot.server'
import { getPortalReview } from './get-portal-review.server'
import { publishPortalChanges } from './publish-portal-changes.server'
import { createAtomicPortalCommandStore } from './portal-command-store.server'
import { publishPortal } from './portal-intents.server'
import { recordPortalContentChange } from './portal-page-edits.server'
import { createPortalRepository } from './portal-repository.server'
import { createPortalHistoryRepository } from '../workspace/portal-history-repository.server'
import { createPortalPublicationRepository } from './portal-publication-repository.server'
import {
  WORKING_COPY_DESTINATION as DESTINATION,
  seedPortalLookOverride,
  seedPortalWorkingCopy,
} from './portal-working-copy-seed.test-fixtures'
import {
  COMPLETE_SCENARIO,
  WORKING_COPY_ORG,
  WORKING_COPY_OTHER_ORG,
} from './portal-working-copy-scenarios.test-fixtures'

const SCENARIO = COMPLETE_SCENARIO
const MANAGER = userId('manager-review-0000000000000001')
const EDITOR = 'editor-review-00000000000000001'
const SEEDED_AT = new Date('2026-08-26T10:00:00.000Z')
const PUBLISHED_AT = new Date('2026-08-26T11:00:00.000Z')
const EDITED_AT = new Date('2026-08-26T12:00:00.000Z')
const REPUBLISH_AT = new Date('2026-08-26T13:00:00.000Z')
const NOW = new Date('2026-08-26T14:00:00.000Z')

const { getPool } = setupIntegrationDb({
  orgA: WORKING_COPY_ORG,
  orgB: WORKING_COPY_OTHER_ORG,
  tables: [
    'portal_health_intervals',
    'portal_pending_content_changes',
    'portal_page_edits',
    'portal_publication_activations',
    'portal_publication_snapshots',
    'portal_localized_overrides',
    'portal_look_overrides',
    'property_portal_brand_contents',
    'property_portal_brand_profiles',
    'portal_link_texts',
    'portal_links',
    'portal_media_assets',
    'portal_approved_destinations',
    'portal_link_categories',
    'outbox_events',
    'portals',
    'properties',
  ],
})

const store = () => createAtomicPortalCommandStore(getDb(), createPortalRatingGoalGuard())
const publicationRepo = () => createPortalPublicationRepository(getDb())

async function snapshotOfDraft(id: string, version: number, at: Date) {
  const source = await publicationRepo().loadWorkingCopy(
    SCENARIO.organizationId,
    SCENARIO.portalId,
  )
  if (!source) throw new Error('the scenario has no working copy')
  return buildPortalPublicationSnapshot({
    id,
    portalId: SCENARIO.portalId,
    organizationId: SCENARIO.organizationId,
    propertyId: SCENARIO.propertyId,
    version,
    source,
    destination: DESTINATION,
    createdBy: MANAGER,
    createdAt: at,
  })
}

const scope = {
  organizationId: SCENARIO.organizationId,
  propertyId: SCENARIO.propertyId,
  portalId: SCENARIO.portalId,
}

const facts = (
  snapshot: { id: string; version: number; configurationDigest: string },
  at: Date,
) => ({
  lifecycleEvent: portalPublicationPublished({
    ...scope,
    publicationSnapshotId: snapshot.id,
    publicationVersion: snapshot.version,
    publicationDigest: snapshot.configurationDigest,
    userId: MANAGER,
    sourceAggregateVersion: at.toISOString(),
    occurredAt: at,
  }),
})

async function publishFirstVersion(): Promise<void> {
  const snapshot = await snapshotOfDraft(
    '6d100000-0000-4000-8000-000000000001',
    1,
    PUBLISHED_AT,
  )
  await store().updatePortal({
    ...scope,
    actorUserId: MANAGER,
    expectedUpdatedAt: SEEDED_AT,
    revision: PUBLISHED_AT,
    occurredAt: PUBLISHED_AT,
    patch: { publicationState: 'published' },
    publication: {
      kind: 'publish',
      snapshot,
      activation: {
        id: '6e100000-0000-4000-8000-000000000001',
        organizationId: SCENARIO.organizationId,
        propertyId: SCENARIO.propertyId,
        portalId: SCENARIO.portalId,
        snapshotId: snapshot.id,
        activationSequence: 1,
        kind: 'publish',
        activatedBy: MANAGER,
        activatedAt: PUBLISHED_AT,
        deactivatedAt: null,
        deactivationReason: null,
      },
    },
    ...facts(snapshot, PUBLISHED_AT),
    event: portalUpdated({
      portalId: SCENARIO.portalId,
      organizationId: SCENARIO.organizationId,
      propertyId: SCENARIO.propertyId,
      previousPublicationState: 'draft',
      publicationState: 'published',
      sourceAggregateVersion: PUBLISHED_AT.toISOString(),
      occurredAt: PUBLISHED_AT,
    }),
  })
}

/** The Property rewords its Bulgarian welcome title, the way a real save records it. */
async function rewordWelcome(title: string, at: Date): Promise<void> {
  await getPool().query(
    `UPDATE property_portal_brand_contents SET title = $2
      WHERE property_id = $1 AND locale = 'bg'`,
    [SCENARIO.propertyId, title],
  )
  await getDb().transaction((tx) =>
    recordPortalContentChange(tx, {
      organizationId: SCENARIO.organizationId,
      propertyId: SCENARIO.propertyId,
      portalIds: [SCENARIO.portalId],
      kind: 'property_brand_content',
      key: 'bg',
      ledger: [{ key: 'bg', previousText: 'Хотел Рила', newText: title }],
      sourceVersion: `welcome-${at.toISOString()}`,
      changedAt: at,
      actorUserId: EDITOR,
    }),
  )
}

/**
 * The Property moves its accent the way a real save records it: the look version
 * moves, a Property-wide ledger row is written, and the fence opens on the
 * Portals the change `reaches` (all of them before Portals could own a group).
 */
async function moveAccent(
  to: string,
  at: Date,
  reaches: readonly string[],
): Promise<void> {
  await getPool().query(
    `UPDATE property_portal_brand_profiles
        SET primary_color = $2, look_version = look_version + 1
      WHERE property_id = $1`,
    [SCENARIO.propertyId, to],
  )
  await getDb().transaction((tx) =>
    recordPortalContentChange(tx, {
      organizationId: SCENARIO.organizationId,
      propertyId: SCENARIO.propertyId,
      portalIds: reaches,
      kind: 'property_brand_profile',
      key: 'look:accent',
      ledger: [{ key: 'look:accent' }],
      sourceVersion: `look-${at.toISOString()}`,
      changedAt: at,
      actorUserId: EDITOR,
    }),
  )
}

/** The Portal takes its own colours, set to what the Property's are at this moment. */
const takeColours = (accent: string, lookVersion: number) =>
  seedPortalLookOverride(getPool(), scope, {
    colours: { accent, backgroundMode: 'manual', backgroundColour: '#101820' },
    lookVersion,
  })

const MANAGER_CONTEXT = buildTestAuthContext({
  organizationId: SCENARIO.organizationId,
  userId: MANAGER,
  role: 'AccountAdmin',
})

let publishedIds = 0
const publicationDeps = () => ({
  portalRepo: createPortalRepository(getDb()),
  commandStore: store(),
  publicationRepo: publicationRepo(),
  portalTokenRepo: {
    findResolvableSummaryForPortal: async () => ({
      version: 1,
      issuedAt: SEEDED_AT,
      gracePeriodEnds: null,
      hasPublishedAccessArtifact: true,
      addressKeyVersion: null,
      issuedBy: null,
    }),
  },
  propertyGoogleReviewDestinationApi: {
    getGoogleReviewDestination: async () => DESTINATION,
  },
  propertyLifecycleApi: { isPropertyActive: async () => true },
  staffPublicApi: {
    getAccessiblePropertyIds: async () => null,
    getAssignedPortals: async () => [],
  },
  idGen: () => `6f100000-0000-4000-8000-${String(++publishedIds).padStart(12, '0')}`,
  clock: () => NOW,
})

const publishChanges = (reviewedDigest?: string) =>
  publishPortalChanges(publicationDeps())(
    { portalId: SCENARIO.portalId, reviewedDigest },
    MANAGER_CONTEXT,
  )

const goLive = (reviewedDigest: string) =>
  publishPortal({
    ...publicationDeps(),
    ratingGoalGuard: { findRunningRatingGoalBlock: async () => null },
  })({ portalId: SCENARIO.portalId, reviewedDigest }, MANAGER_CONTEXT)

const review = (includePreview = false) =>
  getPortalReview({
    portalRepo: createPortalRepository(getDb()),
    publicationRepo: publicationRepo(),
    historyRepo: createPortalHistoryRepository(getDb()),
    actorDirectory: {
      resolveDisplayNames: async () => new Map([[userId(EDITOR), 'Elena Petrova']]),
    },
    portalTokenRepo: {
      findResolvableSummaryForPortal: async () => ({
        version: 1,
        issuedAt: SEEDED_AT,
        gracePeriodEnds: null,
        hasPublishedAccessArtifact: true,
        addressKeyVersion: null,
        issuedBy: null,
      }),
    },
    propertyGoogleReviewDestinationApi: {
      getGoogleReviewDestination: async () => DESTINATION,
    },
    propertyLifecycleApi: { isPropertyActive: async () => true },
    staffPublicApi: {
      getAccessiblePropertyIds: async () => null,
      getAssignedPortals: async () => [],
    },
    clock: () => NOW,
  })(
    { portalId: SCENARIO.portalId, includePreview },
    buildTestAuthContext({
      organizationId: SCENARIO.organizationId,
      role: 'AccountAdmin',
    }),
  )

describe.sequential('Review and publication use the same guest wording', () => {
  const spaId = 'c4000000-0000-4000-8000-000000000002'
  beforeEach(async () => {
    await seedPortalWorkingCopy(getPool(), {
      ...SCENARIO,
      links: SCENARIO.links.slice(0, 2),
    })
  })

  async function disableSpa() {
    const { rows } = await getPool().query<{ id: string }>(
      `UPDATE portal_approved_destinations SET approval_state = 'disabled', disabled_at = $2
       WHERE id = (SELECT destination_id FROM portal_links WHERE id = $1) RETURNING id`,
      [spaId, EDITED_AT],
    )
    return rows[0]!.id
  }

  it('cannot reapprove a disabled site and skips the warning when guest links are off', async () => {
    const destinationId = await disableSpa()
    const approve = approvePortalApprovedDestination({
      ...publicationDeps(),
      destinationRepo: createPortalApprovedDestinationRepository(getDb()),
      destinationNetworkValidator: {
        validate: async () => {
          throw new Error('A disabled site cannot be rechecked for approval')
        },
      },
    })
    await expect(
      approve({ portalId: SCENARIO.portalId, destinationId }, MANAGER_CONTEXT),
    ).rejects.toMatchObject({ code: 'destination_not_approved' })
    await getPool().query('UPDATE portals SET linktree_enabled = false WHERE id = $1', [
      SCENARIO.portalId,
    ])
    const result = await review(true)
    expect(result.checks.some((check) => check.code === 'omitted_links')).toBe(false)
    expect(result.draftPreview).toMatchObject({
      status: 'ready',
      preview: { experiences: { en: { links: [] } } },
    })
  })

  it.each(['draft', 'published'])(
    'names a disabled link outside the %s preview and digest',
    async (state) => {
      if (state === 'published') {
        await publishFirstVersion()
        const key = `link:${spaId}:updated`
        await getDb().transaction((tx) =>
          recordPortalContentChange(tx, {
            ...scope,
            kind: 'portal_links',
            key,
            ledger: [{ key }],
            sourceVersion: 'spa-edited',
            changedAt: EDITED_AT,
            actorUserId: EDITOR,
          }),
        )
      }
      await disableSpa()
      const result = await review(true)
      expect(result.canPublish).toBe(true)
      if (state === 'published') {
        expect(result.changes).toContainEqual(
          expect.objectContaining({ type: 'edit', omitted: true }),
        )
      }
      expect(result.checks).toContainEqual(
        expect.objectContaining({
          code: 'omitted_links',
          status: 'warning',
          omittedLabels: ['Spa'],
        }),
      )
      expect(result.draftPreview).toMatchObject({
        status: 'ready',
        preview: { experiences: { en: { links: [{ label: 'Menu' }] } } },
      })
      expect(result.languages.find((row) => row.locale === 'en')).toMatchObject({
        total: 3,
        present: 3,
        missing: [],
      })
      expect(JSON.stringify(result)).not.toContain('https://example.com/')
      expect(result.reviewDigest).not.toBeNull()
      await getPool().query('DELETE FROM portal_links WHERE id = $1', [spaId])
      const without = await review()
      expect(without.reviewDigest).toBe(result.reviewDigest)
      expect(without.languages).toEqual(result.languages)
      expect(without.checks.some((check) => check.code === 'omitted_links')).toBe(false)
    },
  )

  it.each(['draft', 'published'])(
    'blocks private link wording before publishing a %s portal',
    async (state) => {
      await getPool().query(
        `UPDATE portals SET kind = 'personal', name = 'Staffmatch', public_name = 'Guest page' WHERE id = $1`,
        [SCENARIO.portalId],
      )
      if (state === 'published') await publishFirstVersion()
      await getPool().query(
        `UPDATE portal_link_texts SET label = 'Ask Staffmatch' WHERE link_id = $1`,
        [spaId],
      )
      const key = `link:${spaId}:text:bg`
      await getDb().transaction((tx) =>
        recordPortalContentChange(tx, {
          ...scope,
          kind: 'portal_links',
          key,
          ledger: [{ key, previousText: 'Spa', newText: 'Ask Staffmatch' }],
          sourceVersion: 'label-edited',
          changedAt: EDITED_AT,
          actorUserId: EDITOR,
        }),
      )
      const result = await review(true)
      expect(result.canPublish).toBe(false)
      expect(result.checks).toContainEqual(
        expect.objectContaining({
          code: 'personal_portal_name_private',
          status: 'blocked',
          privateField: 'label',
        }),
      )
      expect(result.draftPreview).toMatchObject({
        status: 'unavailable',
        reason: 'private_wording',
      })
      expect(JSON.stringify(result)).not.toContain('Staffmatch')
      const digest = result.reviewDigest
      if (!digest) throw new Error('Expected the saved draft digest')
      await expect(
        state === 'published' ? publishChanges(digest) : goLive(digest),
      ).rejects.toMatchObject({ code: 'personal_portal_name_private' })
    },
  )

  it('allows the inherited Property wordmark and hides private labels on omitted tiles', async () => {
    await getPool().query(
      `UPDATE portals SET kind = 'personal', name = 'Staffmatch', public_name = 'Guest page' WHERE id = $1`,
      [SCENARIO.portalId],
    )
    await getPool().query(
      `UPDATE property_portal_brand_profiles SET wordmark = 'Staffmatch' WHERE property_id = $1`,
      [SCENARIO.propertyId],
    )
    await getPool().query(
      `UPDATE portal_link_texts SET label = 'Ask Staffmatch' WHERE link_id = $1`,
      [spaId],
    )
    await getPool().query(
      `UPDATE portal_approved_destinations SET approval_state = 'quarantined'
        WHERE id = (SELECT destination_id FROM portal_links WHERE id = $1)`,
      [spaId],
    )
    const result = await review(true)
    expect(result.canPublish).toBe(true)
    expect(result.checks).toContainEqual(
      expect.objectContaining({
        code: 'omitted_links',
        omittedLabels: [null],
      }),
    )
    expect(JSON.stringify(result)).not.toContain('Ask Staffmatch')
    await expect(goLive(result.reviewDigest ?? '')).resolves.toMatchObject({
      publicationState: 'published',
    })
  })
})

describe.sequential('first go-live after review (real PostgreSQL)', () => {
  beforeEach(async () => {
    await seedPortalWorkingCopy(getPool(), SCENARIO)
  })

  it('publishes exactly the draft the manager reviewed', async () => {
    const { reviewDigest } = await review()
    expect(reviewDigest).not.toBeNull()

    await expect(goLive(reviewDigest ?? '')).resolves.toMatchObject({
      publicationState: 'published',
    })

    await expect(
      publicationRepo().findActiveForPortal(SCENARIO.organizationId, SCENARIO.portalId),
    ).resolves.toMatchObject({ version: 1, configurationDigest: reviewDigest })
  })

  it('refuses a saved edit after review with the same refusal as publish changes', async () => {
    const { reviewDigest } = await review()
    expect(reviewDigest).not.toBeNull()
    await rewordWelcome('Хотел Рила, обновен', EDITED_AT)

    await expect(goLive(reviewDigest ?? '')).rejects.toMatchObject({
      code: 'revision_conflict',
      message:
        'The Portal changed after you reviewed it. Review the changes again before publishing',
    })

    const after = await review()
    expect(after.publicationState).toBe('draft')
    expect(after.live).toBeNull()
    expect(after.publishesAsVersion).toBe(1)
    expect(after.reviewDigest).not.toBe(reviewDigest)
    await expect(
      publicationRepo().getCursor(SCENARIO.organizationId, SCENARIO.portalId),
    ).resolves.toEqual({ nextSnapshotVersion: 1, nextActivationSequence: 1 })
    const savedContent = await getPool().query(
      `SELECT title FROM property_portal_brand_contents
        WHERE property_id = $1 AND locale = 'bg'`,
      [SCENARIO.propertyId],
    )
    expect(savedContent.rows[0].title).toBe('Хотел Рила, обновен')
    const { rows } = await getPool().query(
      'SELECT count(*)::int AS count FROM outbox_events WHERE organization_id = $1',
      [SCENARIO.organizationId],
    )
    expect(rows[0].count).toBe(0)
  })

  it('publishes a saved edit after the manager reviews it again', async () => {
    await review()
    await rewordWelcome('Хотел Рила, обновен', EDITED_AT)
    const { reviewDigest } = await review()
    expect(reviewDigest).not.toBeNull()

    await expect(goLive(reviewDigest ?? '')).resolves.toMatchObject({
      publicationState: 'published',
    })
    await expect(
      publicationRepo().findActiveForPortal(SCENARIO.organizationId, SCENARIO.portalId),
    ).resolves.toMatchObject({ version: 1, configurationDigest: reviewDigest })
  })
})

describe.sequential('getPortalReview (real PostgreSQL)', () => {
  beforeEach(async () => {
    await seedPortalWorkingCopy(getPool(), SCENARIO)
    await publishFirstVersion()
  })

  it('has nothing to publish straight after a publication', async () => {
    const result = await review()

    expect(result).toMatchObject({
      action: 'publish_changes',
      live: { version: 1, activatedBy: { userId: MANAGER } },
      publishesAsVersion: 2,
      nothingToPublish: true,
      canPublish: false,
      changes: [],
    })
  })

  it('lists a real edit with its person, wording and time, and offers to publish it', async () => {
    await rewordWelcome('Хотел Рила, обновен', EDITED_AT)

    const result = await review()

    expect(result.nothingToPublish).toBe(false)
    expect(result.canPublish).toBe(true)
    expect(result.checkCounts.blocked).toBe(0)
    expect(result.changes).toEqual([
      {
        type: 'edit',
        kind: 'property_brand_content',
        subject: { area: 'welcome_text', locale: 'bg' },
        propertyWide: true,
        actor: { userId: EDITOR, displayName: 'Elena Petrova' },
        occurredAt: EDITED_AT.toISOString(),
        previousText: 'Хотел Рила',
        newText: 'Хотел Рила, обновен',
        editCount: 1,
      },
    ])
  })

  it('does not list a wording that was changed and put back', async () => {
    await rewordWelcome('Хотел Рила, обновен', EDITED_AT)
    await rewordWelcome('Хотел Рила', new Date(EDITED_AT.getTime() + 60 * 60_000))

    const result = await review()

    // The fence is still open and the ledger kept both saves: they cancel out
    // and the draft says what is live, so the page says publishing changes
    // nothing guests see (not that unnamed changes exist).
    expect(result.changes).toEqual([{ type: 'no_visible_change' }])
    expect(result.nothingToPublish).toBe(false)
  })

  it('has nothing to list again once the changes are published', async () => {
    await rewordWelcome('Хотел Рила, обновен', EDITED_AT)
    const snapshot = await snapshotOfDraft(
      '6d100000-0000-4000-8000-000000000002',
      2,
      REPUBLISH_AT,
    )
    await store().republishPortal({
      ...scope,
      actorUserId: MANAGER,
      expectedUpdatedAt: PUBLISHED_AT,
      revision: REPUBLISH_AT,
      occurredAt: REPUBLISH_AT,
      snapshot,
      activation: {
        id: '6e100000-0000-4000-8000-000000000002',
        organizationId: SCENARIO.organizationId,
        propertyId: SCENARIO.propertyId,
        portalId: SCENARIO.portalId,
        snapshotId: snapshot.id,
        activationSequence: 2,
        kind: 'publish',
        activatedBy: MANAGER,
        activatedAt: REPUBLISH_AT,
        deactivatedAt: null,
        deactivationReason: null,
      },
      ...facts(snapshot, REPUBLISH_AT),
      event: portalUpdated({
        portalId: SCENARIO.portalId,
        organizationId: SCENARIO.organizationId,
        propertyId: SCENARIO.propertyId,
        previousPublicationState: 'published',
        publicationState: 'published',
        sourceAggregateVersion: REPUBLISH_AT.toISOString(),
        occurredAt: REPUBLISH_AT,
      }),
    })

    const result = await review()

    expect(result).toMatchObject({
      live: { version: 2 },
      publishesAsVersion: 3,
      nothingToPublish: true,
      changes: [],
    })
  })
  describe('the digest the review hands out', () => {
    it('is the digest publishing the same draft computes', async () => {
      await rewordWelcome('Хотел Рила, обновен', EDITED_AT)
      const { reviewDigest } = await review()

      const result = await publishChanges(reviewDigest ?? undefined)

      expect(reviewDigest).not.toBeNull()
      expect(result).toMatchObject({
        outcome: 'published',
        version: 2,
        configurationDigest: reviewDigest,
      })
    })

    it('is still the digest publishing computes when the Portal owns its look', async () => {
      await takeColours('#1D4ED8', 4)
      await moveAccent('#0F766E', EDITED_AT, [SCENARIO.portalId])
      const { reviewDigest } = await review()

      const result = await publishChanges(reviewDigest ?? undefined)

      expect(result).toMatchObject({
        outcome: 'published',
        configurationDigest: reviewDigest,
      })
    })

    it('refuses an edit that landed after the review and leaves the live version alone', async () => {
      await rewordWelcome('Хотел Рила, обновен', EDITED_AT)
      const { reviewDigest } = await review()
      await rewordWelcome(
        'Хотел Рила, пак обновен',
        new Date(EDITED_AT.getTime() + 60_000),
      )

      await expect(publishChanges(reviewDigest ?? undefined)).rejects.toMatchObject({
        code: 'revision_conflict',
      })

      const after = await review()
      expect(after.live?.version).toBe(1)
      expect(after.publishesAsVersion).toBe(2)
      expect(after.reviewDigest).not.toBe(reviewDigest)
    })

    it('publishes the new draft once it is reviewed again', async () => {
      await rewordWelcome('Хотел Рила, обновен', EDITED_AT)
      await rewordWelcome(
        'Хотел Рила, пак обновен',
        new Date(EDITED_AT.getTime() + 60_000),
      )
      const { reviewDigest } = await review()

      await expect(publishChanges(reviewDigest ?? undefined)).resolves.toMatchObject({
        outcome: 'published',
        version: 2,
      })
    })
  })

  describe("the Property's look and a Portal's own look (ADR 0070)", () => {
    it('lists a Property colour edit for a Portal that follows the Property’s colours', async () => {
      await moveAccent('#0F766E', EDITED_AT, [SCENARIO.portalId])

      const result = await review()

      expect(result.nothingToPublish).toBe(false)
      expect(result.changes).toMatchObject([
        {
          type: 'edit',
          kind: 'property_brand_profile',
          subject: { area: 'look', facet: 'accent' },
          propertyWide: true,
          actor: { userId: EDITOR },
        },
      ])
    })

    it('shows a Portal that owns its colours nothing of a Property colour edit', async () => {
      // The Portal took the colours as they were: nothing a guest sees moved.
      await takeColours('#1D4ED8', 4)
      await expect(review()).resolves.toMatchObject({ nothingToPublish: true })

      // The Property edits its accent; the change does not reach this Portal,
      // so the fence stays closed for it and the ledger row is not its change.
      await moveAccent('#0F766E', EDITED_AT, [])
      const result = await review()

      expect(result).toMatchObject({ nothingToPublish: true, changes: [] })
    })

    it('still offers to publish, and names the change, when the fence opened before the Portal took the colours', async () => {
      await moveAccent('#0F766E', EDITED_AT, [SCENARIO.portalId])
      // The Portal then owns the colours the Property now has: the working copy
      // still differs from what is live, and the open fence row still counts.
      await takeColours('#0F766E', 5)

      const result = await review()

      expect(result.nothingToPublish).toBe(false)
      expect(result.canPublish).toBe(true)
      expect(result.changes).toMatchObject([
        { type: 'unrecorded', kind: 'property_brand_profile' },
      ])
    })

    it('lists the Portal’s own look edit as its own change', async () => {
      await takeColours('#1D4ED8', 4)
      await getPool().query(
        `UPDATE portal_look_overrides SET primary_color = '#B8860B', look_version = 5`,
      )
      await getDb().transaction((tx) =>
        recordPortalContentChange(tx, {
          organizationId: SCENARIO.organizationId,
          propertyId: SCENARIO.propertyId,
          portalId: SCENARIO.portalId,
          kind: 'portal_configuration',
          key: 'look:accent',
          ledger: [{ key: 'look:accent' }],
          sourceVersion: 'look:v5',
          changedAt: EDITED_AT,
          actorUserId: EDITOR,
        }),
      )

      const result = await review()

      expect(result.nothingToPublish).toBe(false)
      expect(result.changes).toMatchObject([
        {
          type: 'edit',
          kind: 'portal_configuration',
          subject: { area: 'portal_look', facet: 'accent' },
          propertyWide: false,
        },
      ])
    })
  })
})
