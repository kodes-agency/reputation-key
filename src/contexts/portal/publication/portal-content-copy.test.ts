import { describe, expect, it } from 'vitest'
import {
  buildTestPortal,
  buildTestPortalLink,
  buildTestPortalLinkCategory,
} from '#/shared/testing/fixtures'
import {
  organizationId,
  portalApprovedDestinationId,
  portalId,
  portalLinkCategoryId,
  portalLinkId,
} from '#/shared/domain/ids'
import type { StoredPortalLinkText } from '../domain/portal-linktree'
import type { PortalLookOverride } from '../domain/portal-look'
import type { PortalLocalizedOverride } from '../editor/portal-experience-repository.port.server'
import type { NewPortalLocales } from '../domain/portal-new-locales'
import {
  planPortalContentCopy,
  type PortalCopySource,
} from './portal-content-copy.server'

const ORG = organizationId('org-00000000-0000-0000-0000-000000000001')
const SOURCE = portalId('d0000000-0000-0000-0000-0000000000a1')
const TARGET = portalId('d0000000-0000-0000-0000-0000000000b2')
const NOW = new Date('2026-10-01T10:00:00Z')
const DESTINATION = portalApprovedDestinationId('de000000-0000-0000-0000-000000000001')

const sequentialIds = () => {
  let next = 0
  return () => `00000000-0000-0000-0000-${String(++next).padStart(12, '0')}`
}

const text = (
  linkId: string,
  locale: StoredPortalLinkText['locale'],
  label: string,
  line: string | null = null,
): StoredPortalLinkText => ({
  linkId,
  locale,
  label,
  line,
  provenance: null,
  version: 1,
  updatedBy: 'user-1',
  updatedAt: NOW,
})

const override = (
  locale: PortalLocalizedOverride['locale'],
  patch: Partial<PortalLocalizedOverride>,
): PortalLocalizedOverride => ({
  id: `ov-${locale}`,
  organizationId: ORG,
  propertyId: buildTestPortal().propertyId,
  portalId: SOURCE,
  locale,
  title: null,
  shortDescription: null,
  heroImageUrl: null,
  linktreeTitle: null,
  version: 3,
  updatedBy: 'user-1' as never,
  createdAt: NOW,
  updatedAt: NOW,
  ...patch,
})

const linkOf = (
  id: string,
  categoryId: string,
  sortKey: string,
  destination: typeof DESTINATION | null = DESTINATION,
) =>
  buildTestPortalLink({
    id: portalLinkId(id),
    portalId: SOURCE,
    categoryId: portalLinkCategoryId(categoryId),
    destinationId: destination,
    legacyDestinationState: destination ? 'migrated' : 'unclassified',
    label: `label-${id}`,
    sortKey,
    iconKey: 'map-pin',
  })

function source(patch: Partial<PortalCopySource> = {}): PortalCopySource {
  return {
    portal: buildTestPortal({
      id: SOURCE,
      primaryGuestLocale: 'en',
      additionalGuestLocales: ['bg'],
      description: 'Welcome to the pool',
      privateFeedbackThreshold: 4,
      skipPrivateRating: true,
      linktreeEnabled: false,
      theme: { primaryColor: '#112233' },
    }),
    overrides: [],
    categories: [],
    links: [],
    linkTexts: [],
    approvedDestinationIds: new Set([DESTINATION]),
    look: null,
    ...patch,
  }
}

const plan = (
  src: PortalCopySource,
  locales: NewPortalLocales = { primary: 'en', additional: ['bg'] },
) =>
  planPortalContentCopy({
    source: src,
    target: { portalId: TARGET, locales },
    idGen: sequentialIds(),
    now: NOW,
  })

describe('planPortalContentCopy', () => {
  it('carries the settings of the source Portal', () => {
    const { settings } = plan(source())
    expect(settings).toEqual({
      description: 'Welcome to the pool',
      privateFeedbackThreshold: 4,
      skipPrivateRating: true,
      linktreeEnabled: false,
      theme: { primaryColor: '#112233' },
    })
  })

  it('copies wording for the languages the new Portal offers, with fresh ids and no photo', () => {
    const { content } = plan(
      source({
        overrides: [
          override('en', { title: 'Pool', heroImageUrl: 'https://cdn/x.jpg' }),
          override('bg', { shortDescription: 'Басейн', linktreeTitle: 'Връзки' }),
          override('es', { title: 'Piscina' }),
        ],
      }),
    )
    expect(content.overrides).toEqual([
      {
        id: expect.any(String),
        locale: 'en',
        title: 'Pool',
        shortDescription: null,
        linktreeTitle: null,
      },
      {
        id: expect.any(String),
        locale: 'bg',
        title: null,
        shortDescription: 'Басейн',
        linktreeTitle: 'Връзки',
      },
    ])
    expect(content.overrides.map((o) => o.id)).not.toContain('ov-en')
  })

  it('skips wording that only held a photo', () => {
    const { content } = plan(
      source({ overrides: [override('en', { heroImageUrl: 'https://cdn/x.jpg' })] }),
    )
    expect(content.overrides).toEqual([])
  })

  it('copies approved links and their categories onto the new Portal, in order', () => {
    const cat = buildTestPortalLinkCategory({
      id: portalLinkCategoryId('c0000000-0000-0000-0000-00000000000a'),
      portalId: SOURCE,
      title: 'Food',
      sortKey: 'a0',
    })
    const { content } = plan(
      source({
        categories: [cat],
        links: [
          linkOf('10000000-0000-0000-0000-000000000002', cat.id, 'a1'),
          linkOf('10000000-0000-0000-0000-000000000001', cat.id, 'a0'),
        ],
        linkTexts: [
          text('10000000-0000-0000-0000-000000000001', 'en', 'Menu', 'Today'),
          text('10000000-0000-0000-0000-000000000001', 'bg', 'Меню'),
          text('10000000-0000-0000-0000-000000000002', 'en', 'Spa'),
        ],
      }),
    )
    expect(content.categories).toHaveLength(1)
    const [category] = content.categories
    expect(category).toMatchObject({
      portalId: TARGET,
      organizationId: ORG,
      title: 'Food',
    })
    expect(category?.id).not.toBe(cat.id)
    // A link is named by its texts; the legacy label column is not carried over.
    expect(content.links.every((l) => l.label === '')).toBe(true)
    expect(
      content.linkTexts.filter((t) => t.locale === 'en').map((t) => t.label),
    ).toEqual(['Menu', 'Spa'])
    expect(content.links.every((l) => l.portalId === TARGET)).toBe(true)
    expect(content.links.every((l) => l.categoryId === category?.id)).toBe(true)
    expect(content.links.every((l) => l.destinationId === DESTINATION)).toBe(true)
    expect(content.links.every((l) => l.iconKey === 'map-pin')).toBe(true)
    const [menu] = content.links
    expect(content.linkTexts.filter((t) => t.linkId === menu?.id)).toEqual([
      { linkId: menu?.id, locale: 'en', label: 'Menu', line: 'Today', provenance: null },
      { linkId: menu?.id, locale: 'bg', label: 'Меню', line: null, provenance: null },
    ])
  })

  it('does not copy a link that is not an approved destination', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const { content } = plan(
      source({
        categories: [cat],
        links: [linkOf('10000000-0000-0000-0000-000000000009', cat.id, 'a0', null)],
        linkTexts: [text('10000000-0000-0000-0000-000000000009', 'en', 'Old link')],
      }),
    )
    expect(content.links).toEqual([])
    expect(content.categories).toEqual([])
    expect(content.linkTexts).toEqual([])
  })

  it('does not copy a link whose destination is no longer approved', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const retired = portalApprovedDestinationId('de000000-0000-0000-0000-000000000002')
    const id = '10000000-0000-0000-0000-000000000008'
    const { content } = plan(
      source({
        categories: [cat],
        links: [linkOf(id, cat.id, 'a0', retired)],
        linkTexts: [text(id, 'en', 'Disabled link')],
      }),
    )
    expect(content.links).toEqual([])
    expect(content.categories).toEqual([])
    expect(content.linkTexts).toEqual([])
  })

  it('fills the link limit with approved links, not retired ones ahead of them', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const retired = portalApprovedDestinationId('de000000-0000-0000-0000-000000000002')
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `10000000-0000-0000-0000-00000000000${n}`)
    const { content } = plan(
      source({
        categories: [cat],
        links: ids.map((id, index) =>
          linkOf(id, cat.id, `a${index}`, index < 2 ? retired : DESTINATION),
        ),
        linkTexts: ids.map((id) => text(id, 'en', `text-${id.slice(-1)}`)),
      }),
    )
    expect(content.linkTexts.map((t) => t.label)).toEqual([
      'text-3',
      'text-4',
      'text-5',
      'text-6',
    ])
  })

  it('keeps a Portal within the link limit', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `10000000-0000-0000-0000-00000000000${n}`)
    const { content } = plan(
      source({
        categories: [cat],
        links: ids.map((id, index) => linkOf(id, cat.id, `a${index}`)),
        linkTexts: ids.map((id) => text(id, 'en', `text-${id.slice(-1)}`)),
      }),
    )
    expect(content.links).toHaveLength(4)
    expect(
      content.linkTexts.every((t) => content.links.some((l) => l.id === t.linkId)),
    ).toBe(true)
  })

  it('leaves out the texts of languages the new Portal does not offer', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const id = '10000000-0000-0000-0000-000000000001'
    const { content } = plan(
      source({
        categories: [cat],
        links: [linkOf(id, cat.id, 'a0')],
        linkTexts: [text(id, 'en', 'Menu'), text(id, 'bg', 'Меню')],
      }),
      { primary: 'en', additional: [] },
    )
    expect(content.linkTexts.map((t) => t.locale)).toEqual(['en'])
  })

  it('names each link in the new primary language, falling back to the source primary text', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const id = '10000000-0000-0000-0000-000000000001'
    const { content } = plan(
      source({
        categories: [cat],
        links: [linkOf(id, cat.id, 'a0')],
        linkTexts: [text(id, 'en', 'Menu')],
      }),
      { primary: 'bg', additional: ['en'] },
    )
    // No Bulgarian text exists, so the English text stands in: no link is unnamed.
    expect(content.linkTexts.map((t) => [t.locale, t.label])).toEqual([
      ['bg', 'Menu'],
      ['en', 'Menu'],
    ])
  })

  it('uses the link label when the source has no text at all for its primary language', () => {
    const cat = buildTestPortalLinkCategory({ portalId: SOURCE })
    const id = '10000000-0000-0000-0000-000000000001'
    const { content } = plan(
      source({ categories: [cat], links: [linkOf(id, cat.id, 'a0')], linkTexts: [] }),
    )
    expect(content.linkTexts).toEqual([
      expect.objectContaining({ locale: 'en', label: `label-${id}` }),
    ])
  })

  it('never carries anything that belongs to codes, publications or managers', () => {
    const { content, settings } = plan(source())
    expect(Object.keys(content).sort()).toEqual([
      'categories',
      'linkTexts',
      'links',
      'look',
      'overrides',
      'sourcePortalId',
    ])
    expect(Object.keys(settings).sort()).toEqual([
      'description',
      'linktreeEnabled',
      'privateFeedbackThreshold',
      'skipPrivateRating',
      'theme',
    ])
    expect(content.sourcePortalId).toBe(SOURCE)
  })
})

describe('planPortalContentCopy — the source’s own look', () => {
  const HERO = '30000000-0000-4000-8000-000000000001'
  const LOGO = '30000000-0000-4000-8000-000000000002'
  const ownLook: PortalLookOverride = {
    guestLayout: 'studio',
    ratingQuestion: 'appointment',
    photo: {
      mode: 'own',
      heroAssetId: HERO,
      focalX: 0.4,
      focalY: 0.6,
      altTexts: { en: 'Treatment room', bg: 'Стая', de: 'Behandlungsraum' },
    },
    colours: {
      mode: 'own',
      accent: '#2F855A',
      backgroundMode: 'manual',
      backgroundColour: '#0B1F14',
    },
    identity: { mode: 'own', wordmark: 'SPA', logoAssetId: LOGO },
    lookVersion: 12,
  }

  it('carries every own group, the same images, one above the Property look’s version', () => {
    const { content } = plan(
      source({ look: { override: ownLook, propertyLookVersion: 7 } }),
      { primary: 'en', additional: ['de'] },
    )

    expect(content.look).toEqual({
      guestLayout: 'studio',
      ratingQuestion: 'appointment',
      photoMode: 'own',
      heroAssetId: HERO,
      heroFocalX: 0.4,
      heroFocalY: 0.6,
      // Described only in the new Portal's languages.
      heroAltTexts: { en: 'Treatment room', de: 'Behandlungsraum' },
      coloursMode: 'own',
      primaryColor: '#2F855A',
      backgroundMode: 'manual',
      backgroundColor: '#0B1F14',
      identityMode: 'own',
      wordmark: 'SPA',
      logoAssetId: LOGO,
      lookVersion: 8,
    })
  })

  it('carries a portal with no photo, and the groups it follows as following', () => {
    const { content } = plan(
      source({
        look: {
          override: {
            photo: { mode: 'none' },
            colours: { mode: 'inherit' },
            identity: { mode: 'inherit' },
            lookVersion: 3,
          },
          propertyLookVersion: 3,
        },
      }),
    )

    expect(content.look).toMatchObject({
      photoMode: 'none',
      heroAssetId: null,
      heroAltTexts: {},
      coloursMode: 'inherit',
      primaryColor: null,
      identityMode: 'inherit',
      lookVersion: 4,
    })
  })

  it('preserves a pinned question alone, leaving layout inherited', () => {
    const { content } = plan(
      source({
        look: {
          override: {
            photo: { mode: 'inherit' },
            colours: { mode: 'inherit' },
            identity: { mode: 'inherit' },
            ratingQuestion: 'experience',
            lookVersion: 7,
          },
          propertyLookVersion: 10,
        },
      }),
    )
    expect(content.look).toMatchObject({
      guestLayout: null,
      ratingQuestion: 'experience',
      lookVersion: 11,
    })
  })

  it('gives the new portal no look of its own when the source follows the whole property look', () => {
    const followsEverything: PortalLookOverride = {
      photo: { mode: 'inherit' },
      colours: { mode: 'inherit' },
      identity: { mode: 'inherit' },
      lookVersion: 9,
    }

    expect(plan(source()).content.look).toBeNull()
    expect(
      plan(source({ look: { override: followsEverything, propertyLookVersion: 9 } }))
        .content.look,
    ).toBeNull()
  })
})
