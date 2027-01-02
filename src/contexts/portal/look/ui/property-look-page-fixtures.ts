// Story data for the Property look page: "Avela Resort", as board 9 draws it.
import { fn } from 'storybook/test'
import type {
  PortalReview,
  PropertyLookMedia,
  PublishPortalsChangesResult,
} from '#/contexts/portal/application/portal-management-contracts'
import {
  PREVIEW_STORY_PHOTO,
  previewReader,
} from '#/components/features/portal/portal-preview/__fixtures__/portal-preview-fixtures'
import type { PortalImageUploader } from '#/contexts/portal/look/ui/portal-media/upload-portal-image'
import type { AffectedPortalRow } from './property-look-rules'
import type { PropertyLookProfile } from './property-look-types'
import type { PropertyLookSaves } from './use-property-look-draft'
import type { PortalReviewReader, PublishPortalsAction } from './use-property-look-batch'
import type { PropertyLookPageProps } from './property-look-page'
import type { PropertyLookMediaSaves } from './use-property-look-media'

/** The two languages a Property starts with in these stories, whatever else is offered. */
const STORY_LOCALES = ['en', 'bg'] as const

export const AVELA_PROFILE: PropertyLookProfile = {
  displayName: 'Avela Resort',
  primaryColor: '#EAD6A8',
  backgroundColor: '#14110F',
  backgroundMode: 'auto',
  wordmark: 'AVELA',
  defaultGuestLocales: STORY_LOCALES,
}

/** What a Property has before anyone picks a colour: the default palette, automatic. */
export const DEFAULT_PALETTE_PROFILE: PropertyLookProfile = {
  displayName: 'Avela Resort',
  primaryColor: '#2563EB',
  backgroundColor: '#FFFFFF',
  backgroundMode: 'auto',
  wordmark: null,
  defaultGuestLocales: STORY_LOCALES,
}

const group = (name: string) => ({ id: `group-${name}`, name })

/** A Property with a great many live portals, to see the list scroll inside the dialog. */
export const manyLivePortals = (count: number): readonly AffectedPortalRow[] =>
  Array.from({ length: count }, (_, index) => ({
    portalId: `p-live-${index + 1}`,
    name: `Live portal ${index + 1}`,
    publicationState: 'published' as const,
    group: null,
  }))

export const AVELA_PORTALS: readonly AffectedPortalRow[] = [
  {
    portalId: 'p-reception',
    name: 'Reception',
    publicationState: 'published',
    group: group('Front of house'),
  },
  {
    portalId: 'p-pool',
    name: 'Pool & Terrace',
    publicationState: 'published',
    group: group('Pool side'),
  },
  {
    portalId: 'p-olive',
    name: 'Olive Terrace restaurant',
    publicationState: 'published',
    group: null,
  },
  {
    portalId: 'p-spa',
    name: 'Spa & thermal pools',
    publicationState: 'published',
    group: group('Pool side'),
  },
  {
    portalId: 'p-rooms',
    name: 'Guest rooms',
    publicationState: 'published',
    group: group('Front of house'),
  },
  {
    portalId: 'p-bar',
    name: 'Pool bar',
    publicationState: 'draft',
    group: group('Pool side'),
  },
  { portalId: 'p-old', name: 'Old kiosk', publicationState: 'archived', group: null },
]

/** "Avela Resort" with the named portals holding changes that are not live yet. */
export const avelaPending = (counts: Readonly<Record<string, number>>) =>
  AVELA_PORTALS.map((row) => ({ ...row, pendingChangeCount: counts[row.portalId] ?? 0 }))

/** An action that answers with what it was given, as the server's Brand Profile. */
export function savingLook(
  profile: PropertyLookProfile = AVELA_PROFILE,
): PropertyLookSaves['saveLook'] {
  let saved = profile
  return Object.assign(
    fn(async (input: { data: Record<string, unknown> }) => {
      saved = {
        ...saved,
        ...(input.data.guestLayout
          ? { guestLayout: input.data.guestLayout as PropertyLookProfile['guestLayout'] }
          : {}),
        ...(input.data.ratingQuestion
          ? {
              ratingQuestion: input.data
                .ratingQuestion as PropertyLookProfile['ratingQuestion'],
            }
          : {}),
        ...(typeof input.data.accentColour === 'string'
          ? { primaryColor: input.data.accentColour }
          : {}),
        ...(input.data.backgroundMode === 'manual' || input.data.backgroundMode === 'auto'
          ? { backgroundMode: input.data.backgroundMode }
          : {}),
        ...(typeof input.data.backgroundColour === 'string'
          ? { backgroundColor: input.data.backgroundColour }
          : {}),
        wordmark:
          input.data.wordmark === undefined
            ? saved.wordmark
            : (input.data.wordmark as string | null),
      }
      return saved
    }),
    { isPending: false, error: null, isSuccess: false, data: null },
  ) as unknown as PropertyLookSaves['saveLook']
}

export function savingLocales(): PropertyLookSaves['saveLocales'] {
  return Object.assign(
    fn(async (input: { data: { locales: string[] } }) => ({
      defaultGuestLocales: input.data.locales,
    })),
    { isPending: false, error: null, isSuccess: false, data: null },
  ) as unknown as PropertyLookSaves['saveLocales']
}

const HERO_ASSET = '30000000-0000-4000-8000-0000000000a1'
const LOGO_ASSET = '30000000-0000-4000-8000-0000000000a2'
const UPLOADED_ASSET = '30000000-0000-4000-8000-0000000000b1'
export { UPLOADED_ASSET }

/** The Property's photograph, as the server's read gives it (the media route is not served in Storybook, so a data picture stands in). */
export const AVELA_MEDIA: PropertyLookMedia = {
  hero: {
    assetId: HERO_ASSET,
    url: PREVIEW_STORY_PHOTO,
    width: 1600,
    height: 1000,
    focalX: 0.5,
    focalY: 0.42,
  },
  logo: null,
}

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120" viewBox="0 0 480 120"><text x="240" y="82" text-anchor="middle" font-family="Georgia, serif" font-size="64" letter-spacing="14" fill="#EAD6A8">AVELA</text></svg>`

const AVELA_LOGO = {
  assetId: LOGO_ASSET,
  url: `data:image/svg+xml;utf8,${encodeURIComponent(LOGO_SVG)}`,
  width: 480,
  height: 120,
} as const

export const NO_MEDIA: PropertyLookMedia = { hero: null, logo: null }

const saving = (answer: (input: never) => unknown) =>
  Object.assign(fn(answer as never), {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  })

/**
 * The server's answer to a photograph write: the media with the photograph the
 * write names (every uploaded asset is the story's own 1600 × 1000 picture).
 */
export function savingHero(start: PropertyLookMedia = AVELA_MEDIA) {
  let media = start
  return saving(
    async (input: {
      data: { assetId: string | null; focalX?: number; focalY?: number }
    }) => {
      const { assetId, focalX, focalY } = input.data
      media = {
        ...media,
        hero:
          assetId === null
            ? null
            : {
                assetId,
                url: PREVIEW_STORY_PHOTO,
                width: 1600,
                height: 1000,
                focalX: focalX ?? 0.5,
                focalY: focalY ?? 0.5,
              },
      }
      return { media }
    },
  ) as unknown as PropertyLookMediaSaves['saveHero']
}

/** The server's answer to a logo write. */
export function savingLogo(start: PropertyLookMedia = AVELA_MEDIA) {
  let media = start
  return saving(async (input: { data: { assetId: string | null } }) => {
    media = { ...media, logo: input.data.assetId === null ? null : AVELA_LOGO }
    return { media }
  }) as unknown as PropertyLookMediaSaves['saveLogo']
}

/** An upload that succeeds with `assetId`. */
export const uploadingTo = (assetId: string = UPLOADED_ASSET): PortalImageUploader =>
  fn(async () => ({ ok: true as const, assetId }))

/** A picture made in the browser, for a story to choose: flat colour, any size. */
export async function makeImageFile(
  width: number,
  height: number,
  name = 'terrace-evening.png',
  type = 'image/png',
): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('A canvas is needed to make a picture')
  context.fillStyle = '#3a6ea5'
  context.fillRect(0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (made) => (made ? resolve(made) : reject(new Error('The picture was not made'))),
      type,
    ),
  )
  return new File([blob], name, { type })
}

// ── The batch "Review & publish" ─────────────────────────────────────────────

const NOT_ANSWERABLE = { isPending: false, error: null, isSuccess: false, data: null }

/** What a live portal's review says when the look is the only thing waiting. */
export function readyReview(portalId: string, version = 4): PortalReview {
  return {
    portalId,
    publicationState: 'published',
    action: 'publish_changes',
    live: {
      version: version - 1,
      activatedAt: '2026-09-28T09:00:00.000Z',
      activatedBy: { userId: 'u-1', displayName: 'Elena Petrova' },
    },
    publishesAsVersion: version,
    nothingToPublish: false,
    reviewDigest: 'reviewed-digest',
    canPublish: true,
    changes: [
      {
        type: 'edit',
        kind: 'property_brand_profile',
        subject: { area: 'look', facet: null },
        propertyWide: true,
        actor: { userId: 'u-1', displayName: 'Elena Petrova' },
        occurredAt: '2026-10-01T09:00:00.000Z',
        previousText: null,
        newText: null,
        editCount: 2,
      },
    ],
    changesMayBeIncomplete: false,
    checks: [{ code: 'property_available', status: 'passed', locale: null, keys: [] }],
    checkCounts: { blocked: 0, warning: 0, passed: 1 },
    languages: [],
  }
}

/** A ready review whose draft also holds `count` edits that are not the look: links someone saved for later. */
export function editedReview(portalId: string, count: number, version = 4): PortalReview {
  const ready = readyReview(portalId, version)
  const links = Array.from({ length: count }, (_, index) => ({
    type: 'edit' as const,
    kind: 'portal_links' as const,
    subject: {
      area: 'link' as const,
      linkId: `link-${index}`,
      change: 'updated' as const,
    },
    propertyWide: false,
    actor: { userId: 'u-2', displayName: 'Marco Bianchi' },
    occurredAt: '2026-10-02T09:00:00.000Z',
    previousText: null,
    newText: null,
    editCount: 1,
  }))
  return { ...ready, changes: [...ready.changes, ...links] }
}

export const nothingNewReview = (portalId: string): PortalReview => ({
  ...readyReview(portalId),
  nothingToPublish: true,
  canPublish: false,
  changes: [],
})

export const blockedReview = (portalId: string): PortalReview => ({
  ...readyReview(portalId),
  canPublish: false,
  checks: [
    { code: 'responsible_manager', status: 'blocked', locale: null, keys: [] },
    { code: 'primary_text', status: 'blocked', locale: 'bg', keys: ['title'] },
  ],
  checkCounts: { blocked: 2, warning: 0, passed: 0 },
})

/** A reader that answers each portal from `reviews` (a portal not named is ready), or fails for an Error. */
export function reviewingPortals(
  reviews: Readonly<Record<string, PortalReview | Error>> = {},
): PortalReviewReader {
  return fn(async ({ data }: { data: { portalId: string } }) => {
    const answer = reviews[data.portalId] ?? readyReview(data.portalId)
    if (answer instanceof Error) throw answer
    return answer
  }) as unknown as PortalReviewReader
}

/** What a publish answers, or a promise that never settles (a request still in flight). */
type PublishAnswer = (
  ids: readonly string[],
) => PublishPortalsChangesResult | Promise<PublishPortalsChangesResult>

/** A request that is still in flight when the story is read. */
export const neverAnswered: PublishAnswer = () => new Promise(() => undefined)

/** What a publish says when every portal goes live as the next version. */
export const allPublished = (ids: readonly string[]): PublishPortalsChangesResult =>
  ids.map((portalId) => ({
    portalId,
    outcome: 'published' as const,
    snapshotId: `snap-${portalId}`,
    version: 4,
    configurationDigest: 'digest',
    activatedAt: new Date('2026-10-01T10:00:00.000Z'),
  }))

/** An action that records the request and answers with `answer` (or fails with an Error it is given). */
export function publishingPortals(
  answer: PublishAnswer | Error = allPublished,
): PublishPortalsAction {
  return Object.assign(
    fn(async (input: { data: { portals: { portalId: string }[] } }) => {
      if (answer instanceof Error) throw answer
      return answer(input.data.portals.map((portal) => portal.portalId))
    }),
    NOT_ANSWERABLE,
  ) as unknown as PublishPortalsAction
}

/** The page as the stories open it: an account admin at "Avela Resort". */
export const propertyLookPageArgs = (): PropertyLookPageProps => ({
  propertyId: 'prop-1',
  propertyName: 'Avela Resort',
  profile: AVELA_PROFILE,
  canEdit: true,
  rows: AVELA_PORTALS,
  getPortalPreview: previewReader(),
  getPortalReview: reviewingPortals(),
  publishPortals: publishingPortals(),
  canPublish: true,
  saveLook: savingLook(),
  saveLocales: savingLocales(),
  saveHero: savingHero(),
  saveLogo: savingLogo(),
  media: AVELA_MEDIA,
  photoDescriptions: { en: 'The colonnade pool at dusk' },
})
