// Manage access sheet stories. The sheet is controlled by the Members route and
// portals to document.body, so assertions query the document. The route owns
// loading the member's grants and responsibility, so each state is a prop.
import { useEffect, useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { expectHeldOpen } from '../../../../../.storybook/play-helpers'
import { textBox } from '../../../../../.storybook/text-box'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { Button } from '#/components/ui/button'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { MemberAccessSheet, type SaveMemberAccessInput } from './member-access-sheet'

const PROPERTIES = [
  { id: 'p1', name: 'Meridian Sofia' },
  { id: 'p2', name: 'Varna Beach' },
  { id: 'p3', name: 'Harbour Cafe Burgas' },
  { id: 'p4', name: 'Meridian Plovdiv Old Town' },
  { id: 'p5', name: 'Rila Lodge' },
  { id: 'p6', name: 'Sea Garden Bar' },
]
const MARIA = {
  id: 'member-2',
  userId: 'user-2',
  name: 'Maria Petrova',
  email: 'maria@example.com',
  role: 'PropertyManager' as const,
}

type RemoveInput = { data: { memberId: string } }

const saveAction = (
  impl: (input: SaveMemberAccessInput) => Promise<unknown>,
  state: { isPending?: boolean; error?: unknown } = {},
) => mockAction<SaveMemberAccessInput>(impl, state)

const meta: Meta<typeof MemberAccessSheet> = {
  title: 'Identity/MemberDirectory/MemberAccessSheet',
  component: MemberAccessSheet,
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
  args: {
    member: MARIA,
    onClose: fn(),
    properties: PROPERTIES,
    currentPropertyIds: ['p1', 'p2'],
    responsibility: { status: 'ready', responsibleIds: ['p1'] },
    canRemove: true,
    saveAction: saveAction(async () => undefined),
    removeMemberAction: mockAction<RemoveInput>(),
  },
}
export default meta
type Story = StoryObj<typeof MemberAccessSheet>

const sheet = () => within(document.body).findByRole('dialog')

type LiveReads = Pick<
  ComponentProps<typeof MemberAccessSheet>,
  'currentPropertyIds' | 'responsibility'
>

/**
 * The route's reads move under an open sheet (a focus refetch, another admin's
 * grant, a read that fails). A story reaches in through `liveReads.set`, because
 * the modal sheet blocks pointer events on anything drawn beside it; the marker
 * says when the new reads have been committed.
 */
const liveReads: { set: (next: LiveReads) => void } = { set: () => undefined }

function RefreshingSheet(props: ComponentProps<typeof MemberAccessSheet>) {
  const [live, setLive] = useState<LiveReads>({
    currentPropertyIds: props.currentPropertyIds,
    responsibility: props.responsibility,
  })
  useEffect(() => {
    liveReads.set = setLive
    return () => {
      liveReads.set = () => undefined
    }
  }, [])
  return (
    <>
      <output hidden data-testid="live-reads">
        {live.responsibility.status}:{live.currentPropertyIds.join(',')}
      </output>
      <MemberAccessSheet {...props} {...live} />
    </>
  )
}

/** Maria works two of six properties and is responsible for one. */
export const Default: Story = {
  play: async () => {
    const body = within(await sheet())
    expect(body.getByText('Properties · 2 of 6')).toBeInTheDocument()
    expect(body.getByRole('checkbox', { name: 'Meridian Sofia' })).toBeChecked()
    expect(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' })).not.toBeChecked()
    expect(body.getByText('Review alerts')).toBeVisible()
    expect(
      body.getByRole('switch', { name: 'Review alerts for Meridian Sofia' }),
    ).toBeChecked()
    // A property she cannot work has its switch too, off until the property is ticked.
    const waiting = body.getByRole('switch', {
      name: 'Review alerts for Harbour Cafe Burgas',
    })
    expect(waiting).toBeDisabled()
    expect(waiting).not.toBeChecked()
    expect(body.getByText('No changes yet.')).toBeInTheDocument()
    expect(body.getByRole('button', { name: 'Save access' })).toBeDisabled()
  },
}

export const DefaultLight: Story = {
  ...Default,
  parameters: { theme: 'light' },
}

const PHONE_ROW_PX = 48

/**
 * On a phone the sheet opens from the bottom over the whole width, a row keeps its
 * height when its property is ticked or cleared, and the last section scrolls clear
 * of the footer.
 */
export const PhoneRowsKeepTheirHeight: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async () => {
    const dialog = await sheet()
    const body = within(dialog)
    await waitFor(() =>
      expect(Math.round(dialog.getBoundingClientRect().bottom)).toBe(window.innerHeight),
    )
    expect(window.innerWidth).toBe(390)
    expect(dialog.getBoundingClientRect().left).toBe(0)
    expect(dialog.getBoundingClientRect().width).toBe(390)
    expect(dialog.getBoundingClientRect().top).toBeGreaterThan(0)

    const rowHeights = () =>
      body
        .getAllByRole('listitem')
        .map((row) => Math.round(row.getBoundingClientRect().height))
    const steady = PROPERTIES.map(() => PHONE_ROW_PX)
    expect(rowHeights()).toEqual(steady)
    await userEvent.click(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' }))
    expect(
      body.getByRole('switch', { name: 'Review alerts for Harbour Cafe Burgas' }),
    ).toBeEnabled()
    expect(rowHeights()).toEqual(steady)

    await userEvent.click(body.getByRole('checkbox', { name: 'Meridian Sofia' }))
    const cleared = body.getByRole('switch', { name: 'Review alerts for Meridian Sofia' })
    expect(cleared).toBeDisabled()
    expect(cleared).not.toBeChecked()
    expect(rowHeights()).toEqual(steady)

    // The section is the last one, so this scrolls the body to its end.
    const heading = body.getByRole('heading', { name: 'Remove Maria' })
    heading.scrollIntoView({ block: 'start' })
    const footer = body
      .getByRole('button', { name: 'Save access' })
      .closest('[data-slot=sheet-footer]')
    expect(heading).toBeVisible()
    expect(
      body.getByRole('button', { name: 'Remove' }).getBoundingClientRect().bottom,
    ).toBeLessThan(footer!.getBoundingClientRect().top)
  },
}

/**
 * The search field is the sheet's first control, and a phone answers the focus of a field
 * with its keyboard, over the sheet. So the title has the first focus, and one Tab leads
 * to the search.
 */
export const PhoneOpensWithoutTheKeyboard: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async () => {
    const body = within(await sheet())
    const title = body.getByRole('heading', { name: /^Edit access for/ })
    await waitFor(() => expect(title).toHaveFocus())

    await userEvent.tab()
    const search = body.getByRole('searchbox', { name: 'Search properties' })
    expect(search).toHaveFocus()
    await userEvent.keyboard('rila')
    expect(search).toHaveValue('rila')
    expect(body.getByRole('checkbox', { name: 'Rila Lodge' })).toBeVisible()
    expect(body.queryByRole('checkbox', { name: 'Varna Beach' })).toBeNull()
  },
}

/** On the narrowest phone a long name and a long address stay clear of the close button. */
export const LongNameOnANarrowPhone: Story = {
  args: {
    member: {
      ...MARIA,
      name: 'Alexandria Montgomery',
      email: 'alexandria.long.address.for.the.property@example.com',
    },
  },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async () => {
    const body = within(await sheet())
    const close = body.getByRole('button', { name: 'Close' }).getBoundingClientRect()
    const title = body.getByRole('heading', { name: /^Edit access for/ })
    const email = body.getByText('alexandria.long.address.for.the.property@example.com')
    expect(textBox(title).right).toBeLessThanOrEqual(close.left)
    expect(textBox(email).right).toBeLessThanOrEqual(close.left)
  },
}

const saveSpy = fn()
/** Grant one, revoke one, change responsibility: the summary says it, Save sends it. */
export const EditAndSave: Story = {
  args: {
    saveAction: saveAction(async (input) => {
      saveSpy(input)
    }),
  },
  play: async () => {
    saveSpy.mockClear()
    const body = within(await sheet())
    await userEvent.click(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' }))
    await userEvent.click(body.getByRole('checkbox', { name: 'Varna Beach' }))
    await userEvent.click(
      body.getByRole('switch', { name: 'Review alerts for Meridian Sofia' }),
    )
    await userEvent.click(
      body.getByRole('switch', { name: 'Review alerts for Harbour Cafe Burgas' }),
    )

    expect(
      body.getByText('Gives Maria access to Harbour Cafe Burgas.'),
    ).toBeInTheDocument()
    expect(
      body.getByText(/Removes access to Varna Beach\. Maria loses its Inbox/),
    ).toBeInTheDocument()
    expect(
      body.getByText('Adds Maria to review alerts for Harbour Cafe Burgas.'),
    ).toBeInTheDocument()
    expect(
      body.getByText('Removes Maria from review alerts for Meridian Sofia.'),
    ).toBeInTheDocument()
    expect(body.getByText('We tell Maria in the app and by email.')).toBeInTheDocument()

    await userEvent.click(body.getByRole('button', { name: 'Save access' }))
    await waitFor(() =>
      expect(saveSpy).toHaveBeenCalledWith({
        memberId: 'member-2',
        userId: 'user-2',
        grantPropertyIds: ['p3'],
        revokePropertyIds: ['p2'],
        responsibleOnPropertyIds: ['p3'],
        responsibleOffPropertyIds: ['p1'],
      }),
    )
  },
}

/** A manager with no properties: select all, then save grants every one. */
const selectAllSpy = fn()
export const SelectAllForAStrandedManager: Story = {
  args: {
    currentPropertyIds: [],
    responsibility: { status: 'ready', responsibleIds: [] },
    saveAction: saveAction(async (input) => {
      selectAllSpy(input)
    }),
  },
  play: async () => {
    selectAllSpy.mockClear()
    const body = within(await sheet())
    expect(body.getByText('Properties · 0 of 6')).toBeInTheDocument()
    await userEvent.click(body.getByRole('checkbox', { name: 'Select all' }))
    expect(body.getByText('Properties · 6 of 6')).toBeInTheDocument()
    await userEvent.click(body.getByRole('button', { name: 'Save access' }))
    await waitFor(() =>
      expect(selectAllSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          grantPropertyIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
          revokePropertyIds: [],
        }),
      ),
    )
  },
}

/** Search narrows the list, and Select all then acts on the matches only. */
export const SearchNarrowsSelectAll: Story = {
  args: {
    currentPropertyIds: [],
    responsibility: { status: 'ready', responsibleIds: [] },
  },
  play: async () => {
    const body = within(await sheet())
    await userEvent.type(
      body.getByRole('searchbox', { name: 'Search properties' }),
      'meridian',
    )
    expect(body.queryByRole('checkbox', { name: 'Varna Beach' })).toBeNull()
    await userEvent.click(body.getByRole('checkbox', { name: 'Select all matching' }))
    expect(body.getByText('Properties · 2 of 6')).toBeInTheDocument()
    await userEvent.clear(body.getByRole('searchbox', { name: 'Search properties' }))
    expect(
      body.getByRole('checkbox', { name: 'Meridian Plovdiv Old Town' }),
    ).toBeChecked()
    expect(body.getByRole('checkbox', { name: 'Varna Beach' })).not.toBeChecked()
  },
}

export const NothingMatchesTheSearch: Story = {
  play: async () => {
    const body = within(await sheet())
    await userEvent.type(
      body.getByRole('searchbox', { name: 'Search properties' }),
      'zzz',
    )
    expect(body.getByText(/No property matches/)).toBeInTheDocument()
  },
}

export const NoPropertiesInTheOrganization: Story = {
  args: { properties: [], currentPropertyIds: [] },
  play: async () => {
    const body = within(await sheet())
    expect(body.getByText(/No properties yet/)).toBeInTheDocument()
  },
}

export const LoadingResponsibility: Story = {
  args: { responsibility: { status: 'loading' } },
  play: async () => {
    const body = within(await sheet())
    expect(body.getByText('Loading access…')).toBeInTheDocument()
    expect(body.queryByRole('button', { name: 'Save access' })).toBeNull()
  },
}

/** Responsibility could not be read: access is still editable, the switches are not drawn. */
export const ResponsibilityUnavailable: Story = {
  args: { responsibility: { status: 'unavailable' } },
  play: async () => {
    const body = within(await sheet())
    expect(
      body.getByText(/open Team for each property to change review alerts/i),
    ).toBeInTheDocument()
    expect(body.queryByRole('switch')).toBeNull()
    expect(body.getByRole('checkbox', { name: 'Meridian Sofia' })).toBeEnabled()
  },
}

export const Saving: Story = {
  args: {
    saveAction: saveAction(() => new Promise<unknown>(() => {}), { isPending: true }),
  },
  play: async () => {
    const body = within(await sheet())
    expect(body.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(body.getByRole('checkbox', { name: 'Meridian Sofia' })).toBeDisabled()
  },
}

/**
 * A save outlives the sheet's form, and its success closes "the" sheet, which
 * by then could be another member's. So the sheet cannot be left mid-save, by
 * Cancel or by Escape.
 */
export const CannotBeLeftWhileSaving: Story = {
  args: {
    onClose: fn(),
    saveAction: saveAction(() => new Promise<unknown>(() => {}), { isPending: true }),
  },
  play: ({ args }) => expectHeldOpen(sheet, args.onClose),
}

/** The same holds while the member is being removed from the sheet. */
export const CannotBeLeftWhileRemoving: Story = {
  args: {
    onClose: fn(),
    removeMemberAction: mockAction<RemoveInput>(() => new Promise<unknown>(() => {}), {
      isPending: true,
    }),
  },
  play: ({ args }) => expectHeldOpen(sheet, args.onClose),
}

export const SaveRefused: Story = {
  render: function Directory(props) {
    const [member, setMember] = useState(props.member)
    const save = useActionMutation(async () => {
      throw new ServerFunctionError(
        'IdentityError',
        'You cannot change your own property access.',
        'forbidden',
        403,
      )
    })
    const alex = {
      id: 'member-3',
      userId: 'user-3',
      name: 'Alex Lee',
      email: 'alex@example.com',
      role: 'PropertyManager' as const,
    }
    return (
      <>
        <Button onClick={() => setMember(alex)}>Edit Alex</Button>
        <MemberAccessSheet
          {...props}
          member={member}
          onClose={() => setMember(null)}
          saveAction={save}
        />
      </>
    )
  },
  play: async ({ canvas }) => {
    const body = within(await sheet())
    const refusal = /cannot change your own property access/i
    await userEvent.click(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' }))
    await userEvent.click(body.getByRole('button', { name: 'Save access' }))
    expect(await body.findByText(refusal)).toBeVisible()
    await userEvent.click(body.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    await userEvent.click(canvas.getByRole('button', { name: 'Edit Alex' }))
    const next = within(await sheet())
    expect(next.getByText('Edit access for Alex Lee')).toBeVisible()
    expect(next.getByText('No changes yet.')).toBeVisible()
    expect(next.queryByText(refusal)).toBeNull()
  },
}

export const ReadOnlyRemoval: Story = {
  args: { canRemove: false },
  play: async () => {
    const body = within(await sheet())
    expect(body.queryByRole('button', { name: 'Remove' })).toBeNull()
  },
}

/** Removing a member from the sheet confirms first, then closes the sheet. */
const removeSpy = fn()
export const RemoveFromTheSheet: Story = {
  args: {
    onClose: fn(),
    removeMemberAction: mockAction<RemoveInput>(async (input) => {
      removeSpy(input)
    }),
  },
  play: async ({ args }) => {
    removeSpy.mockClear()
    const body = within(await sheet())
    await userEvent.click(body.getByRole('button', { name: 'Remove' }))
    const confirm = await within(document.body).findByRole('button', {
      name: 'Remove member',
    })
    await userEvent.click(confirm)
    await waitFor(() =>
      expect(removeSpy).toHaveBeenCalledWith({ data: { memberId: 'member-2' } }),
    )
    await waitFor(() => expect(args.onClose).toHaveBeenCalled())
  },
}

const refreshSpy = fn()
/**
 * The draft is measured against what the server held when the sheet opened. A
 * refetch that goes pending, another admin's grant and a failed read all move
 * the route's live reads under it: none may discard the draft or change what
 * Save sends.
 */
export const DraftSurvivesRefreshingReads: Story = {
  args: {
    saveAction: saveAction(async (input) => {
      refreshSpy(input)
    }),
  },
  render: (args) => <RefreshingSheet {...args} />,
  play: async ({ canvasElement }) => {
    refreshSpy.mockClear()
    const body = within(await sheet())
    const marker = within(canvasElement).getByTestId('live-reads')
    await userEvent.click(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' }))
    expect(
      body.getByText('Gives Maria access to Harbour Cafe Burgas.'),
    ).toBeInTheDocument()

    // Another admin grants Rila Lodge: the route adds a read for it, still pending.
    liveReads.set({
      currentPropertyIds: ['p1', 'p2', 'p5'],
      responsibility: { status: 'loading' },
    })
    await waitFor(() => expect(marker).toHaveTextContent('loading:p1,p2,p5'))
    expect(body.queryByText('Loading access…')).toBeNull()
    expect(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' })).toBeChecked()
    expect(
      body.getByText('Gives Maria access to Harbour Cafe Burgas.'),
    ).toBeInTheDocument()

    liveReads.set({
      currentPropertyIds: ['p1', 'p2', 'p5'],
      responsibility: { status: 'ready', responsibleIds: ['p1'] },
    })
    await waitFor(() => expect(marker).toHaveTextContent('ready:p1,p2,p5'))
    expect(body.queryByText(/Rila Lodge\./)).toBeNull()
    expect(body.getByRole('checkbox', { name: 'Harbour Cafe Burgas' })).toBeChecked()

    // A later refetch of the responsible managers fails.
    liveReads.set({
      currentPropertyIds: ['p1', 'p2', 'p5'],
      responsibility: { status: 'unavailable' },
    })
    await waitFor(() => expect(marker).toHaveTextContent('unavailable:p1,p2,p5'))
    expect(
      body.getByRole('switch', { name: 'Review alerts for Meridian Sofia' }),
    ).toBeChecked()
    // No responsibility change is summarised (the switches' own names say it too).
    expect(body.queryByText(/(?:adds|removes) Maria .*review alerts/i)).toBeNull()
    expect(body.getByText('Gives Maria access to Harbour Cafe Burgas.')).toBeVisible()

    await userEvent.click(body.getByRole('button', { name: 'Save access' }))
    await waitFor(() =>
      expect(refreshSpy).toHaveBeenCalledWith({
        memberId: 'member-2',
        userId: 'user-2',
        grantPropertyIds: ['p3'],
        revokePropertyIds: [],
        responsibleOnPropertyIds: [],
        responsibleOffPropertyIds: [],
      }),
    )
  },
}

/** A refetch that fails on an untouched sheet does not make Save appear. */
export const FailedRefetchChangesNothing: Story = {
  render: (args) => <RefreshingSheet {...args} />,
  play: async ({ canvasElement }) => {
    const body = within(await sheet())
    const marker = within(canvasElement).getByTestId('live-reads')
    liveReads.set({
      currentPropertyIds: ['p1', 'p2'],
      responsibility: { status: 'unavailable' },
    })
    await waitFor(() => expect(marker).toHaveTextContent('unavailable:p1,p2'))
    expect(body.getByText('No changes yet.')).toBeInTheDocument()
    expect(body.getByRole('button', { name: 'Save access' })).toBeDisabled()
  },
}

export const KeepOneProperty: Story = {
  args: { currentPropertyIds: ['p1'] },
  play: async () => {
    const body = within(await sheet())
    await userEvent.click(body.getByRole('checkbox', { name: 'Meridian Sofia' }))
    expect(body.getByRole('button', { name: 'Save access' })).toBeDisabled()
    await userEvent.click(body.getByRole('checkbox', { name: 'Varna Beach' }))
    expect(body.getByRole('button', { name: 'Save access' })).toBeEnabled()
  },
}
