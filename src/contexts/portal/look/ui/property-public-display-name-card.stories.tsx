import type { ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { PropertyPublicDisplayNameCard } from './property-public-display-name-card'

type SaveAction = ComponentProps<typeof PropertyPublicDisplayNameCard>['action']
type SaveInput = Parameters<SaveAction>[0]

const noNameSaveSpy = fn(async (_input: SaveInput) => undefined)
const noNameSave = Object.assign(noNameSaveSpy, {
  isPending: false,
  error: null,
  isSuccess: false,
  data: null,
}) as unknown as SaveAction

const savedNameSaveSpy = fn(async (_input: SaveInput) => undefined)
const savedNameSave = Object.assign(savedNameSaveSpy, {
  isPending: false,
  error: null,
  isSuccess: false,
  data: null,
}) as unknown as SaveAction

const managerSave = Object.assign(
  fn(async (_input: SaveInput) => undefined),
  { isPending: false, error: null, isSuccess: false, data: null },
) as unknown as SaveAction

const controls = (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement)
  return {
    canvas,
    displayName: canvas.getByLabelText('Public display name'),
    save: canvas.getByRole('button', { name: 'Save public display name' }),
  }
}

const meta = {
  title: 'Property/PropertyPublicDisplayNameCard',
  component: PropertyPublicDisplayNameCard,
  decorators: [withRole('AccountAdmin')],
  parameters: { layout: 'centered' },
  args: {
    propertyId: '10000000-0000-4000-8000-000000000101',
    displayName: '',
    nameConfirmed: false,
    action: noNameSave,
  },
} satisfies Meta<typeof PropertyPublicDisplayNameCard>

export default meta
type Story = StoryObj<typeof meta>

export const NoPortalRequired: Story = {
  play: async ({ canvasElement }) => {
    noNameSaveSpy.mockClear()
    const canvas = within(canvasElement)
    const displayName = canvas.getByLabelText('Public display name')

    expect(displayName).toBeEnabled()
    await userEvent.type(displayName, 'Harborline Suites')
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save public display name' }),
    )

    await waitFor(() =>
      expect(noNameSaveSpy).toHaveBeenCalledWith({
        data: {
          propertyId: '10000000-0000-4000-8000-000000000101',
          displayName: 'Harborline Suites',
        },
      }),
    )
  },
}

// The name is the only thing this card writes. A save used to carry the colours the
// page was opened with, so a colour changed in Property look in the meantime came
// back as the old one; now the command has no colour in it to restore.
export const SavingTheNameSendsNoColours: Story = {
  args: {
    displayName: 'Harborline Hotel',
    nameConfirmed: true,
    action: savedNameSave,
  },
  play: async ({ canvasElement }) => {
    savedNameSaveSpy.mockClear()
    const canvas = within(canvasElement)
    const displayName = canvas.getByLabelText('Public display name')
    expect(displayName).toHaveValue('Harborline Hotel')

    await userEvent.clear(displayName)
    await userEvent.type(displayName, 'Harborline Suites')
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save public display name' }),
    )

    await waitFor(() => expect(savedNameSaveSpy).toHaveBeenCalledTimes(1))
    const [input] = savedNameSaveSpy.mock.calls[0] ?? []
    expect(Object.keys(input?.data ?? {}).sort()).toEqual(['displayName', 'propertyId'])
    expect(input).toEqual({
      data: {
        propertyId: '10000000-0000-4000-8000-000000000101',
        displayName: 'Harborline Suites',
      },
    })
  },
}

// A name RepKey filled in can be right as it is, and saving it says so.
export const AnAutomaticNameCanBeSavedAsItIs: Story = {
  args: {
    displayName: 'Harborline Hotel',
    action: mockAction(fn(async (_input: SaveInput) => undefined)),
  },
  play: async ({ args, canvasElement }) => {
    const { save } = controls(canvasElement)
    expect(save).toBeEnabled()
    await userEvent.click(save)
    await waitFor(() =>
      expect(args.action).toHaveBeenCalledWith({
        data: { propertyId: args.propertyId, displayName: 'Harborline Hotel' },
      }),
    )
  },
}

export const AConfirmedNameWaitsForAChange: Story = {
  args: { displayName: 'Harborline Hotel', nameConfirmed: true },
  play: async ({ canvasElement }) => {
    const { displayName, save } = controls(canvasElement)
    expect(save).toBeDisabled()
    await userEvent.type(displayName, ' & Spa')
    await waitFor(() => expect(save).toBeEnabled())
  },
}

// The server trims the name. A space alone saves the name it already has, so the page
// reads nothing new, and the card must not keep asking to save.
export const ASpaceAtTheEndIsGoneAfterTheSave: Story = {
  args: {
    displayName: 'Harborline Hotel',
    nameConfirmed: true,
    action: mockAction(fn(async (_input: SaveInput) => undefined)),
  },
  play: async ({ args, canvasElement }) => {
    const { canvas, displayName, save } = controls(canvasElement)
    await userEvent.type(displayName, ' ')
    await waitFor(() => expect(save).toBeEnabled())
    await userEvent.click(save)
    await waitFor(() => expect(args.action).toHaveBeenCalledOnce())
    await waitFor(() => expect(displayName).toHaveValue('Harborline Hotel'))
    await waitFor(() => expect(save).toBeDisabled())
    expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull()
  },
}

// Guests see it on every portal, and the look every portal starts with is in
// Property look: both are said.
export const SaysWhereTheNameShowsAndWhereTheColoursAre: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const sentence of [
      /Customers see this at the top of every portal/,
      /The colours, photo and logo every portal starts with are in/,
    ]) {
      await expect(canvas.getByText(sentence)).toBeVisible()
    }
    expect(canvas.queryByText(/Portal settings continue to own/)).toBeNull()
    // Which name signs a reply differs per property; the Reply voice page says it.
    expect(canvas.queryByText(/\bsigns?\b/)).toBeNull()
    await expect(canvas.getByRole('link', { name: 'Property look' })).toHaveAttribute(
      'href',
      '/properties/10000000-0000-4000-8000-000000000101/portals/look',
    )
  },
}

// On Property look itself the pointer to Property look would point at the page.
export const NoLookLinkOnPropertyLook: Story = {
  args: { showLookLink: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/Customers see this at the top of every portal/),
    ).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'Property look' })).toBeNull()
  },
}

// With no saved name, say what stands in for it: each portal's own name, and the
// property name in reply templates. Nothing stands in for it in an AI draft.
export const SaysWhatIsUsedWhileNothingIsSaved: Story = {
  args: { propertyName: 'Harborline Suites' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(
        /Nothing is saved here\. Each portal shows its own name, and reply templates use the property name, “Harborline Suites”\. AI drafts need a saved name\./,
      ),
    ).toBeVisible()
  },
}

// A caller that gives no property name has already said the name is missing.
export const AddsNothingWithoutAPropertyName: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/Customers see this at the top of every portal/),
    ).toBeVisible()
    expect(canvas.queryByText(/Nothing is saved here/)).toBeNull()
  },
}

export const PropertyManagerIsReadOnly: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    displayName: 'Harborline Hotel',
    action: managerSave,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    expect(canvas.getByLabelText('Public display name')).toBeDisabled()
    expect(canvas.getByText(/ask an account admin to set this property/i)).toBeVisible()
    expect(
      canvas.queryByRole('button', { name: 'Save public display name' }),
    ).not.toBeInTheDocument()
  },
}

export const ResetEmptiesTheUnsavedName: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull()
    const displayName = canvas.getByLabelText('Public display name')
    await userEvent.type(displayName, 'Harborline')
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset' }))
    expect(displayName).toHaveValue('')
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull(),
    )
  },
}
