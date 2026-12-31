// Whole Immersive Hub pages at page height, for the guest quality gate (round 4,
// slice 18). The gate loads each of these at 320, 375 and 768 px
// (`e2e/storybook-metrics/guest-immersive.metrics.ts`) and measures LCP and CLS
// on them in a production Storybook build (`guest-vitals.metrics.ts`). Axe runs
// on every story (`a11y.test = 'error'` in .storybook/preview.tsx).
//
// The public route does not render the v3 page until slice 19, so these are the
// real header, rating card, Linktree and footer composed the way the route will.
import type { Decorator, Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { GUEST_FONT_STYLESHEET } from '#/shared/fonts/font-sets'
import { deCopy } from '../language-packs/de'
import { enCopy } from '../language-packs/en'
import { STORY_HERO_PHOTO } from '#/components/features/guest/public-portal/immersive/__fixtures__/story-hero-photo'
import { GuestPageComposition } from './__fixtures__/guest-page-composition'
import { LINKTREE_LINKS_DE, LINKTREE_LINKS_NO_PHOTO } from './__fixtures__/linktree-links'

/** In the app the root links the guest fonts for this route; a story has no root. */
const GuestFonts: Decorator = (Story) => (
  <>
    <link rel="stylesheet" href={GUEST_FONT_STYLESHEET} />
    <Story />
  </>
)

const meta: Meta<typeof GuestPageComposition> = {
  title: 'Features/Guest/ImmersivePage',
  component: GuestPageComposition,
  decorators: [GuestFonts],
  parameters: { layout: 'fullscreen' },
}
export default meta

type Story = StoryObj<typeof GuestPageComposition>

/** The photo look: one eager, high-priority hero, then the page. */
export const WithPhoto: Story = {
  args: { withPhoto: true },
  play: async ({ canvasElement }) => {
    // Waits for the page: the quality gate also plays this story in a
    // production build, where the render is not flushed when the play starts.
    const hero = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLImageElement>('.ih-hero__image')
      if (found === null) throw new Error('the hero has not rendered')
      return found
    })
    expect(hero.getAttribute('fetchpriority')).toBe('high')
    expect(canvasElement.querySelector('main.ih-root')).not.toBeNull()
  },
}

/** The production default until uploads are allowed (G09): no image at all. */
export const WithoutPhoto: Story = {
  args: { withPhoto: false, links: LINKTREE_LINKS_NO_PHOTO },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole('heading', { level: 1 }),
    ).toBeVisible()
    expect(canvasElement.querySelectorAll('img')).toHaveLength(0)
  },
}

/** A guest who has not acknowledged the notice: the footer first paints as one row. */
export const FirstVisitNoticeAppearsAfterPaint: Story = {
  args: {
    withPhoto: false,
    links: LINKTREE_LINKS_NO_PHOTO,
    footerStart: 'swaps-after-paint',
  },
  play: async ({ canvasElement }) => {
    const notice = await waitFor(() =>
      within(canvasElement).getByRole('region', { name: enCopy.copy.visitNoticeLabel }),
    )
    expect(notice).toBeVisible()
  },
}

/** Long German compounds in the title, the rating card words, the tiles and the footer. */
export const GermanLongWords: Story = {
  args: {
    withPhoto: true,
    chrome: {
      locale: 'de',
      displayName: 'Donaudampfschifffahrtsgesellschaft Kapitän',
      title: 'Poolterrassenöffnungszeiten',
    },
    // The German pack, with its words swapped for the longest compounds a
    // property could plausibly choose, to prove the layout holds for them.
    pack: {
      ...deCopy,
      copy: {
        ...deCopy.copy,
        ratingTitle: 'Wie zufrieden waren Sie mit Ihrem Erlebnis?',
        ratingWord3: 'Zufriedenstellend',
        ratingWord4: 'Außergewöhnlich',
        ratingWord5: 'Ausgezeichnet',
        ratingScaleLow: 'Verbesserungsbedürftig',
        ratingScaleHigh: 'Hervorragend',
        ratingSend: 'Vertraulich weiterleiten',
      },
    },
    footerStart: 'notice',
    footerCopy: {
      privacyLink: 'Datenschutzerklärung',
      madeWith: deCopy.copy.footerMadeWith,
      acknowledge: deCopy.copy.visitNoticeAcknowledge,
    },
    links: LINKTREE_LINKS_DE,
    linktreeTitle: 'Wellnessbereichsöffnungszeiten',
  },
  play: async ({ canvasElement }) => {
    expect(await within(canvasElement).findByText(/Donaudampf/u)).toBeVisible()
  },
}

const newLayout = {
  withPhoto: true,
  footerStart: 'notice',
  linktreeTitle: '',
} as const

function storyLink(label: string, iconKey: string, imageUrl: string | null = null) {
  return { id: iconKey, iconKey, imageUrl, label, line: null, fallbackFrom: null }
}

export const Heritage: Story = {
  args: {
    ...newLayout,
    presentation: { layout: 'heritage', ratingQuestion: 'stay' },
    colours: { fieldColour: '#0c3331', accentColour: '#f3d099' },
    links: [
      storyLink('Guest directory', 'concierge-bell'),
      storyLink('Directions', 'map-pin'),
    ],
    chrome: { displayName: 'Harbour House', title: 'Hotel', wordmark: null },
  },
}

export const Poster: Story = {
  args: {
    ...newLayout,
    presentation: { layout: 'poster', ratingQuestion: 'visit' },
    colours: { fieldColour: '#0a2e79', accentColour: '#b3250b' },
    links: [storyLink('See the menu', 'coffee'), storyLink('Book a table', 'calendar')],
    chrome: { displayName: 'Hôtel Étoile', title: 'Dining Room', wordmark: null },
  },
}

export const Studio: Story = {
  args: {
    ...newLayout,
    presentation: { layout: 'studio', ratingQuestion: 'appointment' },
    colours: { fieldColour: '#221b14', accentColour: '#394936' },
    links: [
      storyLink('Book your next visit', 'calendar', STORY_HERO_PHOTO.url),
      storyLink('Services and prices', 'book-open'),
    ],
    chrome: { displayName: 'Juniper', title: 'Hair Studio', wordmark: null },
  },
}

export const HeritageWithoutCover: Story = {
  args: { ...Heritage.args, withPhoto: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const radios = await canvas.findAllByRole('radio')
    expect(radios).toHaveLength(5)
    expect(canvasElement.querySelector('.ih-cover--field')).toBeVisible()
    for (const radio of radios) {
      const target = radio.closest('label')
      if (!target) throw new Error('missing star target')
      expect(target.getBoundingClientRect().width).toBeGreaterThanOrEqual(54)
      expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(54)
      await userEvent.click(target)
      expect(radio).toBeChecked()
      expect(canvas.getByRole('button', { name: enCopy.copy.ratingSend })).toBeVisible()
      expect(canvas.queryByText(enCopy.copy.ratingThanks)).not.toBeInTheDocument()
    }
  },
}

export const PosterAfterRating: Story = {
  args: { ...Poster.args, state: { kind: 'rated', rating: 2 } },
}

export const PosterAfterFiveStars: Story = {
  args: { ...Poster.args, state: { kind: 'rated', rating: 5 } },
}

export const HeritageWithLogo: Story = {
  args: {
    ...Heritage.args,
    chrome: {
      displayName: 'Avela Resort',
      title: 'Welcome to our rooftop restaurant and garden bar',
      withLogo: true,
    },
  },
}

export const PosterWithLogo: Story = {
  args: {
    ...Poster.args,
    chrome: { displayName: 'Avela Resort', title: 'Dining Room', withLogo: true },
  },
}

export const HeritageDirectGoogle: Story = {
  args: { ...Heritage.args, state: { kind: 'direct' } },
}

export const HeritageAfterRating: Story = {
  args: { ...Heritage.args, state: { kind: 'rated', rating: 2 } },
}

export const HeritageGoogleUnavailable: Story = {
  args: { ...Heritage.args, state: { kind: 'googleUnavailable' } },
}

// Near the lightest accepted page colour. The long Heritage welcome line
// reaches the fading edge of the shade on a landscape phone.
const lightField = { fieldColour: '#4F4F4F', accentColour: '#EAD6A8' }
const lightFieldGreen = { ...lightField, accentColour: '#00DF00' }
const rated = { kind: 'rated', rating: 4 } as const
const startedOver = { kind: 'started-over' } as const
const googleFailed = { kind: 'google-failed' } as const

export const HeritageGoogleFailed: Story = {
  args: { ...Heritage.args, colours: lightField, state: googleFailed },
}

export const PosterGoogleFailed: Story = {
  args: { ...Poster.args, colours: lightFieldGreen, state: googleFailed },
}

export const StudioGoogleFailed: Story = {
  args: {
    ...Studio.args,
    colours: { fieldColour: '#15110D', accentColour: '#EF4444' },
    state: googleFailed,
  },
}

export const HeritageLightFieldAfterRating: Story = {
  args: { ...HeritageWithLogo.args, colours: lightField, state: rated },
}

export const HeritageLightFieldAfterStartOver: Story = {
  args: { ...HeritageWithLogo.args, colours: lightFieldGreen, state: startedOver },
}

export const PosterLightFieldAfterRating: Story = {
  args: { ...Poster.args, colours: lightField, state: rated },
}

export const PosterLightFieldAfterStartOver: Story = {
  args: { ...Poster.args, colours: lightField, state: startedOver },
}

export const StudioLightFieldAfterRating: Story = {
  // This accent just meets 4.5:1 against the field itself, before the photo.
  args: {
    ...Studio.args,
    colours: lightFieldGreen,
    state: rated,
  },
}

export const StudioDarkFieldAfterRating: Story = {
  args: {
    ...Studio.args,
    colours: { fieldColour: '#000000', accentColour: '#EB0000' },
    state: rated,
  },
}

export const StudioLightFieldAfterStartOver: Story = {
  args: { ...Studio.args, colours: lightField, state: startedOver },
}

// With one language and no brand mark, only the privacy link occupies the header.
const singleLanguagePoster = {
  ...Poster.args,
  chrome: { ...Poster.args?.chrome, locales: ['en'] },
} as const

export const PosterAfterRemoval: Story = {
  args: { ...singleLanguagePoster, withPhoto: false, state: { kind: 'removed' } },
}

export const PosterRatingsUnavailable: Story = {
  args: { ...singleLanguagePoster, state: { kind: 'unavailable' } },
}

// Brand text and a longer property name can reach the brightest part of a cover.
const brandedNotice = {
  chrome: { displayName: 'Avela Resort', title: 'Pool & Terrace', wordmark: 'Avela' },
  state: { kind: 'unavailable' },
} as const

export const StudioRatingsUnavailable: Story = {
  args: { ...Studio.args, ...brandedNotice },
}

export const HeritageRatingsUnavailable: Story = {
  args: { ...Heritage.args, ...brandedNotice },
}

export const StudioAfterRemoval: Story = {
  args: { ...Studio.args, state: { kind: 'removed' } },
}

export const StudioLongNames: Story = {
  args: {
    ...Studio.args,
    withPhoto: false,
    chrome: { ...GermanLongWords.args?.chrome, wordmark: null },
    pack: deCopy,
    links: LINKTREE_LINKS_DE,
  },
}

export const WithPhotoLoading: Story = { args: { ...WithPhoto.args, check: 'loading' } }
export const WithPhotoRetry: Story = { args: { ...WithPhoto.args, check: 'retry' } }
export const HeritageLoading: Story = { args: { ...Heritage.args, check: 'loading' } }
export const HeritageRetry: Story = { args: { ...Heritage.args, check: 'retry' } }
export const PosterLoading: Story = { args: { ...Poster.args, check: 'loading' } }
export const PosterRetry: Story = { args: { ...Poster.args, check: 'retry' } }
export const StudioLoading: Story = { args: { ...Studio.args, check: 'loading' } }
export const StudioRetry: Story = { args: { ...Studio.args, check: 'retry' } }
