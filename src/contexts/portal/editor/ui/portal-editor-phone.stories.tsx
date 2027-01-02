// The Page tab on a phone: it opens on a list of its sections, and a section that is
// open stands alone with one way back to the list. A form that is already on screen
// keeps what was typed in it when the screen becomes narrower. Guided setup is the
// same at every width.
import type { ReactNode } from 'react'
import type { StoryObj } from '@storybook/react'
import { useRouter } from '@tanstack/react-router'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { PortalWorkspaceShell } from '#/contexts/portal/workspace/ui/portal-workspace/portal-workspace-shell'
import { atPhoneWidth } from '#/shared/testing/phone-width'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import { action, makeResources } from './__fixtures__/portal-editor-fixtures'
import { PortalEditor } from './portal-editor'
import editorMeta, {
  PreviewClickRevealsTheSectionItOpens,
  PropertyWordingKeepsAnUnsavedEdit,
  UnsavedResponsibleTicksAskBeforeLeaving,
} from './portal-editor.stories'

const meta: typeof editorMeta = { ...editorMeta, title: 'Portal/PortalEditor/Phone' }
export default meta
type Story = StoryObj<typeof meta>

const PHONE = { viewport: { value: 'mobileStaff', isRotated: false } } as const
const DESKTOP = { viewport: { value: 'desktopManager', isRotated: false } } as const

export const OpensOnTheListOfSections: Story = {
  args: { resources: makeResources(action(async () => undefined)) },
  globals: PHONE,
  play: async ({ canvasElement }) => {
    await expect(window.innerWidth).toBe(390)
    const canvas = within(canvasElement)
    const list = canvas.getByRole('navigation', { name: 'Editor sections' })
    const rows = within(list).getAllByRole('link')
    await expect(rows).toHaveLength(9)
    for (const row of rows) {
      await expect(row).not.toHaveAttribute('aria-current')
      await expect(row.querySelector('[data-slot="section-nav-summary"]')).toBeVisible()
      await expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(390)
    }
    // The preview stays, under the list. Its own controls are not the editor's form.
    const preview = canvas.getByRole('complementary', { name: 'Live preview' })
    await expect(preview.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      list.getBoundingClientRect().bottom,
    )
    const fields = [...canvasElement.querySelectorAll('input, textarea, select')]
    await expect(fields.filter((field) => !preview.contains(field))).toEqual([])
  },
}

export const ASectionHasOneWayBackToTheList: Story = {
  args: {
    resources: makeResources(action(async () => undefined)),
    requestedSection: 'rating',
  },
  globals: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const heading = canvas.getByRole('heading', { level: 2, name: 'Rating & Google' })
    await expect(heading).toBeVisible()
    // The address opened it, not a press that lost its place: the focus is left alone.
    await expect(heading).not.toHaveFocus()
    await expect(
      canvas.getByRole('radio', { name: 'Go straight to the Google button' }),
    ).toBeVisible()
    await expect(
      canvas.getByRole('link', { name: 'Back to all sections' }),
    ).toHaveAttribute('href', '/properties/prop-1/portals/p-1?tab=page')
    await expect(canvas.queryByRole('navigation', { name: 'Editor sections' })).toBeNull()
  },
}

export const GuidedSetupKeepsItsSteps: Story = {
  args: { resources: makeResources(action(async () => undefined)) },
  globals: PHONE,
  render: ({ resources }) => (
    <PortalEditor resources={resources} requestedSection={undefined} guided />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('region', { name: 'Portal setup' })).toBeVisible()
    await expect(canvas.getByLabelText('Name')).toBeVisible()
    await expect(
      within(canvas.getByRole('navigation', { name: 'Editor sections' })).getByRole(
        'link',
        { current: 'page' },
      ),
    ).toHaveAccessibleName(/^Welcome/)
    await expect(canvas.queryByRole('link', { name: 'Back to all sections' })).toBeNull()
  },
}

// A phone that is turned upright: the list takes the form's place at the same address,
// and the form, with the line nobody saved yet, is back when there is room again. The
// row of that section leads to the same form, so it opens without a question.
export const ANarrowerScreenKeepsAnUnsavedEdit: Story = {
  ...PropertyWordingKeepsAnUnsavedEdit,
  globals: DESKTOP,
  decorators: [
    withRole('AccountAdmin', { at: '/properties/prop-1/portals/p-1?tab=page' }),
  ],
  render: UnsavedResponsibleTicksAskBeforeLeaving.render,
  play: async (context) => {
    const canvas = within(context.canvasElement)
    await PropertyWordingKeepsAnUnsavedEdit.play?.(context)
    const line = () => canvas.getByDisplayValue('Welcome to the resort')
    const listTakesItsPlace = async () => {
      await waitFor(() => expect(line()).not.toBeVisible())
      const list = canvas.getByRole('navigation', { name: 'Editor sections' })
      return within(list).getAllByRole('link')
    }
    await atPhoneWidth(async () => {
      await expect(await listTakesItsPlace()).toHaveLength(9)
    })
    await waitFor(() => expect(line()).toBeVisible())
    await atPhoneWidth(async () => {
      await listTakesItsPlace()
      await userEvent.click(canvas.getByRole('link', { name: /^Welcome/ }))
      await waitFor(() => expect(line()).toBeVisible())
      await expect(
        canvas.getByRole('link', { name: 'Back to all sections' }),
      ).toBeVisible()
    })
  },
}

/** The workspace's scrolling body, and the browser's Back, which a story's page has no button for. */
function Workspace({ children }: Readonly<{ children: ReactNode }>) {
  const router = useRouter()
  return (
    <div className="flex h-dvh flex-col">
      <Button variant="outline" onClick={() => router.history.back()}>
        Browser Back
      </Button>
      <div className="min-h-0 flex-1">
        <PortalWorkspaceShell header={null}>{children}</PortalWorkspaceShell>
      </div>
    </div>
  )
}

/** Scrolls as a finger does: the router learns of it from the event, a frame later. */
async function scrollTo(body: HTMLElement, top: number) {
  const heard = new Promise((resolve) =>
    body.addEventListener('scroll', resolve, { once: true }),
  )
  body.scrollTop = top
  await heard
  await expect(body.scrollTop).toBe(top)
}

// The list and a section share the workspace's one scrolling body. A section opens at its
// top, where its heading and the way back are, and the browser's Back finds the list where
// it was left. The link that was pressed goes with what it was in, so the focus moves to
// what opened, and the page does not scroll to it.
export const ASectionOpensAtItsTop: Story = {
  args: { resources: makeResources(action(async () => undefined)) },
  globals: PHONE,
  decorators: [
    withRole('AccountAdmin', {
      at: '/properties/prop-1/portals/p-1?tab=page',
      appScroll: true,
    }),
  ],
  render: (args, context) => (
    <Workspace>{PreviewClickRevealsTheSectionItOpens.render?.(args, context)}</Workspace>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // A row in the middle of the list, so that scrolling the list leaves it on the screen.
    const openLanguages = async () =>
      userEvent.click(await canvas.findByRole('link', { name: /^Languages/ }))
    await canvas.findByRole('navigation', { name: 'Editor sections' })
    const body = canvasElement.querySelector<HTMLElement>('[data-scroll-restoration-id]')
    if (!body) throw new Error('Expected the workspace body')

    await scrollTo(body, 160)
    await openLanguages()
    const heading = await canvas.findByRole('heading', { level: 2, name: 'Languages' })
    await waitFor(() => expect(body.scrollTop).toBe(0))
    const back = canvas.getByRole('link', { name: 'Back to all sections' })
    const { top, bottom } = body.getBoundingClientRect()
    await expect(back.getBoundingClientRect().top).toBeGreaterThanOrEqual(top)
    await expect(heading.getBoundingClientRect().bottom).toBeLessThanOrEqual(bottom)
    await waitFor(() => expect(heading).toHaveFocus())
    await expect(body.scrollTop).toBe(0)

    const browserBack = canvas.getByRole('button', { name: 'Browser Back' })
    await userEvent.click(browserBack)
    await canvas.findByRole('navigation', { name: 'Editor sections' })
    await waitFor(() => expect(body.scrollTop).toBe(160))
    // This one is still on the page, so it keeps the focus.
    await expect(browserBack).toHaveFocus()

    await openLanguages()
    await userEvent.click(
      await canvas.findByRole('link', { name: 'Back to all sections' }),
    )
    await expect(
      await canvas.findByRole('navigation', { name: 'Editor sections' }),
    ).toBeVisible()
    await waitFor(() =>
      expect(canvas.getByRole('link', { name: /^Languages/ })).toHaveFocus(),
    )
    await waitFor(() => expect(body.scrollTop).toBe(0))
  },
}

// On a computer the list stays beside the section, and so does the link that was pressed.
export const AComputerLeavesTheFocusOnTheRow: Story = {
  ...PreviewClickRevealsTheSectionItOpens,
  globals: DESKTOP,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = await canvas.findByRole('link', { name: /^Languages/ })
    await userEvent.click(row)
    await expect(
      await canvas.findByRole('heading', { level: 2, name: 'Languages' }),
    ).toBeVisible()
    await expect(row).toHaveFocus()
  },
}
