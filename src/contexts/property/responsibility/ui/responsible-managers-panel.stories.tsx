// code-health-09: Portal and Property each had their own byte-for-byte copy of
// this card. These stories exercise the panel both consolidated onto — the
// "needs a manager" alert, an ineligible-but-still-assigned row staying
// removable while blocked from re-adding, and the Save button's dirty gate —
// so a regression here is caught once instead of twice.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { PropertyRecoveryAlerts } from '../../lifecycle/ui/property-recovery-alerts'
import { TeamReviewAlerts } from './team-review-alerts'
import {
  ResponsibleManagersPanel,
  type ResponsibleManagersPanelState,
} from './responsible-managers-panel'

const MEMBERS = [
  { userId: 'user-1', name: 'Avery Morgan', email: 'avery@example.com' },
  { userId: 'user-2', name: 'Jordan Blake', email: 'jordan@example.com' },
  { userId: 'user-3', name: 'Riley Chen', email: 'riley@example.com' },
]

const ASSIGNED = {
  assignments: [{ userId: 'user-1' }],
  eligibleManagers: MEMBERS,
  revision: 1,
  responsibilityNeeded: false,
}
const ONLY_AVERY = { ...ASSIGNED, eligibleManagers: [{ userId: 'user-1' }] }

const COPY = {
  description: 'Choosing someone here doesn’t give them access to the property.',
  alertTitle: 'No one is responsible',
  alertDescription:
    'Choose at least one manager, so someone hears about this portal’s private feedback.',
}

const meta: Meta<typeof ResponsibleManagersPanel> = {
  title: 'Features/ResponsibleManagers/ResponsibleManagersPanel',
  component: ResponsibleManagersPanel,
  tags: ['autodocs'],
  args: {
    members: MEMBERS,
    disabled: false,
    isPending: false,
    error: null,
    headingLevel: 'h3',
    idPrefix: 'responsible-manager',
    copy: COPY,
    onSave: async () => undefined,
  },
}
export default meta
type Story = StoryObj<typeof ResponsibleManagersPanel>

const saveAlerts = fn(async () => {})

export const MissingRecipientsCannotBeChangedByGuessing: Story = {
  args: {
    members: [...MEMBERS.slice(0, 1), { userId: 'user-2', name: ' ', email: '' }],
    state: {
      assignments: [{ userId: 'user-2' }],
      eligibleManagers: [...MEMBERS, { userId: 'user-4' }],
      revision: 3,
      responsibilityNeeded: false,
    },
    onSave: saveAlerts,
  },
  play: async ({ canvas, userEvent }) => {
    saveAlerts.mockClear()
    const unnamed = canvas.getAllByRole('checkbox', { name: /Another manager/ })
    expect(unnamed).toHaveLength(3)
    for (const option of unnamed) expect(option).toBeDisabled()
    expect(canvas.getByText(/Refresh the page/)).toBeVisible()
    await userEvent.click(canvas.getByRole('checkbox', { name: /Avery/ }))
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save responsible managers' }),
    )
    expect(saveAlerts).toHaveBeenCalledWith(['user-1', 'user-2'], 3)
  },
}

export const RecipientDetailsDisappearDuringEdit: Story = {
  args: {
    state: {
      assignments: [{ userId: 'user-1' }],
      eligibleManagers: MEMBERS,
      revision: 3,
      responsibilityNeeded: false,
    },
  },
  render: function ChangingDirectory(props) {
    const [members, setMembers] = useState(MEMBERS)
    return (
      <>
        <Button onClick={() => setMembers(MEMBERS.slice(0, 1))}>Refresh directory</Button>
        <ResponsibleManagersPanel {...props} members={members} />
      </>
    )
  },
  play: async ({ canvas, userEvent }) => {
    const save = canvas.getByRole('button', { name: 'Save responsible managers' })
    await userEvent.click(canvas.getByRole('checkbox', { name: /Jordan/ }))
    expect(save).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh directory' }))
    expect(save).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))
    expect(canvas.getByRole('checkbox', { name: /Avery/ })).toBeChecked()
    for (const option of canvas.getAllByRole('checkbox', { name: /Another manager/ })) {
      expect(option).not.toBeChecked()
      expect(option).toBeDisabled()
    }
  },
}

export const TeamReplacesFormerRecipients: Story = {
  render: () => (
    <TeamReviewAlerts
      propertyId="riverside"
      state={{
        assignments: [{ userId: 'user-2' }, { userId: 'retired' }],
        eligibleManagers: [{ userId: 'user-1' }, { userId: 'user-3' }],
        revision: 5,
        responsibilityNeeded: false,
      }}
      members={MEMBERS}
      disabled={false}
      update={Object.assign(saveAlerts, {
        isPending: false,
        error: null,
        isSuccess: false,
        data: null,
      })}
    />
  ),
  play: async ({ canvasElement }) => {
    saveAlerts.mockClear()
    const canvas = within(canvasElement)
    expect(canvas.getByText(/Review alerts go to account admins/)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Change review alerts' }))
    const body = within(document.body)
    const dialog = within(
      await body.findByRole('dialog', { name: 'Who gets review alerts?' }),
    )
    expect(dialog.queryByRole('checkbox', { name: /Jordan Blake/ })).toBeNull()
    const save = dialog.getByRole('button', { name: 'Save review alerts' })
    expect(save).toBeDisabled()
    await userEvent.click(dialog.getByRole('checkbox', { name: /Avery Morgan/ }))
    await userEvent.click(save)
    await waitFor(() =>
      expect(saveAlerts).toHaveBeenCalledWith({
        data: {
          propertyId: 'riverside',
          managerUserIds: ['user-1'],
          expectedRevision: 5,
        },
      }),
    )
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  },
}

export const AssignedNoAlert: Story = {
  args: { state: ASSIGNED },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByText('No one is responsible')).not.toBeInTheDocument()
    await expect(canvas.getByRole('checkbox', { name: /Avery Morgan/i })).toBeChecked()
    await expect(
      canvas.getByRole('button', { name: /save responsible managers/i }),
    ).toBeDisabled()
  },
}

export const NeedsAManager: Story = {
  args: {
    state: {
      assignments: [],
      eligibleManagers: [
        { userId: 'user-1' },
        { userId: 'user-2' },
        { userId: 'user-3' },
      ],
      revision: 1,
      responsibilityNeeded: true,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('No one is responsible')).toBeInTheDocument()
    await expect(canvas.getByText(COPY.alertDescription)).toBeInTheDocument()
  },
}

/**
 * `user-2` was assigned while eligible and lost eligibility since (its
 * `eligibleManagers` entry is gone). It must stay visible and checked, be
 * removable, and never become re-checkable — the same "capture a drift, don't
 * hide it" rule the checkbox `disabled` expression enforces for both callers.
 */
export const AssignedButNoLongerEligible: Story = {
  args: {
    state: {
      assignments: [{ userId: 'user-1' }, { userId: 'user-2' }],
      eligibleManagers: [{ userId: 'user-1' }, { userId: 'user-3' }],
      revision: 1,
      responsibilityNeeded: false,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const staleAssignee = canvas.getByRole('checkbox', { name: /Jordan Blake/i })
    await expect(staleAssignee).toBeChecked()
    await expect(
      canvas.getByText(/can no longer be chosen\. clear the checkbox to remove/i),
    ).toBeInTheDocument()

    await userEvent.click(staleAssignee)
    await expect(staleAssignee).not.toBeChecked()
    await expect(staleAssignee).toBeDisabled()
  },
}

export const SaveEnabledOnlyAfterAChange: Story = {
  args: { state: ASSIGNED },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const save = canvas.getByRole('button', { name: /save responsible managers/i })
    await expect(save).toBeDisabled()

    await userEvent.click(canvas.getByRole('checkbox', { name: /Jordan Blake/i }))
    await expect(save).toBeEnabled()
  },
}

export const SavePending: Story = {
  args: {
    state: ONLY_AVERY,
    isPending: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: /saving/i })).toBeDisabled()
  },
}

const REFUSAL = 'Responsible managers could not be saved.'

function useRefusedSave() {
  const save = useActionMutation(async () => {
    throw new ServerFunctionError('ResponsibleManagersError', REFUSAL, 'conflict', 409)
  })
  return { onSave: save, isPending: save.isPending, error: save.error }
}

export const SaveFailed: Story = {
  args: { state: ASSIGNED },
  render: function RefusedPanel(props) {
    const save = useRefusedSave()
    return <ResponsibleManagersPanel {...props} {...save} />
  },
  play: async ({ canvas }) => {
    await userEvent.click(checkbox(canvas, JORDAN))
    await press(canvas, SAVE)
    expect(await canvas.findByText(REFUSAL)).toBeVisible()
  },
}

/** Property's page heading is one level higher than Portal's (h2 vs h3). */
export const PropertyHeadingLevel: Story = {
  args: {
    headingLevel: 'h2',
    idPrefix: 'property-responsible-manager',
    state: ONLY_AVERY,
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('heading', {
        level: 2,
        name: 'Responsible managers',
      }),
    ).toBeInTheDocument()
  },
}

/**
 * In the portal editor the section title already says "Responsible", so the
 * panel draws no heading of its own; the names sit at the start of each row,
 * beside their checkbox (the Label primitive centres its items otherwise).
 */
export const NoHeadingInsideTheEditor: Story = {
  args: {
    headingLevel: null,
    state: ONLY_AVERY,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('heading')).not.toBeInTheDocument()
    await expect(canvas.getByText('Avery Morgan').closest('label')).toHaveClass(
      'items-start',
    )
  },
}

const onDirtyChange = fn<(dirty: boolean) => void>()

/** A page hears when ticks wait for Save, so its leave guard can ask before they are lost. */
export const TellsThePageWhenTicksWaitForSave: Story = {
  args: {
    onDirtyChange,
    state: {
      assignments: [{ userId: 'user-1' }],
      eligibleManagers: [{ userId: 'user-1' }, { userId: 'user-2' }],
      revision: 1,
      responsibilityNeeded: false,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await userEvent.click(canvas.getByRole('checkbox', { name: /Jordan Blake/i }))
    await expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await userEvent.click(canvas.getByRole('checkbox', { name: /Jordan Blake/i }))
    await expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  },
}

/** Reset puts the saved managers back, and shows only once the choice changed. */
export const ResetPutsTheSavedManagersBack: Story = {
  args: { state: ASSIGNED },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()

    await userEvent.click(canvas.getByRole('checkbox', { name: /Jordan Blake/i }))
    const buttons = canvas.getAllByRole('button').map((button) => button.textContent)
    await expect(buttons).toEqual(['Reset', 'Save responsible managers'])
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))

    await expect(
      canvas.getByRole('checkbox', { name: /Jordan Blake/i }),
    ).not.toBeChecked()
    await expect(canvas.getByRole('checkbox', { name: /Avery Morgan/i })).toBeChecked()
    await expect(
      canvas.getByRole('button', { name: /save responsible managers/i }),
    ).toBeDisabled()
  },
}

// ── A selection edited across a refresh ─────────────────────────────────
//
// The stories above hand the panel one fixed `state`. These put it where the
// Property people tab and the Portal editor put it: under a query that can
// re-read, with a save that is a real `useActionMutation`. The server is the
// revision fence of `property-responsible-manager.repository.ts`: a save names
// the revision it was made against and is refused once another save has landed.

type ManagersSave = Readonly<{
  managerUserIds: readonly string[]
  expectedRevision: number
}>

const MANAGERS_KEY = ['story', 'responsible-managers'] as const
const CHANGED_SINCE = 'responsible managers changed; reload them'
const INELIGIBLE = 'One or more selected managers can no longer receive review alerts.'
/** The story's two stand-ins for another admin: one whose save the page re-reads, one it does not hear of. */
const ANOTHER_ADMIN_SAVES = 'Another admin saves Avery and Riley'
const ANOTHER_ADMIN_SAVES_UNTOLD = 'Another admin saves, and this page is not told'

function makeManagersServer() {
  const held = { managerUserIds: ['user-1'], revision: 5 }
  const received: ManagersSave[] = []
  const lostAccess = new Set<string>()
  return {
    held,
    received,
    lostAccess,
    read: async (): Promise<ResponsibleManagersPanelState> => ({
      assignments: held.managerUserIds.map((userId) => ({ userId })),
      eligibleManagers: MEMBERS.filter(({ userId }) => !lostAccess.has(userId)).map(
        ({ userId }) => ({ userId }),
      ),
      revision: held.revision,
      responsibilityNeeded: false,
    }),
    save: async (save: ManagersSave): Promise<void> => {
      received.push(save)
      if (save.managerUserIds.some((id) => lostAccess.has(id))) {
        throw new ServerFunctionError(
          'PropertyError',
          INELIGIBLE,
          'responsible_manager_ineligible',
          400,
        )
      }
      if (save.expectedRevision !== held.revision) {
        throw new ServerFunctionError(
          'PropertyError',
          CHANGED_SINCE,
          'revision_conflict',
          409,
        )
      }
      held.managerUserIds = [...save.managerUserIds]
      held.revision += 1
    },
    /** Another admin's save, from another browser. */
    saveFromElsewhere: (managerUserIds: string[]) => {
      held.managerUserIds = managerUserIds
      held.revision += 1
    },
  }
}

let managersServer = makeManagersServer()

/**
 * The page's wiring around the panel, as `settings/people.tsx` has it: a save
 * that landed re-reads the managers, and so does one the server refused (the
 * route's own wiring is tested beside it, `settings/-people.test.ts`). The
 * buttons stand in for what the play cannot cause through the panel: another
 * admin's save (Avery and Riley, whoever was there before), with or without the
 * re-read a window refocus triggers once the read is 30 seconds old.
 */
function RefreshedUnderAnEdit() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: MANAGERS_KEY,
    queryFn: () => managersServer.read(),
  })
  const update = useActionMutation((save: ManagersSave) => managersServer.save(save), {
    invalidateKeys: [[...MANAGERS_KEY]],
    onError: () => void queryClient.invalidateQueries({ queryKey: MANAGERS_KEY }),
  })
  if (!data) return null
  return (
    <>
      <ResponsibleManagersPanel
        state={data}
        members={MEMBERS}
        disabled={false}
        isPending={update.isPending}
        error={update.error}
        headingLevel="h3"
        idPrefix="responsible-manager"
        copy={COPY}
        onSave={(managerUserIds, expectedRevision) =>
          update({ managerUserIds, expectedRevision })
        }
      />
      <p>Read at revision {data.revision}</p>
      <Button
        type="button"
        variant="outline"
        className="h-auto max-w-full py-2 whitespace-normal"
        onClick={() => {
          managersServer.saveFromElsewhere(['user-1', 'user-3'])
          void queryClient.invalidateQueries({ queryKey: MANAGERS_KEY })
        }}
      >
        {ANOTHER_ADMIN_SAVES}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-auto max-w-full py-2 whitespace-normal"
        onClick={() => managersServer.saveFromElsewhere(['user-1', 'user-3'])}
      >
        {ANOTHER_ADMIN_SAVES_UNTOLD}
      </Button>
    </>
  )
}

// ── The steps the three stories below share ──────────────────────

/** The three stories below: one host, and a server started afresh for each. */
const refreshedUnderAnEdit = {
  render: () => <RefreshedUnderAnEdit />,
  beforeEach: () => {
    managersServer = makeManagersServer()
  },
} satisfies Story

type Canvas = ReturnType<typeof within>

const AVERY = /Avery Morgan/i
const JORDAN = /Jordan Blake/i
const RILEY = /Riley Chen/i
const SAVE = /save responsible managers/i

const checkbox = (canvas: Canvas, name: RegExp) => canvas.getByRole('checkbox', { name })
const button = (canvas: Canvas, name: string | RegExp) =>
  canvas.getByRole('button', { name })
const press = (canvas: Canvas, name: string | RegExp) =>
  userEvent.click(button(canvas, name))

// The property can refresh while the dialog is open. The directory hasn't
// picked up Jordan yet. It still knows Riley's name after access changes.
let teamClient: QueryClient
function TeamWithStaleDirectory() {
  const { data, isError, refetch } = useQuery(
    {
      queryKey: MANAGERS_KEY,
      queryFn: () => managersServer.read(),
      retry: false,
    },
    teamClient,
  )
  const update = useActionMutation(
    (input: { data: ManagersSave }) => managersServer.save(input.data),
    { onError: () => teamClient.invalidateQueries({ queryKey: MANAGERS_KEY }) },
  )
  if (!data) return null
  const members = MEMBERS.filter((row) => row.userId !== 'user-2')
  return (
    <TeamReviewAlerts
      propertyId="riverside"
      state={data}
      members={members}
      refreshError={
        isError ? <Button onClick={() => void refetch()}>Try again</Button> : null
      }
      disabled={false}
      update={update}
    />
  )
}

const changingTeam = {
  render: () => <TeamWithStaleDirectory />,
  beforeEach: () => {
    managersServer = makeManagersServer()
    teamClient = new QueryClient()
    return () => teamClient.clear()
  },
} satisfies Story

async function openAlertsDialog(canvas: Canvas, name = 'Change review alerts') {
  await userEvent.click(await canvas.findByRole('button', { name }))
  return within(
    await within(document.body).findByRole('dialog', { name: 'Who gets review alerts?' }),
  )
}

async function closeAlertsDialog() {
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
}

export const RestoreShowsOnlyTheCurrentRefusal: Story = {
  render: function Restore() {
    const save = useRefusedSave()
    return <PropertyRecoveryAlerts state={ASSIGNED} members={MEMBERS} {...save} />
  },
  play: async ({ canvas }) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const dialog = await openAlertsDialog(canvas, 'Who gets review alerts?')
      expect(dialog.queryByText(REFUSAL)).toBeNull()
      await userEvent.click(checkbox(dialog, JORDAN))
      await press(dialog, 'Save review alerts')
      expect(await dialog.findByText(REFUSAL)).toBeVisible()
      await closeAlertsDialog()
    }
  },
}

export const LostAccessDoesNotClearReviewAlerts: Story = {
  ...changingTeam,
  play: async ({ canvas }) => {
    const dialog = await openAlertsDialog(canvas)
    await userEvent.click(checkbox(dialog, AVERY))
    await userEvent.click(checkbox(dialog, RILEY))
    managersServer.lostAccess.add('user-3')
    await teamClient.invalidateQueries({ queryKey: MANAGERS_KEY })

    await expect(await dialog.findByText(/can no longer be chosen/)).toBeVisible()
    await expect(checkbox(dialog, RILEY)).toBeChecked()
    await press(dialog, 'Save review alerts')
    await expect(await dialog.findByText(INELIGIBLE)).toBeVisible()
    expect(managersServer.received).toEqual([
      { propertyId: 'riverside', managerUserIds: ['user-3'], expectedRevision: 5 },
    ])
    expect(managersServer.held.managerUserIds).toEqual(['user-1'])
    await press(dialog, 'Reset')
    await expect(checkbox(dialog, AVERY)).toBeChecked()
    expect(dialog.queryByText(INELIGIBLE)).toBeNull()
    await closeAlertsDialog()
    const reopened = await openAlertsDialog(canvas)
    expect(checkbox(reopened, AVERY)).toBeChecked()
    expect(reopened.queryByText(INELIGIBLE)).toBeNull()
  },
}

async function editWhileAnotherManagerSaves(canvas: Canvas) {
  const dialog = await openAlertsDialog(canvas)
  await userEvent.click(checkbox(dialog, RILEY))
  managersServer.saveFromElsewhere(['user-1', 'user-2'])
  return dialog
}

export const FailedRefreshKeepsTheRefusedEdit: Story = {
  ...changingTeam,
  play: async ({ canvas }) => {
    const dialog = await editWhileAnotherManagerSaves(canvas)
    const read = managersServer.read
    managersServer.read = async () => {
      throw new Error('Offline')
    }
    await press(dialog, 'Save review alerts')
    await expect(await dialog.findByText(CHANGED_SINCE)).toBeVisible()
    expect(checkbox(dialog, RILEY)).toBeChecked()
    expect(button(dialog, 'Save review alerts')).toBeDisabled()
    managersServer.read = read
    await press(dialog, 'Try again')
    await waitFor(() => expect(checkbox(dialog, RILEY)).toBeEnabled())
    expect(checkbox(dialog, RILEY)).toBeChecked()
    await press(dialog, 'Reset')
    expect(checkbox(dialog, /Another manager/)).toBeChecked()
    expect(checkbox(dialog, RILEY)).not.toBeChecked()
    await closeAlertsDialog()
  },
}

export const ResetKeepsANewRecipientMissingFromTheDirectory: Story = {
  ...changingTeam,
  play: async ({ canvas }) => {
    const dialog = await editWhileAnotherManagerSaves(canvas)
    await press(dialog, 'Save review alerts')
    await expect(await dialog.findByText(CHANGED_SINCE)).toBeVisible()

    await press(dialog, 'Reset')
    await expect(checkbox(dialog, /Another manager/)).toBeChecked()
    await userEvent.click(checkbox(dialog, RILEY))
    await press(dialog, 'Save review alerts')
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    expect(managersServer.held).toEqual({
      managerUserIds: ['user-1', 'user-2', 'user-3'],
      revision: 7,
    })
  },
}

/** The admin ticks Jordan, and then another admin saves Avery and Riley. */
async function tickJordanThenAnotherAdminSaves(
  canvasElement: HTMLElement,
  anotherAdminSaves: string,
): Promise<Canvas> {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('checkbox', { name: JORDAN }))
  await press(canvas, anotherAdminSaves)
  return canvas
}

/** The edit as the admin left it: Jordan ticked, Riley not. */
async function expectTheEditKept(canvas: Canvas): Promise<void> {
  await expect(checkbox(canvas, JORDAN)).toBeChecked()
  await expect(checkbox(canvas, RILEY)).not.toBeChecked()
}

/** The save was refused and said so, and Riley is still a responsible manager. */
async function expectRefusedAndRileyKept(canvas: Canvas): Promise<void> {
  await expect(await canvas.findByText(CHANGED_SINCE)).toBeVisible()
  await expect(managersServer.held).toEqual({
    managerUserIds: ['user-1', 'user-3'],
    revision: 6,
  })
}

/** Jordan is ticked on top of the other admin's change, and that save lands. */
async function tickJordanOnTopAndSave(canvas: Canvas): Promise<void> {
  await userEvent.click(checkbox(canvas, JORDAN))
  await press(canvas, SAVE)
  await canvas.findByText('Read at revision 7')
  await expect(managersServer.held).toEqual({
    managerUserIds: ['user-1', 'user-2', 'user-3'],
    revision: 7,
  })
}

/**
 * An admin ticks Jordan; meanwhile another admin adds Riley, and the page
 * re-reads. The edit is kept (Riley's row shows unticked), so saving it as it
 * stands would take Riley off again. It is therefore saved with the revision it
 * was started from: the server refuses it, the admin is told, and Reset shows
 * what the other admin did. It used to be saved with the re-read revision, which
 * the server accepted, and Riley was removed with nothing said.
 */
export const AnEditKeptAcrossARefreshIsRefused: Story = {
  ...refreshedUnderAnEdit,
  play: async ({ canvasElement }) => {
    const canvas = await tickJordanThenAnotherAdminSaves(
      canvasElement,
      ANOTHER_ADMIN_SAVES,
    )
    await canvas.findByText('Read at revision 6')
    // The edit survived the re-read: Jordan ticked, Riley as the admin left her.
    await expectTheEditKept(canvas)

    await press(canvas, SAVE)

    await waitFor(() =>
      expect(managersServer.received).toEqual([
        { managerUserIds: ['user-1', 'user-2'], expectedRevision: 5 },
      ]),
    )
    await expectRefusedAndRileyKept(canvas)

    // Reset shows the other admin's change, and the next edit is made on top of it.
    await press(canvas, 'Reset')
    await expect(checkbox(canvas, RILEY)).toBeChecked()
    await tickJordanOnTopAndSave(canvas)
    await expect(button(canvas, SAVE)).toBeDisabled()

    // The saved edit is spent. When someone else changes the managers later,
    // the panel shows their change; it does not bring the old edit back as an
    // unsaved one.
    await press(canvas, ANOTHER_ADMIN_SAVES)
    await canvas.findByText('Read at revision 8')
    await expect(checkbox(canvas, JORDAN)).not.toBeChecked()
    await expect(button(canvas, SAVE)).toBeDisabled()
  },
}

/**
 * The edit goes on after the re-read: the admin ticked Jordan, another admin
 * added Riley, and the admin then unticks Avery as well. The selection still
 * has not seen Riley, so it is still saved with the revision it was started
 * from and still refused. Taking the re-read as the base at that second change
 * would send it with the newer revision, and Riley would be removed.
 */
export const AChangeMadeAfterTheRefreshIsStillRefused: Story = {
  ...refreshedUnderAnEdit,
  play: async ({ canvasElement }) => {
    const canvas = await tickJordanThenAnotherAdminSaves(
      canvasElement,
      ANOTHER_ADMIN_SAVES,
    )
    await canvas.findByText('Read at revision 6')

    await userEvent.click(checkbox(canvas, AVERY))
    await press(canvas, SAVE)

    await waitFor(() =>
      expect(managersServer.received).toEqual([
        { managerUserIds: ['user-2'], expectedRevision: 5 },
      ]),
    )
    await expectRefusedAndRileyKept(canvas)
  },
}

/**
 * The other admin's save has not reached this page: nothing re-read, and the
 * read is still fresh. The save is refused all the same, and the page re-reads
 * the managers on that refusal. The panel keeps the refused edit over the new
 * read, and Reset now shows Riley, so the next save is made on top of her.
 * Without that read, Reset put back the managers the page already had and
 * every further save was refused the same way.
 */
export const ARefusedSaveReReadsTheManagers: Story = {
  ...refreshedUnderAnEdit,
  play: async ({ canvasElement }) => {
    const canvas = await tickJordanThenAnotherAdminSaves(
      canvasElement,
      ANOTHER_ADMIN_SAVES_UNTOLD,
    )
    await expect(canvas.getByText('Read at revision 5')).toBeVisible()

    await press(canvas, SAVE)

    await expect(await canvas.findByText(CHANGED_SINCE)).toBeVisible()
    await canvas.findByText('Read at revision 6')
    // The refused edit is kept as the admin left it, for them to judge.
    await expectTheEditKept(canvas)

    await press(canvas, 'Reset')
    await expect(checkbox(canvas, RILEY)).toBeChecked()
    await expect(checkbox(canvas, JORDAN)).not.toBeChecked()

    await tickJordanOnTopAndSave(canvas)
  },
}
