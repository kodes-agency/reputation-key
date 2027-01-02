import type { Meta, StoryObj } from '@storybook/react-vite'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { ToasterDecorator } from '../../../../../.storybook/ToasterDecorator'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { PortalPresentationInput } from '../property-look.contracts'
import {
  LookInTheEditor,
  lookEditorOptions,
} from './__fixtures__/portal-look-story-editor'
import {
  FOLLOWS_EVERYTHING,
  PROPERTY_ID,
  PORTAL_ID,
} from './__fixtures__/portal-look-story-data'

const WAIT = { timeout: 5000 }
const TARGET = { propertyId: PROPERTY_ID, portalId: PORTAL_ID } as const

const meta = {
  ...lookEditorOptions,
  parameters: { ...lookEditorOptions.parameters, theme: 'light' },
  decorators: [...lookEditorOptions.decorators, ToasterDecorator, AuthedRouterDecorator],
  title: 'Portal/PortalEditor/Presentation',
  component: LookInTheEditor,
} satisfies Meta<typeof LookInTheEditor>
export default meta
type Story = StoryObj<typeof meta>

const layoutRegion = (canvas: HTMLElement) =>
  within(canvas).getByRole('region', { name: 'Layout' })
const phone = (canvas: HTMLElement) =>
  within(canvas).getByRole('complementary', { name: 'Live preview' })

const poster = {
  ...FOLLOWS_EVERYTHING,
  guestLayout: 'poster',
  sources: { ...FOLLOWS_EVERYTHING.sources, layout: 'portal' },
} as const

export const OwnLayout: Story = {
  args: { look: poster },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      const layout = within(layoutRegion(canvasElement))
      await expect(layout.getByRole('radio', { name: 'Own layout' })).toBeChecked()
      await expect(layout.getByRole('radio', { name: 'Poster' })).toBeChecked()
    }, WAIT)
    await waitFor(
      () =>
        expect(
          phone(canvasElement).querySelector('[data-ih-layout="poster"]'),
        ).toBeVisible(),
      WAIT,
    )
  },
}

export const PinAndFollowLayout: Story = {
  args: { onWrite: fn() },
  play: async ({ canvasElement, args }) => {
    const layout = within(await waitFor(() => layoutRegion(canvasElement), WAIT))
    await userEvent.click(layout.getByRole('radio', { name: 'Own layout' }))
    await userEvent.click(layout.getByRole('radio', { name: 'Studio' }))
    await waitFor(
      () =>
        expect(
          phone(canvasElement).querySelector('[data-ih-layout="studio"]'),
        ).toBeVisible(),
      WAIT,
    )
    await waitFor(
      () =>
        expect(args.onWrite).toHaveBeenLastCalledWith({
          ...TARGET,
          change: { group: 'layout', value: 'studio' },
        }),
      WAIT,
    )
    await userEvent.click(layout.getByRole('radio', { name: 'Follow property' }))
    await waitFor(
      () =>
        expect(args.onWrite).toHaveBeenLastCalledWith({
          ...TARGET,
          change: { group: 'layout', value: null },
        }),
      WAIT,
    )
    await expect(layout.queryByRole('radio', { name: 'Studio' })).toBeNull()
    await waitFor(
      () => expect(phone(canvasElement).querySelector('[data-ih-layout]')).toBeNull(),
      WAIT,
    )
  },
}

const withQuestion = {
  ...FOLLOWS_EVERYTHING,
  guestLayout: 'heritage',
  ratingQuestion: 'visit',
  sources: { ...FOLLOWS_EVERYTHING.sources, layout: 'portal', question: 'portal' },
} as const

export const RatingFirst: Story = {
  args: { section: 'rating', look: withQuestion },
  play: async ({ canvasElement }) => {
    const field = await within(canvasElement).findByRole(
      'combobox',
      { name: 'Question on the page' },
      WAIT,
    )
    await expect(field).not.toHaveAccessibleDescription(/Heritage layout/)
  },
}

export const GoogleFirst: Story = {
  args: { section: 'rating', look: withQuestion, onWrite: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('combobox', { name: 'Question on the page' }, WAIT)
    await userEvent.click(
      canvas.getByRole('radio', { name: 'Go straight to the Google button' }),
    )
    await expect(
      canvas.queryByRole('combobox', { name: 'Question on the page' }),
    ).toBeNull()
    await expect(
      canvas.getByRole('radio', { name: 'Go straight to the Google button' }),
    ).toBeChecked()
    await expect(canvas.getByText('Private feedback will be unavailable.')).toBeVisible()
    await waitFor(async () => {
      await expect(phone(canvasElement)).toHaveTextContent('Continue to Google')
      await expect(phone(canvasElement)).not.toHaveTextContent('How was your visit?')
      await expect(canvas.queryByText('Unsaved')).toBeNull()
    }, WAIT)
  },
}

export const OwnQuestion: Story = {
  args: { section: 'rating', onWrite: fn() },
  play: async ({ canvasElement, args }) => {
    const field = await within(canvasElement).findByRole(
      'combobox',
      { name: 'Question on the page' },
      WAIT,
    )
    await expect(field).toHaveAccessibleDescription(
      /customers will see the Heritage layout when you publish/,
    )
    await userEvent.click(field)
    await userEvent.click(
      await within(document.body).findByRole('option', { name: 'How was your visit?' }),
    )
    await waitFor(
      () =>
        expect(args.onWrite).toHaveBeenCalledWith({
          ...TARGET,
          change: { group: 'question', value: 'visit' },
        }),
      WAIT,
    )
    await waitFor(
      () => expect(phone(canvasElement)).toHaveTextContent('How was your visit?'),
      WAIT,
    )
    await expect(
      phone(canvasElement).querySelector('[data-ih-layout="heritage"]'),
    ).toBeVisible()
    await userEvent.click(field)
    await userEvent.click(
      await within(document.body).findByRole('option', { name: 'Same as the property' }),
    )
    await waitFor(
      () =>
        expect(args.onWrite).toHaveBeenLastCalledWith({
          ...TARGET,
          change: { group: 'question', value: null },
        }),
      WAIT,
    )
  },
}

async function refreshPortal(canvas: HTMLElement, onWrite: (input: unknown) => void) {
  await userEvent.click(within(canvas).getByRole('button', { name: 'Refresh portal' }))
  await expect(onWrite).not.toHaveBeenCalled()
}

async function expectOneSave(
  canvas: HTMLElement,
  onWrite: (input: unknown) => void,
  change: PortalPresentationInput['change'],
) {
  await waitFor(() => expect(onWrite).toHaveBeenCalledWith({ ...TARGET, change }), WAIT)
  await waitFor(
    () =>
      expect(within(canvas).getByTestId('save-status')).toHaveTextContent('Draft saved'),
    WAIT,
  )
  await expect(onWrite).toHaveBeenCalledOnce()
}

export const FollowLayoutAfterAnotherEditorPinnedIt: Story = {
  args: { refreshedLook: poster, onWrite: fn() },
  play: async ({ canvasElement, args }) => {
    const layout = within(await waitFor(() => layoutRegion(canvasElement), WAIT))
    const follow = layout.getByRole('radio', { name: 'Follow property' })
    await expect(follow).toBeChecked()
    await refreshPortal(canvasElement, args.onWrite)
    await expect(await layout.findByRole('radio', { name: 'Poster' })).toBeChecked()
    await userEvent.click(follow)
    await expectOneSave(canvasElement, args.onWrite, { group: 'layout', value: null })
  },
}

export const RestoreLayoutAfterAnotherEditorClearedIt: Story = {
  args: { look: poster, refreshedLook: FOLLOWS_EVERYTHING, onWrite: fn() },
  play: async ({ canvasElement, args }) => {
    const layout = within(await waitFor(() => layoutRegion(canvasElement), WAIT))
    await expect(layout.getByRole('radio', { name: 'Poster' })).toBeChecked()
    await refreshPortal(canvasElement, args.onWrite)
    await expect(layout.getByRole('radio', { name: 'Follow property' })).toBeChecked()
    await userEvent.click(layout.getByRole('radio', { name: 'Own layout' }))
    await userEvent.click(layout.getByRole('radio', { name: 'Poster' }))
    await expectOneSave(canvasElement, args.onWrite, { group: 'layout', value: 'poster' })
  },
}

const visit = {
  ...FOLLOWS_EVERYTHING,
  ratingQuestion: 'visit',
  sources: { ...FOLLOWS_EVERYTHING.sources, question: 'portal' },
} as const

async function restoreQuestion(
  canvas: HTMLElement,
  onWrite: (input: unknown) => void,
  original: 'visit' | null,
) {
  const field = await within(canvas).findByRole(
    'combobox',
    { name: 'Question on the page' },
    WAIT,
  )
  const own = 'How was your visit?'
  const follow = 'Same as the property'
  const choice = original ? own : follow
  await expect(field).toHaveTextContent(choice)
  await refreshPortal(canvas, onWrite)
  await expect(field).toHaveTextContent(original ? follow : own)
  await userEvent.click(field)
  await userEvent.click(
    await within(document.body).findByRole('option', { name: choice }),
  )
  await expectOneSave(canvas, onWrite, { group: 'question', value: original })
}

export const FollowQuestionAfterAnotherEditorPinnedIt: Story = {
  args: { section: 'rating', refreshedLook: visit, onWrite: fn() },
  play: ({ canvasElement, args }) => restoreQuestion(canvasElement, args.onWrite, null),
}

export const RestoreQuestionAfterAnotherEditorClearedIt: Story = {
  args: {
    section: 'rating',
    look: visit,
    refreshedLook: FOLLOWS_EVERYTHING,
    onWrite: fn(),
  },
  play: ({ canvasElement, args }) =>
    restoreQuestion(canvasElement, args.onWrite, 'visit'),
}
