// The Languages section: each language the portal offers with how much of its
// wording is written, the gaps it names, and the menus that change the set. The
// story wraps the section in the autosave coordinator the workspace provides,
// because every change is written through it.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Action } from '#/components/hooks/use-action'
import type { PortalLanguageCoverage } from '#/contexts/portal/application/portal-management-contracts'
import { PortalDraftAutosaveProvider } from '#/contexts/portal/editor/ui/portal-draft-autosave-context'
import type { ChangePortalLanguagesVariables } from '../../../workspace/ui/shared/types'
import { PortalLanguagesSection } from './portal-languages-section'
import {
  AuthedRouterDecorator,
  withRole,
} from '../../../../../../.storybook/AuthedRouterDecorator'

const meta: Meta<typeof PortalLanguagesSection> = {
  title: 'Portal/PortalLanguagesSection',
  component: PortalLanguagesSection,
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => (
      <PortalDraftAutosaveProvider>
        <div className="max-w-2xl">
          <Story />
        </div>
      </PortalDraftAutosaveProvider>
    ),
    AuthedRouterDecorator,
  ],
}
export default meta
type Story = StoryObj<typeof PortalLanguagesSection>

function update(): Action<ChangePortalLanguagesVariables> {
  return Object.assign(
    fn(async (_input: ChangePortalLanguagesVariables) => undefined),
    { isPending: false, error: null as unknown, isSuccess: false, data: null },
  ) as unknown as Action<ChangePortalLanguagesVariables>
}

const complete = (locale: 'en' | 'bg', isFallback: boolean) => ({
  locale,
  isFallback,
  total: 5,
  present: 5,
  missing: [],
})

const coverage: PortalLanguageCoverage = {
  portalId: 'p-1',
  fallbackLocale: 'en',
  languages: [
    complete('en', true),
    {
      locale: 'bg',
      isFallback: false,
      total: 5,
      present: 3,
      missing: [
        {
          key: 'description',
          kind: 'description',
          linkId: null,
          linkLabel: null,
          blocksPublish: false,
        },
        {
          key: 'link:l-2',
          kind: 'link_label',
          linkId: 'l-2',
          linkLabel: 'Spa',
          blocksPublish: false,
        },
      ],
    },
  ],
  missingTotal: 2,
}

const portal = {
  id: 'p-1',
  primaryGuestLocale: 'en' as const,
  additionalGuestLocales: ['bg' as const],
}

export const WithGaps: Story = {
  args: {
    portal,
    propertyId: 'prop-1',
    coverage,
    update: update(),
    canEdit: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      within(canvas.getByRole('list', { name: 'Languages' })).getByText('English'),
    ).toBeVisible()
    await expect(canvas.getByText('Main language')).toBeVisible()
    await expect(canvas.getByText('Used when a text is missing')).toBeVisible()
    await expect(canvas.getByText('All 5 texts')).toBeVisible()
    await expect(canvas.getByText('3 of 5 · 2 missing')).toBeVisible()
    await expect(
      canvas.getByText(
        'Now: Bulgarian customers see the link preview and 1 link label in English.',
      ),
    ).toBeVisible()
    await expect(
      canvas.getByText(
        /^Customers whose language is missing a text read it in English, the main language\./,
      ),
    ).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Customer links' })).toBeVisible()
    // There is no AI translation control.
    await expect(canvas.queryByText(/translate with ai/i)).not.toBeInTheDocument()
  },
}

/** Opens the missing texts under Bulgarian and returns their list. */
async function openMissingInBulgarian(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  await userEvent.click(
    canvas.getByRole('button', { name: 'Show missing texts in Bulgarian' }),
  )
  return canvas.getByRole('list', { name: 'Missing in Bulgarian' })
}

export const ShowMissingNamesEachGap: Story = {
  args: { ...WithGaps.args, update: update() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const list = await openMissingInBulgarian(canvasElement)
    await expect(within(list).getByText('Link preview')).toBeVisible()
    await expect(within(list).getByText('Label for “Spa”')).toBeVisible()
    await expect(
      within(list).getByRole('link', { name: 'Write it in Customer links' }),
    ).toBeVisible()
    // An account admin writes the property's wording, so the gap links to Welcome.
    await expect(
      within(list).getByRole('link', { name: 'Write it in Welcome' }),
    ).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: 'Hide missing texts in Bulgarian' }),
    ).toBeVisible()
  },
}

// A manager cannot write the property's wording: the gap says who can, instead of
// ending in a dead end with no link and no name.
export const ManagerIsToldWhoWritesThePropertyWording: Story = {
  args: { ...WithGaps.args, update: update() },
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const list = await openMissingInBulgarian(canvasElement)
    await expect(
      within(list).getByText('An account admin writes this in Welcome'),
    ).toBeVisible()
    await expect(
      within(list).queryByRole('link', { name: 'Write it in Welcome' }),
    ).toBeNull()
    // The link label is theirs to write.
    await expect(
      within(list).getByRole('link', { name: 'Write it in Customer links' }),
    ).toBeVisible()
  },
}

export const AddMenuOffersTheLaunchSet: Story = {
  args: {
    ...WithGaps.args,
    portal: { ...portal, additionalGuestLocales: [] },
    coverage: { ...coverage, languages: [complete('en', true)], missingTotal: 0 },
    update: update(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Add language' }))
    const menu = within(await within(document.body).findByRole('menu'))
    // Every launch language has a v2 pack, so all five others are offered and
    // nothing is left for "More languages later".
    await expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'EspañolSpanish',
      'ItalianoItalian',
      'FrançaisFrench',
      'DeutschGerman',
      'БългарскиBulgarian',
    ])
    await expect(menu.queryByText('More languages later')).not.toBeInTheDocument()
    await userEvent.click(menu.getByRole('menuitem', { name: /Български/ }))
    await waitFor(() =>
      expect(args.update).toHaveBeenCalledWith({
        data: {
          portalId: 'p-1',
          primaryGuestLocale: 'en',
          additionalGuestLocales: ['bg'],
        },
      }),
    )
  },
}

/** Opens Bulgarian's "more actions" menu and picks `entry` from it. */
async function chooseForBulgarian(canvasElement: HTMLElement, entry: string) {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: 'More actions for Български' }),
  )
  await userEvent.click(
    await within(document.body).findByRole('menuitem', { name: entry }),
  )
}

export const MakeFallbackSwapsTheLanguages: Story = {
  args: { ...WithGaps.args, update: update() },
  play: async ({ canvasElement, args }) => {
    await chooseForBulgarian(canvasElement, 'Make main language')
    await waitFor(() =>
      expect(args.update).toHaveBeenCalledWith({
        data: {
          portalId: 'p-1',
          primaryGuestLocale: 'bg',
          additionalGuestLocales: ['en'],
        },
      }),
    )
  },
}

export const RemoveAnAdditionalLanguage: Story = {
  args: { ...WithGaps.args, update: update() },
  play: async ({ canvasElement, args }) => {
    await chooseForBulgarian(canvasElement, 'Remove language')
    await waitFor(() =>
      expect(args.update).toHaveBeenCalledWith({
        data: {
          portalId: 'p-1',
          primaryGuestLocale: 'en',
          additionalGuestLocales: [],
        },
      }),
    )
  },
}

export const FallbackLanguageCannotBeRemoved: Story = {
  args: { ...WithGaps.args, update: update() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'More actions for English' }),
    )
    const remove = await within(document.body).findByRole('menuitem', {
      name: 'Remove language',
    })
    await expect(remove).toHaveAttribute('aria-disabled', 'true')
    await expect(
      within(document.body).getByText(
        'Make another language the main one to remove this one.',
      ),
    ).toBeVisible()
    await expect(args.update).not.toHaveBeenCalled()
  },
}

export const ReadOnlyForAViewer: Story = {
  args: { ...WithGaps.args, canEdit: false, update: update() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('3 of 5 · 2 missing')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Add language' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: /More actions/ })).toBeNull()
  },
}

export const BeforeCoverageArrives: Story = {
  args: { ...WithGaps.args, coverage: undefined, update: update() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Main language')).toBeVisible()
    await expect(canvas.queryByText(/\d+ missing/)).toBeNull()
  },
}
