// Another editor saves while this tab is open and untouched. The form follows the
// refreshed portal, so the person's first change must be compared with that portal,
// not with the one the tab opened with.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { action, makeResources } from './__fixtures__/portal-editor-fixtures'
import {
  PortalDraftAutosaveProvider,
  usePortalDraftAutosaveState,
} from './portal-draft-autosave-context'
import { PortalEditor } from './portal-editor'
import type { PortalEditorSection } from './portal-editor-sections'
import type { PortalEditorResources } from './portal-editor-types'

type Props = Readonly<{
  resources: PortalEditorResources
  /** A later read after another editor saved, delivered to this mounted tab. */
  refreshed: PortalEditorResources
  section: PortalEditorSection
}>

function EditorAfterARefresh({ resources, refreshed, section }: Props) {
  const { status } = usePortalDraftAutosaveState()
  const [isRefreshed, setIsRefreshed] = useState(false)
  return (
    <div>
      <Button onClick={() => setIsRefreshed(true)}>Refresh portal</Button>
      <output aria-label="Autosave">{status}</output>
      <PortalEditor
        resources={isRefreshed ? refreshed : resources}
        requestedSection={section}
      />
    </div>
  )
}

const first = makeResources(action(async () => undefined))
const experience = first.portalExperience
const withPortal = (change: Partial<PortalEditorResources['portal']>) => ({
  ...first,
  portal: { ...first.portal, ...change },
})

const meta: Meta<typeof EditorAfterARefresh> = {
  title: 'Portal/PortalEditor/FormAutosave',
  component: EditorAfterARefresh,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <PortalDraftAutosaveProvider>
        <Story />
      </PortalDraftAutosaveProvider>
    ),
    AuthedRouterDecorator,
  ],
  args: { resources: first },
}
export default meta
type Story = StoryObj<typeof EditorAfterARefresh>

const AUTOSAVE_WAIT = { timeout: 3000 }

export const RestoreRatingModeAfterAnotherEditorChangedIt: Story = {
  args: { section: 'rating', refreshed: withPortal({ skipPrivateRating: true }) },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh portal' }))
    await waitFor(() =>
      expect(
        canvas.getByRole('radio', { name: 'Go straight to the Google button' }),
      ).toBeChecked(),
    )
    await userEvent.click(
      canvas.getByRole('radio', { name: 'Start with a private rating' }),
    )
    await waitFor(
      () =>
        expect(args.resources.autosaveUpdateMutation).toHaveBeenCalledWith({
          data: { portalId: 'p-1', skipPrivateRating: false },
        }),
      AUTOSAVE_WAIT,
    )
    await expect(args.resources.autosaveUpdateMutation).toHaveBeenCalledTimes(1)
  },
}

const renamed = {
  section: 'welcome',
  refreshed: withPortal({ name: 'Pool Bar' }),
} as const

async function refreshName(canvasElement: HTMLElement, focusFirst = false) {
  const canvas = within(canvasElement)
  const name = canvas.getByLabelText('Name')
  if (focusFirst) await userEvent.click(name)
  await userEvent.click(canvas.getByRole('button', { name: 'Refresh portal' }))
  return name
}

export const RestoreNameAfterAnotherEditorChangedIt: Story = {
  args: renamed,
  play: async ({ canvasElement, args }) => {
    const name = await refreshName(canvasElement)
    await waitFor(() => expect(name).toHaveValue('Pool Bar'))
    await userEvent.clear(name)
    await userEvent.type(name, 'Pool & Terrace')
    await waitFor(
      () =>
        expect(args.resources.autosaveUpdateMutation).toHaveBeenCalledWith({
          data: { portalId: 'p-1', name: 'Pool & Terrace' },
        }),
      AUTOSAVE_WAIT,
    )
    await expect(args.resources.autosaveUpdateMutation).toHaveBeenCalledTimes(1)
  },
}

export const RevertEditAfterNameFieldLostFocus: Story = {
  args: renamed,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const name = await refreshName(canvasElement, true)
    expect(name).toHaveValue('Pool & Terrace')
    // A second blur must keep the baseline of the name that stayed visible.
    await userEvent.click(name)
    await userEvent.tab()
    await userEvent.type(name, 'x{Backspace}')
    expect(name).toHaveValue('Pool & Terrace')
    const status = canvas.getByLabelText('Autosave')
    expect(status).toHaveTextContent('pending')
    await waitFor(() => expect(status).toHaveTextContent('idle'), AUTOSAVE_WAIT)
    expect(args.resources.autosaveUpdateMutation).not.toHaveBeenCalled()
  },
}

export const RestoreNoteThresholdAfterAnotherEditorChangedIt: Story = {
  args: {
    section: 'private-note',
    refreshed: withPortal({ privateFeedbackThreshold: 2 }),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const threshold = canvas.getByRole('combobox', { name: 'Offer a private note at' })
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh portal' }))
    await waitFor(() => expect(threshold).toHaveTextContent('2 stars or lower'))
    await userEvent.click(threshold)
    await userEvent.click(
      await within(document.body).findByRole('option', { name: '3 stars or lower' }),
    )
    await waitFor(
      () =>
        expect(args.resources.autosaveUpdateMutation).toHaveBeenCalledWith({
          data: { portalId: 'p-1', privateFeedbackThreshold: 3 },
        }),
      AUTOSAVE_WAIT,
    )
    await expect(args.resources.autosaveUpdateMutation).toHaveBeenCalledTimes(1)
  },
}

export const RestoreWelcomeLineAfterAnotherEditorChangedIt: Story = {
  args: {
    section: 'welcome',
    refreshed: {
      ...first,
      portalExperience: experience && {
        ...experience,
        overrides: experience.overrides.map((row) =>
          row.locale === 'en' ? { ...row, title: 'Pool Bar' } : row,
        ),
      },
    },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const line = canvas.getByLabelText('This portal’s welcome line', {
      selector: '#portal-override-title-en',
    })
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh portal' }))
    await waitFor(() => expect(line).toHaveValue('Pool Bar'))
    await userEvent.clear(line)
    await userEvent.type(line, 'Pool & Terrace')
    const saveOverride = args.resources.portalExperienceActions?.saveOverride
    await waitFor(
      () =>
        expect(saveOverride).toHaveBeenCalledWith({
          data: expect.objectContaining({ locale: 'en', title: 'Pool & Terrace' }),
        }),
      AUTOSAVE_WAIT,
    )
    await expect(saveOverride).toHaveBeenCalledTimes(1)
  },
}
