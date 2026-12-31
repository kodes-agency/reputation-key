// Publishing a live Portal's changes, one Portal or several, called as signed-in
// members over PostgreSQL with the real tenant resolution, execution policy and
// Portal scope. Each refusal is asserted on the versions left behind.

import { describe, expect, it, vi } from 'vitest'
import { setupServerFunctionHarness } from '#/shared/testing/server-function-harness'
import type { TestMember, TestProperty } from '#/shared/testing/server-function-harness'
import { PORTAL_SEED_CLEANUP_TABLES } from '#/shared/testing/server-function-portal-seeds'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)

import { publishPortalChanges, publishPortalsChanges } from './portal-publish-changes'
import { PORTAL_DESTINATION_VALIDATION_VERSION } from '../domain/approved-destination'
import { savePortalPresentation } from './portal-look'
import { savePropertyLook } from './property-look'
import { getPortalVersions, getPortalVersionPreview } from './portal-versions'
import { getPortalPrintKit } from './portal-print-kit'
import { getPortalPreview } from './portal-preview'
import {
  getPropertyPortalExperience,
  rollbackPortalPublication,
  getPortalPublicationHistory,
  listPortalOverview,
} from './portals'
import { getPortalReview } from './portal-review'

const harness = setupServerFunctionHarness({
  cleanupTables: [
    'portal_pending_content_changes',
    'portal_page_edits',
    'portal_look_overrides',
    ...PORTAL_SEED_CLEANUP_TABLES,
    'property_portal_brand_contents',
    'property_portal_brand_profiles',
  ],
})

const MISSING_PORTAL = '00000000-0000-4000-8000-0000000000aa'

/** The Property's brand and wording in both Portal languages: what a live Portal needs to republish. */
async function seedWording(property: TestProperty): Promise<void> {
  const at = new Date(Date.now() - 5000)
  await harness.pool().query(
    `INSERT INTO property_portal_brand_profiles
       (id, organization_id, property_id, display_name, background_mode, look_version,
        primary_color, background_color, text_color, version, updated_by, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'Harbor', 'auto', 1, '#1D4ED8', '#101820',
             '#111827', 1, 'harness', $3, $3)`,
    [property.organizationId, property.id, at],
  )
  for (const locale of ['en', 'bg']) {
    await harness.pool().query(
      `INSERT INTO property_portal_brand_contents
         (id, organization_id, property_id, locale, title, short_description, version,
          updated_by, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'Harbor Hotel', 'Welcome', 1, 'harness', $4, $4)`,
      [property.organizationId, property.id, locale, at],
    )
  }
}

async function hotel() {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const manager = await harness.seedMember(organization, 'PropertyManager')
  const member = await harness.seedMember(organization, 'Member')
  const harbour = await harness.seedProperty(organization)
  const garden = await harness.seedProperty(organization)
  await harness.grantProperty(manager, harbour)
  await seedWording(harbour)
  await seedWording(garden)
  const harbourPortal = await harness.seedPublishedPortal(harbour)
  const harbourSecond = await harness.seedPublishedPortal(harbour)
  const gardenPortal = await harness.seedPublishedPortal(garden)
  return {
    organization,
    admin,
    manager,
    member,
    harbour,
    harbourPortal,
    harbourSecond,
    gardenPortal,
  }
}

async function hotelForPreview() {
  const fixture = await hotel()
  // The shared fixture uses a historical version the preview reader rejects.
  await harness
    .pool()
    .query(
      'UPDATE portal_approved_destinations SET validation_version=$1 WHERE property_id=$2',
      [PORTAL_DESTINATION_VALIDATION_VERSION, fixture.harbour.id],
    )
  return fixture
}

/** What the manager reviewed: the digest the page sends back when publishing. */
async function reviewed(caller: TestMember, portalId: string) {
  const review = await harness.callAs(caller, () =>
    getPortalReview({ data: { portalId } }),
  )
  if (!review.reviewDigest) throw new Error('Nothing to review')
  return {
    portalId,
    reviewedDigest: review.reviewDigest,
    reviewedActivation: review.reviewedActivation,
  }
}

const versions = async (portalId: string) =>
  (
    await harness
      .pool()
      .query<{ version: number }>(
        `SELECT version FROM portal_publication_snapshots WHERE portal_id = $1 ORDER BY version`,
        [portalId],
      )
  ).rows.map((row) => row.version)

describe('presentation changes on live portals', () => {
  const latest = async (portalId: string) =>
    (
      await harness
        .pool()
        .query(
          'SELECT version, configuration, configuration_digest FROM portal_publication_snapshots WHERE portal_id=$1 ORDER BY version DESC LIMIT 1',
          [portalId],
        )
    ).rows[0]
  const tokens = async (portalId: string) =>
    (
      await harness
        .pool()
        .query(
          'SELECT id, token_identifier FROM portal_tokens WHERE portal_id=$1 ORDER BY id',
          [portalId],
        )
    ).rows
  const publish = async (caller: TestMember, portalId: string) =>
    harness.callAs(caller, async () =>
      publishPortalChanges({ data: await reviewed(caller, portalId) }),
    )
  const review = (caller: TestMember, portalId: string) =>
    harness.callAs(caller, () => getPortalReview({ data: { portalId } }))

  it('keeps ordinary writes on v3, rejects stale review and publishes a v4 draft to the same address', async () => {
    const { admin, harbour, harbourPortal } = await hotel()
    const target = { propertyId: harbour.id, portalId: harbourPortal.id }
    const addresses = await tokens(target.portalId)
    expect(addresses.length).toBeGreaterThan(0)
    await publish(admin, target.portalId)
    const v3 = await latest(target.portalId)
    expect(v3).toMatchObject({ version: 2, configuration: { schemaVersion: 3 } })
    expect(v3.configuration).not.toHaveProperty('presentation')
    expect(await review(admin, target.portalId)).toMatchObject({ nothingToPublish: true })
    await harness.callAs(admin, () =>
      savePortalPresentation({
        data: { ...target, change: { group: 'layout', value: 'heritage' } },
      }),
    )
    expect(await latest(target.portalId)).toEqual(v3)
    const draft = await review(admin, target.portalId)
    expect(draft.changes).toContainEqual(
      expect.objectContaining({ subject: { area: 'portal_look', facet: 'layout' } }),
    )
    expect(draft.presentation).toEqual({
      live: null,
      draft: { layout: 'heritage', ratingQuestion: 'experience' },
    })
    const stale = await reviewed(admin, target.portalId)
    expect(stale.reviewedActivation).toBe(2)
    await expect(
      harness.callAs(admin, () =>
        publishPortalChanges({ data: { ...stale, reviewedActivation: 1 } }),
      ),
    ).rejects.toMatchObject({ code: 'revision_conflict' })
    await harness.callAs(admin, () =>
      savePortalPresentation({
        data: { ...target, change: { group: 'question', value: 'stay' } },
      }),
    )
    await expect(
      harness.callAs(admin, () => publishPortalChanges({ data: stale })),
    ).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(await latest(target.portalId)).toEqual(v3)
    await publish(admin, target.portalId)
    expect(await latest(target.portalId)).toMatchObject({
      version: 3,
      configuration: {
        schemaVersion: 4,
        presentation: { layout: 'heritage', ratingQuestion: 'stay' },
      },
    })
    expect(await review(admin, target.portalId)).toMatchObject({ nothingToPublish: true })
    expect(await tokens(target.portalId)).toEqual(addresses)
  })

  it('uses the verified destination for Draft and the pinned destination for Live and History across a relink', async () => {
    const { admin, harbour, harbourPortal } = await hotelForPreview()
    const portalId = harbourPortal.id
    const pool = harness.pool()
    await pool.query('UPDATE portals SET skip_private_rating = true WHERE id = $1', [
      portalId,
    ])
    await publish(admin, portalId)
    const preview = (source: 'draft' | 'live') =>
      harness.callAs(admin, () => getPortalPreview({ data: { portalId, source } }))
    const history = () =>
      harness.callAs(admin, () =>
        getPortalVersionPreview({ data: { portalId, version: 2 } }),
      )
    const google = (googleReviewAvailable: boolean) => ({
      status: 'ready',
      preview: { skipPrivateRating: true, googleReviewAvailable },
    })
    const workspace = () =>
      harness.callAs(admin, () => getPortalPublicationHistory({ data: { portalId } }))
    const listedChanges = async () => {
      const { portals } = await harness.callAs(admin, () =>
        listPortalOverview({ data: { propertyId: harbour.id } }),
      )
      return portals.find((row) => row.portalId === portalId)?.pendingChangeCount
    }
    expect(await workspace()).toMatchObject({ hasPendingChanges: false })
    expect(await preview('live')).toMatchObject(google(true))
    expect(await history()).toMatchObject(google(true))

    await pool.query(
      "UPDATE properties SET google_review_destination_state = 'awaiting_refresh' WHERE id = $1",
      [harbour.id],
    )
    expect(await preview('draft')).toMatchObject(google(false))
    expect(await listedChanges()).toBe(0)
    expect(await preview('live')).toMatchObject(google(false))
    expect(await history()).toMatchObject(google(false))

    // Same location and retrieval time, but the verified binding has moved on.
    await pool.query(
      `UPDATE properties SET google_review_destination_state = 'verified',
        source_epoch = source_epoch + 1, profile_version = profile_version + 1,
        google_review_destination_source_epoch = source_epoch + 1,
        google_review_destination_profile_version = profile_version + 1 WHERE id = $1`,
      [harbour.id],
    )
    expect(await preview('draft')).toMatchObject(google(true))
    expect(await preview('live')).toMatchObject(google(false))
    expect(await history()).toMatchObject(google(false))
    expect(await workspace()).toMatchObject({
      hasPendingChanges: true,
      pendingChangeCount: 0,
    })
    expect(await listedChanges()).toBe(1)
    await publish(admin, portalId)
    expect(await listedChanges()).toBe(0)
    expect(await workspace()).toMatchObject({ hasPendingChanges: false })
    expect(await preview('live')).toMatchObject(google(true))
    expect(await history()).toMatchObject(google(false))
  })

  it('round-trips an owned presentation through editing, live and version previews, print and restore', async () => {
    const { admin, harbour, harbourPortal } = await hotelForPreview()
    const portalId = harbourPortal.id
    const target = { propertyId: harbour.id, portalId }
    const preview = (source: 'draft' | 'live') =>
      harness.callAs(admin, () => getPortalPreview({ data: { portalId, source } }))
    const presentation = { layout: 'studio', ratingQuestion: 'appointment' }
    await publish(admin, portalId)
    await harness.callAs(admin, () =>
      savePropertyLook({
        data: {
          propertyId: harbour.id,
          guestLayout: 'heritage',
          ratingQuestion: 'appointment',
        },
      }),
    )
    await harness.callAs(admin, () =>
      savePortalPresentation({
        data: { ...target, change: { group: 'layout', value: 'studio' } },
      }),
    )
    expect(
      await harness.callAs(admin, () => getPropertyPortalExperience({ data: target })),
    ).toMatchObject({
      profile: { guestLayout: 'heritage', ratingQuestion: 'appointment' },
      portalLook: { guestLayout: 'studio', sources: { layout: 'portal' } },
    })
    expect(await preview('draft')).toMatchObject({
      status: 'ready',
      preview: { experiences: { en: { presentation }, bg: { presentation } } },
    })
    expect(await preview('live')).not.toHaveProperty(
      'preview.experiences.en.presentation',
    )
    await publish(admin, portalId)
    expect(await preview('live')).toMatchObject({
      status: 'ready',
      preview: { experiences: { en: { presentation } } },
    })
    expect(
      await harness.callAs(admin, () => getPortalPrintKit({ data: { portalId } })),
    ).toMatchObject({ portalId, primaryLocale: 'en' })
    const rollback = (version: number) =>
      harness.callAs(admin, () =>
        rollbackPortalPublication({ data: { portalId, version } }),
      )
    await rollback(2)
    expect(await preview('live')).not.toHaveProperty(
      'preview.experiences.en.presentation',
    )
    expect(await review(admin, portalId)).toMatchObject({
      nothingToPublish: false,
      presentation: { live: null, draft: presentation },
    })
    const history = await harness.callAs(admin, () =>
      getPortalVersions({ data: { portalId } }),
    )
    expect(
      history.versions.map((row) => [row.version, row.isLive, row.restorable]),
    ).toEqual([
      [3, false, true],
      [2, true, true],
      [1, false, true],
    ])
    expect(
      await harness.callAs(admin, () =>
        getPortalVersionPreview({ data: { portalId, version: 3 } }),
      ),
    ).toMatchObject({
      status: 'ready',
      preview: { experiences: { en: { presentation } } },
    })
    await rollback(3)
    expect(await preview('live')).toMatchObject({
      status: 'ready',
      preview: { experiences: { en: { presentation } } },
    })
    expect(await versions(portalId)).toEqual([1, 2, 3])
  })

  it('respects same-value pins, then fans out only the property fields each portal follows', async () => {
    const { admin, harbour, harbourPortal, harbourSecond } = await hotel()
    const target = { propertyId: harbour.id, portalId: harbourPortal.id }
    const common = { propertyId: harbour.id }
    await harness.callAs(admin, () =>
      savePropertyLook({
        data: { ...common, guestLayout: 'poster', ratingQuestion: 'stay' },
      }),
    )
    await publish(admin, target.portalId)
    await publish(admin, harbourSecond.id)
    await harness.callAs(admin, () =>
      savePortalPresentation({
        data: { ...target, change: { group: 'layout', value: 'poster' } },
      }),
    )
    expect((await review(admin, target.portalId)).changes).toContainEqual(
      expect.objectContaining({ subject: { area: 'portal_look', facet: 'layout' } }),
    )
    await publish(admin, target.portalId)
    await harness.callAs(admin, () =>
      savePropertyLook({ data: { ...common, guestLayout: 'heritage' } }),
    )
    expect(await review(admin, target.portalId)).toMatchObject({ nothingToPublish: true })
    expect((await review(admin, harbourSecond.id)).changes).toContainEqual(
      expect.objectContaining({ subject: { area: 'look', facet: 'layout' } }),
    )
    await harness.callAs(admin, () =>
      savePropertyLook({ data: { ...common, ratingQuestion: 'visit' } }),
    )
    const changed = await review(admin, target.portalId)
    expect(changed.changes).toMatchObject([
      { subject: { area: 'look', facet: 'question' } },
    ])
    await publish(admin, target.portalId)
    await publish(admin, harbourSecond.id)
    expect((await latest(target.portalId)).configuration.presentation).toEqual({
      layout: 'poster',
      ratingQuestion: 'visit',
    })
    expect((await latest(harbourSecond.id)).configuration.presentation).toEqual({
      layout: 'heritage',
      ratingQuestion: 'visit',
    })
  })
})

describe('publishPortalChanges', () => {
  it.each(['admin', 'manager'] as const)(
    'publishes the pending changes as %s and closes the previous version as replaced',
    async (who) => {
      const { harbourPortal, ...people } = await hotel()
      const caller = people[who]

      const result = await harness.callAs(caller, async () =>
        publishPortalChanges({ data: await reviewed(caller, harbourPortal.id) }),
      )

      expect(result).toMatchObject({
        outcome: 'published',
        version: 2,
        snapshotId: expect.any(String),
        configurationDigest: expect.any(String),
      })
      expect(await versions(harbourPortal.id)).toEqual([1, 2])
      const { rows } = await harness.pool().query<{ deactivation_reason: string | null }>(
        `SELECT a.deactivation_reason
           FROM portal_publication_activations a
           JOIN portal_publication_snapshots s ON s.id = a.snapshot_id
          WHERE a.portal_id = $1 AND s.version = 1`,
        [harbourPortal.id],
      )
      expect(rows).toEqual([{ deactivation_reason: 'replaced' }])
    },
  )

  it('answers unchanged, and publishes nothing, when the live version already says what the draft says', async () => {
    const { admin, harbourPortal } = await hotel()
    await harness.callAs(admin, async () =>
      publishPortalChanges({ data: await reviewed(admin, harbourPortal.id) }),
    )

    const result = await harness.callAs(admin, () =>
      publishPortalChanges({
        data: { portalId: harbourPortal.id, reviewedDigest: 'already-live' },
      }),
    )

    expect(result).toEqual({ outcome: 'unchanged', version: 2 })
    expect(await versions(harbourPortal.id)).toEqual([1, 2])
  })

  it('refuses a PropertyManager without a grant and publishes nothing', async () => {
    const { organization, admin, harbourPortal } = await hotel()
    const ungranted = await harness.seedMember(organization, 'PropertyManager')
    const digest = await reviewed(admin, harbourPortal.id)

    await expect(
      harness.callAs(ungranted, () => publishPortalChanges({ data: digest })),
    ).rejects.toMatchObject({ code: 'scope_denied', status: 403 })

    expect(await versions(harbourPortal.id)).toEqual([1])
  })

  it('refuses a Member and publishes nothing', async () => {
    const { admin, member, harbourPortal } = await hotel()
    const digest = await reviewed(admin, harbourPortal.id)

    await expect(
      harness.callAs(member, () => publishPortalChanges({ data: digest })),
    ).rejects.toMatchObject({ code: 'beta_role_inactive', status: 403 })

    expect(await versions(harbourPortal.id)).toEqual([1])
  })

  it('answers a Portal that does not exist as not found', async () => {
    const { admin } = await hotel()

    await expect(
      harness.callAs(admin, () =>
        publishPortalChanges({
          data: { portalId: MISSING_PORTAL, reviewedDigest: 'digest' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'portal_not_found', status: 404 })
  })

  it("answers another Organization's Portal as not found and publishes nothing", async () => {
    const { admin, harbourPortal } = await hotel()
    const digest = await reviewed(admin, harbourPortal.id)
    const elsewhere = await harness.seedOrganization()
    const stranger = await harness.seedMember(elsewhere, 'AccountAdmin')

    await expect(
      harness.callAs(stranger, () => publishPortalChanges({ data: digest })),
    ).rejects.toMatchObject({ code: 'portal_not_found', status: 404 })

    expect(await versions(harbourPortal.id)).toEqual([1])
  })

  it('refuses a Portal that is not live', async () => {
    const { admin, harbour } = await hotel()
    const draft = await harness.seedPortal(harbour, { name: 'Draft' })

    await expect(
      harness.callAs(admin, () =>
        publishPortalChanges({ data: { portalId: draft.id, reviewedDigest: 'digest' } }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_publication_transition', status: 409 })
  })
})

describe('publishPortalsChanges', () => {
  it('publishes each named Portal and answers one outcome per Portal', async () => {
    const { admin, harbourPortal, harbourSecond } = await hotel()

    const outcomes = await harness.callAs(admin, async () =>
      publishPortalsChanges({
        data: {
          portals: [
            await reviewed(admin, harbourPortal.id),
            await reviewed(admin, harbourSecond.id),
          ],
        },
      }),
    )

    expect(outcomes).toEqual([
      expect.objectContaining({ portalId: harbourPortal.id, outcome: 'published' }),
      expect.objectContaining({ portalId: harbourSecond.id, outcome: 'published' }),
    ])
    expect(await versions(harbourPortal.id)).toEqual([1, 2])
    expect(await versions(harbourSecond.id)).toEqual([1, 2])
  })

  it('refuses the whole request, and publishes none of them, when one Portal is outside the actor’s scope', async () => {
    const { admin, manager, harbourPortal, gardenPortal } = await hotel()
    const portals = [
      await reviewed(admin, harbourPortal.id),
      await reviewed(admin, gardenPortal.id),
    ]

    await expect(
      harness.callAs(manager, () => publishPortalsChanges({ data: { portals } })),
    ).rejects.toMatchObject({ code: 'scope_denied', status: 403 })

    expect(await versions(harbourPortal.id)).toEqual([1])
    expect(await versions(gardenPortal.id)).toEqual([1])
  })

  it('reports a Portal that does not exist, or belongs to another Organization, as that Portal’s own failure while the others publish', async () => {
    const { admin, harbourPortal } = await hotel()
    const elsewhere = await harness.seedOrganization()
    const otherProperty = await harness.seedProperty(elsewhere)
    const foreign = await harness.seedPublishedPortal(otherProperty)

    const outcomes = await harness.callAs(admin, async () =>
      publishPortalsChanges({
        data: {
          portals: [
            await reviewed(admin, harbourPortal.id),
            { portalId: MISSING_PORTAL, reviewedDigest: 'digest' },
            { portalId: foreign.id, reviewedDigest: 'digest' },
          ],
        },
      }),
    )

    expect(outcomes).toEqual([
      expect.objectContaining({ portalId: harbourPortal.id, outcome: 'published' }),
      expect.objectContaining({
        portalId: MISSING_PORTAL,
        outcome: 'failed',
        code: 'portal_not_found',
      }),
      expect.objectContaining({
        portalId: foreign.id,
        outcome: 'failed',
        code: 'portal_not_found',
      }),
    ])
    expect(await versions(harbourPortal.id)).toEqual([1, 2])
    expect(await versions(foreign.id)).toEqual([1])
  })
})
