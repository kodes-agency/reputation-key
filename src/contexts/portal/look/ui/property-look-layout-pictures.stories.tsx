// The small layout pictures on the Property look page: the line above the page
// is never cut through, and a word is never split to fit them.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../../.storybook/PageGutterDecorator'
import {
  PREVIEW_DRAFT,
  previewReader,
} from '#/components/features/portal/portal-preview/__fixtures__/portal-preview-fixtures'
import { PORTAL_LAYOUTS } from '#/contexts/portal/application/portal-management-contracts'
import { PropertyLookPage } from './property-look-page'
import { AVELA_PROFILE, propertyLookPageArgs } from './property-look-page-fixtures'

const WAIT = { timeout: 5000 }

const meta = {
  title: 'Portal/PropertyLook/PropertyLookLayoutPictures',
  component: PropertyLookPage,
  parameters: { layout: 'fullscreen' },
  decorators: [PageGutterDecorator, AuthedRouterDecorator],
  args: propertyLookPageArgs(),
} satisfies Meta<typeof PropertyLookPage>

export default meta
type Story = StoryObj<typeof meta>

/** Where the small line of each layout picture stands, once all three are drawn. */
async function kickersInPictures(canvasElement: HTMLElement) {
  const picker = within(canvasElement).getByRole('radiogroup', { name: 'Page layout' })
  const pictures = await waitFor(() => {
    const drawn = [...picker.querySelectorAll<HTMLElement>('[inert]')].filter((box) =>
      box.querySelector('.ih-title__kicker'),
    )
    expect(drawn).toHaveLength(PORTAL_LAYOUTS.length)
    return drawn
  }, WAIT)
  await document.fonts.ready
  return pictures.map((picture) => {
    const question = picture.querySelector('.ih-card-title')
    const kicker = picture.querySelector('.ih-title__kicker')
    if (!question || !kicker) throw new Error('the picture is missing its words')
    expect(getComputedStyle(question).hyphens).toBe('manual')
    const frame = picture.getBoundingClientRect()
    const line = kicker.getBoundingClientRect()
    return {
      isWhole: line.top >= frame.top && line.bottom <= frame.bottom,
      isOutside: line.bottom <= frame.top || line.top >= frame.bottom,
    }
  })
}

export const NameWithAWordmark: Story = {
  play: async ({ canvasElement }) => {
    for (const { isWhole, isOutside } of await kickersInPictures(canvasElement)) {
      expect(isWhole || isOutside).toBe(true)
    }
    const phone = await within(canvasElement).findByRole(
      'region',
      { name: /Preview of the customer page/ },
      WAIT,
    )
    const page = phone.querySelector<HTMLElement>('.ih-root')
    expect(page && getComputedStyle(page).hyphens).toBe('auto')
  },
}

const { en } = PREVIEW_DRAFT.experiences

/** A longer name with no wordmark: every picture shows the line above it. */
export const NameWithoutAWordmark: Story = {
  args: {
    profile: { ...AVELA_PROFILE, displayName: 'Hotel Ambiance', wordmark: null },
    getPortalPreview: previewReader({
      draft: {
        ...PREVIEW_DRAFT,
        experiences: en
          ? {
              en: {
                ...en,
                brand: { ...en.brand, displayName: 'Hotel Ambiance', wordmark: null },
                content: {
                  ...en.content,
                  title: { value: 'Reception', fallbackFrom: null },
                },
              },
            }
          : {},
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const kickers = await kickersInPictures(canvasElement)
    expect(kickers.map((kicker) => kicker.isWhole)).toEqual([true, true, true])
  },
}
