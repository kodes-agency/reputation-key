// The same rule for the Linktree's two autosaved forms: the title above the tiles
// and a tile's own words.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import type { PortalLinktreeView } from '#/contexts/portal/application/portal-management-contracts'
import { storyLink } from '../__fixtures__/portal-editor-fixtures'
import { PortalDraftAutosaveProvider } from '../portal-draft-autosave-context'
import { LinkTree } from './link-tree'
import type { LinktreeMutations } from './use-linktree-mutations'

const stubAction = () =>
  Object.assign(
    fn(async () => undefined),
    { isPending: false, error: null, isSuccess: false, data: null },
  )
const stubMutations = () =>
  ({
    saveTexts: stubAction(),
    saveSettings: stubAction(),
    createLink: stubAction(),
    updateLink: stubAction(),
    deleteLink: stubAction(),
    reorderLinks: stubAction(),
    updateFailure: null,
    clearUpdateFailure: fn(),
  }) as unknown as LinktreeMutations

const view = (title: string, label: string): PortalLinktreeView => ({
  portalId: 'p-1',
  enabled: true,
  maxLinks: 4,
  primaryLocale: 'en',
  locales: ['en'],
  titles: { en: title },
  links: [storyLink('spa', 'a', label, 'Book a time', null)],
})

type Props = Readonly<{
  view: PortalLinktreeView
  /** A later read after another editor saved, delivered to this mounted tab. */
  refreshed: PortalLinktreeView
  mutations: LinktreeMutations
}>

function LinkTreeAfterARefresh({ view: opened, refreshed, mutations }: Props) {
  const [current, setCurrent] = useState(opened)
  return (
    <div className="max-w-2xl p-6">
      <Button onClick={() => setCurrent(refreshed)}>Refresh portal</Button>
      <LinkTree
        propertyId="prop-1"
        view={current}
        mutations={mutations}
        memberNames={new Map()}
        canEdit
        canDelete
        pageIsLive={false}
      />
    </div>
  )
}

const meta: Meta<typeof LinkTreeAfterARefresh> = {
  title: 'Portal/Linktree/FormAutosave',
  component: LinkTreeAfterARefresh,
  parameters: { theme: 'light' },
  decorators: [
    (Story) => (
      <PortalDraftAutosaveProvider>
        <Story />
      </PortalDraftAutosaveProvider>
    ),
  ],
  args: { view: view('Around the resort', 'Spa'), mutations: stubMutations() },
}
export default meta
type Story = StoryObj<typeof LinkTreeAfterARefresh>

const AUTOSAVE_WAIT = { timeout: 3000 }

export const RestoreTitleAfterAnotherEditorChangedIt: Story = {
  args: { refreshed: view('Around the bay', 'Spa'), mutations: stubMutations() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const title = canvas.getByLabelText('Title on the page')
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh portal' }))
    await waitFor(() => expect(title).toHaveValue('Around the bay'))
    await userEvent.clear(title)
    await userEvent.type(title, 'Around the resort')
    await waitFor(
      () => expect(args.mutations.saveSettings).toHaveBeenCalledTimes(1),
      AUTOSAVE_WAIT,
    )
    expect(args.mutations.saveSettings).toHaveBeenCalledWith({
      data: { portalId: 'p-1', titles: [{ locale: 'en', title: 'Around the resort' }] },
    })
  },
}

export const RestoreLabelAfterAnotherEditorChangedIt: Story = {
  args: { refreshed: view('Around the resort', 'Wellness'), mutations: stubMutations() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /^Spa/ }))
    const label = canvas.getByLabelText('Label')
    await expect(label).toHaveValue('Spa')
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh portal' }))
    await waitFor(() => expect(label).toHaveValue('Wellness'))
    await userEvent.clear(label)
    await userEvent.type(label, 'Spa')
    await waitFor(
      () => expect(args.mutations.saveTexts).toHaveBeenCalledTimes(1),
      AUTOSAVE_WAIT,
    )
    expect(args.mutations.saveTexts).toHaveBeenCalledWith({
      data: {
        linkId: 'spa',
        texts: [{ locale: 'en', label: 'Spa', line: 'Book a time' }],
      },
    })
  },
}
