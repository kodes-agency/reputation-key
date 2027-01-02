// fallow-ignore-file code-duplication
// Review & publish (board A9): what guests will see change, the checks, the
// languages and the 1 star and 5 star pages side by side, with the footer that
// publishes. The review includes the exact draft shown in the phones.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../../.storybook/AuthedRouterDecorator'
import {
  PREVIEW_DRAFT,
  PREVIEW_DRAFT_ONE_LANGUAGE,
  previewDraftWithPresentation,
} from '../../../../../components/features/portal/portal-preview/__fixtures__/portal-preview-fixtures'
import {
  REVIEW_ALL_CLEAR,
  REVIEW_BLOCKED,
  REVIEW_FIRST_PUBLICATION,
  REVIEW_LIVE_WITH_CHANGES,
  REVIEW_NOTHING_TO_PUBLISH,
  REVIEW_PEOPLE,
  REVIEW_PORTAL,
  REVIEW_PROPERTY_ID,
} from './__fixtures__/portal-review-fixtures'
import { PortalReviewPage } from './portal-review-page'
import type { ReviewRead } from '#/components/features/portal/portal-review/use-review-preview'

/** The four languages of board 05; the German and Spanish pages reuse the English one. */
const FOUR_LANGUAGES = {
  ...PREVIEW_DRAFT,
  locales: ['en', 'bg', 'es', 'de'],
  experiences: {
    ...PREVIEW_DRAFT.experiences,
    es: PREVIEW_DRAFT.experiences.en,
    de: PREVIEW_DRAFT.experiences.en,
  },
} satisfies typeof PREVIEW_DRAFT

function reviewRead(
  review: ReviewRead['data'],
  preview: typeof PREVIEW_DRAFT = FOUR_LANGUAGES,
): ReviewRead {
  return {
    data: { ...review, draftPreview: { status: 'ready', preview } },
    fetchStatus: 'idle',
    isError: false,
    refetch: fn(),
  }
}

const meta = {
  title: 'Portal/PortalReviewPage',
  component: PortalReviewPage,
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
  args: {
    propertyId: REVIEW_PROPERTY_ID,
    portal: REVIEW_PORTAL,
    read: reviewRead(REVIEW_LIVE_WITH_CHANGES),
    timeZone: 'Europe/Sofia',
    viewerId: 'u-me',
    fixPeople: REVIEW_PEOPLE,
    tab: 'page',
    onPublish: fn(),
    isPublishing: false,
  },
} satisfies Meta<typeof PortalReviewPage>

export default meta
type Story = StoryObj<typeof meta>

const WAIT = { timeout: 5000 }

const middleOf = ({ top, height }: DOMRect): number => top + height / 2

const pagePhone = (canvas: ReturnType<typeof within>, rating: string) =>
  canvas.findByRole(
    'region',
    { name: (name: string) => name.startsWith(`Page after ${rating}`) },
    WAIT,
  )

/** Board 05: the changes, the warning, the languages, and the pair under one Google card. */
export const LiveWithChanges: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('heading', { level: 2, name: /Changes customers will see/ }),
    ).toHaveTextContent('2')
    await expect(
      canvas.getByRole('button', {
        name: 'Show on the page: Customer links · renamed ‘Dinner menu’ to ‘Olive Terrace menu’',
      }),
    ).toBeVisible()
    // Who made it, and when, under the change.
    await expect(canvas.getByText(/^Georgi Ivanov ·/)).toBeVisible()
    // The warning names the label and says publishing can go on.
    await expect(canvas.getByText(/· 1 label missing\./)).toBeVisible()
    await expect(canvas.getByText(/^German customers see /)).toBeVisible()
    await expect(canvas.getByText('You can publish without it.')).toBeVisible()
    await expect(canvas.getByText('Who can fix: you or Georgi Ivanov')).toBeVisible()
    // No AI translate control on the warning (owner decision 3).
    await expect(canvas.queryByRole('button', { name: /translate|\bAI\b/i })).toBeNull()
    await expect(canvas.queryByRole('link', { name: /translate|\bAI\b/i })).toBeNull()
    await expect(canvas.getByText(/7 checks passed/)).toBeVisible()
    // Every language, with its own coverage.
    await expect(canvas.getByText('13 of 14 · 1 missing')).toBeVisible()
    await expect(canvas.getByText('2 AI drafts not checked')).toBeVisible()
    // The footer.
    await expect(canvas.queryByText(/Publishes as version/)).toBeNull()
    await expect(canvas.getByText('Printed codes keep working')).toBeVisible()
    await pagePhone(canvas, '1★ Poor')
    await expect(canvas.getByRole('button', { name: 'Publish changes' })).toBeEnabled()
    await expect(canvas.getByRole('link', { name: 'Back to editing' })).toBeVisible()
  },
}

/**
 * Below `lg` the page is one column read top to bottom, so what guests will see
 * comes before the footer that publishes, and the footer is pinned across the
 * whole page rather than inside the lists.
 */
export const PreviewComesBeforePublish: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const phones = canvas.getByRole('region', { name: 'What customers will see' })
    const publish = canvas.getByRole('button', { name: 'Publish changes' })
    await expect(
      phones.compareDocumentPosition(publish) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const footer = publish.closest('footer')
    await expect(footer?.parentElement).toBe(phones.closest('aside')?.parentElement)
  },
}

/** 1★ and 5★ draw the same Google card; only the low rating is offered the private note. */
export const OneStarAndFiveStarPair: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole(
        'heading',
        { name: 'Every customer gets the same Google card' },
        WAIT,
      ),
    ).toBeVisible()
    const low = within(await pagePhone(canvas, '1★ Poor'))
    const high = within(await pagePhone(canvas, '5★ Excellent'))
    await expect(low.getByText('Share your experience on Google')).toBeVisible()
    await expect(high.getByText('Share your experience on Google')).toBeVisible()
    await expect(low.getByRole('button', { name: 'Report the issue' })).toBeVisible()
    await expect(high.queryByRole('button', { name: 'Report the issue' })).toBeNull()
  },
}

export const GoogleFirstOnHold: Story = {
  args: {
    read: reviewRead(
      {
        ...REVIEW_BLOCKED,
        checks: REVIEW_BLOCKED.checks.map((check) => ({
          ...check,
          status: check.code === 'google_destination' ? 'blocked' : 'passed',
        })),
      },
      { ...PREVIEW_DRAFT, skipPrivateRating: true, googleReviewAvailable: false },
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const rating of ['1★ Poor', '5★ Excellent']) {
      const page = within(await pagePhone(canvas, rating))
      await expect(
        page.getByText('Google can’t be opened from here right now'),
      ).toBeVisible()
      await expect(page.queryByText('Continue to Google')).toBeNull()
    }
    await userEvent.click(canvas.getByRole('button', { name: /See every customer view/ }))
    await expect(canvas.getByRole('button', { name: 'Arrival' })).toBeVisible()
  },
}

/** "Show" brings a change's language into the phones. */
export const ShowSwitchesLanguage: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pagePhone(canvas, '1★ Poor')
    await userEvent.click(
      canvas.getByRole('button', {
        name: /Show on the page: Welcome · reworded the Spanish/,
      }),
    )
    await waitFor(
      () => expect(canvas.getByRole('radio', { name: /ES/ })).toBeChecked(),
      WAIT,
    )
    await expect(
      canvas.getByRole('button', { name: /Show on the page: Welcome/ }),
    ).toHaveAttribute('aria-pressed', 'true')
  },
}

/** The publish button hands the decision to the route. */
export const PublishChanges: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await pagePhone(canvas, '1★ Poor')
    await userEvent.click(canvas.getByRole('button', { name: 'Publish changes' }))
    await expect(args.onPublish).toHaveBeenCalledTimes(1)
  },
}

export const Publishing: Story = {
  args: { isPublishing: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('button', { name: 'Publishing…' }),
    ).toBeDisabled()
  },
}

/** A blocked check says what to do, who can do it and where; the button waits. */
export const BlockedByAMissingCode: Story = {
  args: { read: reviewRead(REVIEW_BLOCKED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('No working code')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open Share' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Publish changes' })).toBeDisabled()
    await expect(canvas.getByText('Fix 1 thing first')).toBeVisible()
  },
}

export const MissingPhotoDescription: Story = {
  args: {
    read: reviewRead({
      ...REVIEW_ALL_CLEAR,
      checks: [
        { code: 'copied_text', status: 'warning', locale: 'de', keys: ['heroAlt'] },
        ...REVIEW_ALL_CLEAR.checks,
      ],
      checkCounts: { ...REVIEW_ALL_CLEAR.checkCounts, warning: 1 },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('An account admin can fix this')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open Appearance' })).toHaveAttribute(
      'href',
      `/properties/${REVIEW_PROPERTY_ID}/portals/${REVIEW_PORTAL.id}?tab=page&section=look`,
    )
    await expect(canvas.queryByRole('link', { name: 'Open Languages' })).toBeNull()
    await pagePhone(canvas, '1★ Poor')
    await expect(canvas.getByRole('button', { name: 'Publish changes' })).toBeEnabled()
  },
}

/** On a phone the warning keeps its width: the button to the fix stands under its words. */
export const WarningOnAPhone: Story = {
  args: MissingPhotoDescription.args,
  globals: { viewport: { value: 'mobileStaff', isRotated: false } },
  play: async ({ canvasElement }) => {
    await expect(window.innerWidth).toBe(390)
    const canvas = within(canvasElement)
    const words = canvas
      .getByText(/^You can still publish/)
      .parentElement!.getBoundingClientRect()
    const fix = canvas.getByRole('link', { name: 'Open Appearance' })
    await expect(words.width).toBeGreaterThanOrEqual(260)
    await expect(fix.getBoundingClientRect().top).toBeGreaterThan(words.bottom)
    await expect(Math.abs(fix.getBoundingClientRect().left - words.left)).toBeLessThan(1)
  },
}

/** The two actions of the footer are one group: when its text takes the row, both move. */
export const FooterActionsStayTogether: Story = {
  globals: { viewport: { value: 'desktopManager', isRotated: false } },
  play: async ({ canvasElement }) => {
    await expect(window.innerWidth).toBe(1440)
    const canvas = within(canvasElement)
    const back = canvas.getByRole('link', { name: 'Back to editing' })
    const publish = canvas.getByRole('button', { name: 'Publish changes' })
    await expect(
      Math.abs(
        middleOf(back.getBoundingClientRect()) -
          middleOf(publish.getBoundingClientRect()),
      ),
    ).toBeLessThan(2)
  },
}

/** Nothing waits: the footer says which version is live, and the way back is the action. */
export const NothingToPublish: Story = {
  args: { read: reviewRead(REVIEW_NOTHING_TO_PUBLISH) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Nothing has changed since version 5.')).toBeVisible()
    await expect(canvas.getByText('Version 5 is live · nothing waiting')).toBeVisible()
    // No version to be, no promise about printed codes, no button that cannot be used.
    await expect(canvas.queryByText(/Publishes as version/)).toBeNull()
    await expect(canvas.queryByText('Printed codes keep working')).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Publish changes' })).toBeNull()
    const back = canvas.getAllByRole('link', { name: 'Back to editing' })
    await expect(back).toHaveLength(1)
    await expect(back[0]).toHaveAttribute('data-slot', 'button')
    await expect(back[0]).not.toHaveAttribute('aria-current')
  },
}

/** A portal that is not live has no change list; publishing makes it public. */
export const FirstPublication: Story = {
  args: {
    read: reviewRead(REVIEW_FIRST_PUBLICATION),
    portal: { ...REVIEW_PORTAL, publicationState: 'draft' },
  },
  // Under `lg` the preview is below the lists, and a button brings it up.
  parameters: { viewport: { defaultViewport: 'tablet' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('heading', { level: 2, name: 'What customers will see' }),
    ).toBeVisible()
    // Words that hold at every width: the preview is beside the lists or under them.
    await expect(
      canvas.getByText(/Publishing opens the customer page in the preview/),
    ).toBeVisible()
    await expect(canvas.queryByText(/on the right/)).toBeNull()
    await expect(
      canvas.getByRole('button', { name: 'See the customer page' }),
    ).toBeVisible()
    await expect(canvas.queryByText(/Publishes as version/)).toBeNull()
    await expect(canvas.getByText('Printed codes start working')).toBeVisible()
    await pagePhone(canvas, '1★ Poor')
    await expect(canvas.getByRole('button', { name: 'Publish portal' })).toBeEnabled()
    // A page that is not live offers nothing to turn off.
    await expect(
      canvas.queryByRole('button', { name: /disable public page/i }),
    ).toBeNull()
  },
}

export const OmittedGuestLink: Story = {
  args: {
    read: reviewRead({
      ...REVIEW_FIRST_PUBLICATION,
      checks: [
        {
          code: 'omitted_links',
          status: 'warning',
          locale: null,
          keys: [],
          omittedLabels: ['Pool menu'],
        },
        ...REVIEW_FIRST_PUBLICATION.checks,
      ],
      checkCounts: { ...REVIEW_FIRST_PUBLICATION.checkCounts, warning: 1 },
    }),
    portal: { ...REVIEW_PORTAL, publicationState: 'draft' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/^Change the address in Customer links, then publish/),
    ).toBeVisible()
    await expect(canvas.getByText('Who can fix: you or Georgi Ivanov')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open Customer links' })).toBeVisible()
    await pagePhone(canvas, '1★ Poor')
    await expect(canvas.getByRole('button', { name: 'Publish portal' })).toBeEnabled()
  },
}

/** Taking a live page down is not a step of publishing: the review offers no "Disable public page". */
export const LiveOffersNoDisable: Story = {
  args: { read: reviewRead(REVIEW_ALL_CLEAR) },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole('button', { name: /disable public page/i }),
    ).toBeNull()
  },
}

/** Passed checks fold into one line that opens to the list. */
export const PassedChecksOpen: Story = {
  args: { read: reviewRead(REVIEW_ALL_CLEAR) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByText('The address works')).toBeNull()
    const toggle = canvas.getByRole('button', { name: 'Show passed checks' })
    await userEvent.click(toggle)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(canvas.getByText('The address works')).toBeVisible()
  },
}

/** "Try the page" swaps the pair for one phone that answers clicks and records nothing. */
export const TryAsGuest: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pagePhone(canvas, '1★ Poor')
    await userEvent.click(canvas.getByRole('button', { name: 'Try the page' }))
    await expect(
      await canvas.findByRole('region', { name: 'Customer page you can try' }, WAIT),
    ).toBeVisible()
    await expect(canvas.getByText(/Nothing is saved or counted/)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Stop trying' }))
    await pagePhone(canvas, '1★ Poor')
  },
}

/** Choosing a state under "See every customer view" shows that one page. */
export const EveryGuestState: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pagePhone(canvas, '1★ Poor')
    await userEvent.click(canvas.getByRole('button', { name: /See every customer view/ }))
    await userEvent.click(
      await canvas.findByRole('button', { name: 'After the private note is sent' }, WAIT),
    )
    await expect(
      await canvas.findByText('Draft · Done · English', undefined, WAIT),
    ).toBeVisible()
    await userEvent.click(
      canvas.getByRole('button', { name: /Back to the 1★ and 5★ pair/ }),
    )
    await pagePhone(canvas, '5★ Excellent')
  },
}

/** One language: no switch, as the guest page shows no chip. */
export const OneLanguage: Story = {
  args: {
    read: reviewRead(
      { ...REVIEW_ALL_CLEAR, languages: REVIEW_ALL_CLEAR.languages.slice(0, 1) },
      PREVIEW_DRAFT_ONE_LANGUAGE,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pagePhone(canvas, '1★ Poor')
    await expect(
      canvas.queryByRole('radiogroup', { name: 'Preview language' }),
    ).toBeNull()
  },
}

export const RefreshingReview: Story = {
  args: { read: { ...reviewRead(REVIEW_LIVE_WITH_CHANGES), fetchStatus: 'fetching' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Publish changes' })).toBeDisabled()
    await expect(canvas.queryByRole('region', { name: /Page after/ })).toBeNull()
  },
}

export const PreviewFailure: Story = {
  args: { read: { ...reviewRead(REVIEW_LIVE_WITH_CHANGES), isError: true } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('The preview couldn’t be loaded.', undefined, WAIT),
    ).toBeVisible()
    // The lists beside it are unaffected.
    await expect(canvas.getByText('Printed codes keep working')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Publish changes' })).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await expect(args.read.refetch).toHaveBeenCalledTimes(1)
  },
}

const poster = { layout: 'poster', ratingQuestion: 'visit' } as const
export const CompareLayoutAndQuestion: Story = {
  parameters: { theme: 'light' },
  args: {
    read: reviewRead(
      {
        ...REVIEW_LIVE_WITH_CHANGES,
        presentation: {
          live: { layout: 'heritage', ratingQuestion: 'stay' },
          draft: poster,
        },
      },
      previewDraftWithPresentation(poster),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Layout', { selector: 'dt' })).toBeVisible()
    await expect(canvas.getByText('Rating question', { selector: 'dt' })).toBeVisible()
    await expect(canvas.getByText(/Poster/, { selector: 'dd' })).toHaveTextContent(
      'Draft · Poster',
    )
    await expect(
      canvas.getByText(/How was your stay/, { selector: 'dd' }),
    ).toHaveTextContent('Live · How was your stay?')
  },
}

/** A changed look shows the old and the new value, each color with a sample of it. */
export const CompareLook: Story = {
  args: {
    read: reviewRead({
      ...REVIEW_LIVE_WITH_CHANGES,
      look: {
        accentColour: { live: '#2563EB', draft: '#EAD6A8' },
        wordmark: { live: 'AVELA', draft: 'AVELA RESORT' },
        photo: 'replaced',
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const changes = within(
      within(canvasElement).getByRole('region', { name: /^Changes customers will see/ }),
    )
    for (const term of ['Accent color', 'Short name at the top', 'Photo']) {
      await expect(changes.getByText(term, { selector: 'dt' })).toBeVisible()
    }
    const live = changes.getByText(/#2563EB/, { selector: 'dd' })
    const draft = changes.getByText(/#EAD6A8/, { selector: 'dd' })
    await expect(live).toHaveTextContent('Live · #2563EB')
    await expect(draft).toHaveTextContent('Draft · #EAD6A8')
    await expect(live.querySelector('[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: 'rgb(37, 99, 235)',
    })
    await expect(draft.querySelector('[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: 'rgb(234, 214, 168)',
    })
    await expect(changes.getByText(/AVELA RESORT/, { selector: 'dd' })).toHaveTextContent(
      'Draft · AVELA RESORT',
    )
    await expect(changes.getByText('Replaced', { selector: 'dd' })).toBeVisible()
  },
}
