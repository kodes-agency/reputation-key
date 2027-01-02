// The Property look page on a phone: no preview beside the form. It opens as a
// sheet, from the status bar or from a portal in the list.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../../.storybook/PageGutterDecorator'
import {
  PREVIEW_DRAFT,
  previewReader,
} from '#/components/features/portal/portal-preview/__fixtures__/portal-preview-fixtures'
import { PORTAL_LAYOUTS } from '#/contexts/portal/application/portal-management-contracts'
import { GUEST_FONT_STYLESHEET } from '#/shared/fonts/font-sets'
import { PropertyLookPage } from './property-look-page'
import { propertyLookPageArgs } from './property-look-page-fixtures'

const WAIT = { timeout: 5000 }
const PREVIEW_REGION = /Preview of the customer page/

const meta = {
  title: 'Portal/PropertyLook/PropertyLookPreviewSheet',
  component: PropertyLookPage,
  parameters: { layout: 'fullscreen' },
  globals: { viewport: { value: 'mobileStaff', isRotated: false } },
  decorators: [PageGutterDecorator, AuthedRouterDecorator],
  args: propertyLookPageArgs(),
} satisfies Meta<typeof PropertyLookPage>

export default meta
type Story = StoryObj<typeof meta>

/** The layout pictures draw the question once the portal's page has been read. */
async function pageRead(canvas: ReturnType<typeof within>) {
  const picker = canvas.getByRole('radiogroup', { name: 'Page layout' })
  await waitFor(
    () =>
      expect(within(picker).getAllByText('How was your experience?')).toHaveLength(
        PORTAL_LAYOUTS.length,
      ),
    WAIT,
  )
}

const openSheet = (canvasElement: HTMLElement) =>
  within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Preview' }, WAIT)

async function closeSheet(canvasElement: HTMLElement) {
  await userEvent.keyboard('{Escape}')
  const body = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull(), WAIT)
}

export const OpensFromTheStatusBar: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pageRead(canvas)
    expect(canvas.queryByRole('region', { name: PREVIEW_REGION })).toBeNull()
    // The layout pictures are set in the customer page's own fonts before any preview is
    // opened. Only the first story can tell: React keeps the stylesheet for the next ones.
    expect(
      document.head.querySelector(`link[href="${GUEST_FONT_STYLESHEET}"]`),
    ).not.toBeNull()

    const accent = canvas.getByLabelText('Accent')
    await userEvent.clear(accent)
    await userEvent.type(accent, '#C8A45A')
    const button = canvas.getByRole('button', { name: 'Preview' })
    await userEvent.click(button)
    const sheet = within(await openSheet(canvasElement))
    const phone = await sheet.findByRole('region', { name: PREVIEW_REGION }, WAIT)
    const page = phone.querySelector<HTMLElement>('.ih-root')
    expect(page?.style.getPropertyValue('--ih-accent').toUpperCase()).toBe('#C8A45A')
    await closeSheet(canvasElement)
    await waitFor(() => expect(button).toHaveFocus(), WAIT)

    await userEvent.click(canvas.getByRole('button', { name: 'Preview without a photo' }))
    const withoutPhoto = within(await openSheet(canvasElement))
    await expect(withoutPhoto.getByRole('radio', { name: 'Without photo' })).toBeChecked()
  },
}

/** On a phone the save bar runs edge to edge along the bottom of the screen. */
export const TheStatusBarSpansThePhone: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pageRead(canvas)
    const bar = canvas.getByRole('button', { name: 'Preview' }).closest('.sticky')
    if (!bar) throw new Error('the status bar is missing')
    const { left, right } = bar.getBoundingClientRect()
    expect([left, right]).toEqual([0, document.documentElement.clientWidth])
    expect(getComputedStyle(bar).bottom).toBe('0px')
  },
}

export const OpensFromAPortalInTheList: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pageRead(canvas)
    const row = canvas.getByRole('button', { name: /Pool bar/ })
    await userEvent.click(row)
    const sheet = within(await openSheet(canvasElement))
    await expect(
      await sheet.findByRole(
        'region',
        { name: 'Preview of the customer page: Pool bar, arrival' },
        WAIT,
      ),
    ).toBeVisible()
    await closeSheet(canvasElement)
    await waitFor(() => expect(row).toHaveFocus(), WAIT)
  },
}

const { en } = PREVIEW_DRAFT.experiences

/** A portal with no links: its page is shorter than the phone that shows it. */
export const AShortPageFillsThePhone: Story = {
  args: {
    getPortalPreview: previewReader({
      draft: {
        ...PREVIEW_DRAFT,
        experiences: en ? { en: { ...en, linktree: { enabled: false } } } : {},
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pageRead(canvas)
    await userEvent.click(canvas.getByRole('button', { name: 'Preview' }))
    const sheet = within(await openSheet(canvasElement))
    const phone = await sheet.findByRole('region', { name: PREVIEW_REGION }, WAIT)
    expect(phone.querySelector<HTMLElement>('.ih-root')?.offsetHeight).toBe(844)
  },
}
