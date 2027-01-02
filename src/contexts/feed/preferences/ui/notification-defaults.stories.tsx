import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { NotificationPreference } from '#/contexts/feed/public-api'
import { settingsStoryLayout } from './notification-settings.stories.layout'
import { NotificationsSettingsPage } from './notifications-settings-page'
import { NotificationRecipients } from './notification-recipients'
import type { QuietHoursUpdate } from './notification-quiet-hours-card'
import {
  PROPERTY_ID,
  OTHER_PROPERTY_ID,
  THIRD_PROPERTY_ID,
  properties,
  preference,
  preferences,
  asAction,
  updatePreferenceMock,
  updateDefaultMock,
  resetPropertyCategoryMock,
  updateQuietHoursMock,
  override,
  type ResetInput,
  settingsArgs,
} from './notification-settings.stories.fixtures'

const meta = {
  title: 'Settings/My notification defaults',
  component: NotificationsSettingsPage,
  ...settingsStoryLayout,
  args: settingsArgs,
} satisfies Meta<typeof NotificationsSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

/** The toast carrying `message`, once it has entered (sonner animates it in). */
async function expectToast(message: string): Promise<void> {
  const text = await within(document.body).findByText(message)
  await waitFor(() => expect(text).toBeVisible())
}

const expectNoDialog = () =>
  waitFor(() => expect(within(document.body).queryByRole('alertdialog')).toBeNull())

const MAKE_WORKFLOW_DEFAULT = 'Workflow and collaboration: Make this my default'
const DEFAULT_SAVED = 'Now your default for every property without its own setting'

/**
 * Both of Workflow's channels saved as the person's default, in-app first,
 * each with the answer this property shows: in-app on, email off.
 */
function expectWorkflowSavedAsDefault() {
  expect(updatePreferenceMock).toHaveBeenCalledTimes(2)
  expect(updatePreferenceMock).toHaveBeenNthCalledWith(1, {
    data: expect.objectContaining({
      propertyId: PROPERTY_ID,
      category: 'workflow_collaboration',
      channel: 'in_app',
      enabled: true,
      applyToAllProperties: true,
    }),
  })
  expect(updatePreferenceMock).toHaveBeenNthCalledWith(2, {
    data: expect.objectContaining({
      propertyId: PROPERTY_ID,
      category: 'workflow_collaboration',
      channel: 'email',
      enabled: false,
      applyToAllProperties: true,
    }),
  })
}

async function makeDefaultWithoutReset(button: HTMLElement) {
  await userEvent.click(button)
  expect(within(document.body).queryByRole('alertdialog')).toBeNull()
  await expectToast(DEFAULT_SAVED)
  expectWorkflowSavedAsDefault()
  expect(resetPropertyCategoryMock).not.toHaveBeenCalled()
}

/**
 * The gap this closes: a Property added or reassigned after the person
 * configured everything else had no row at all and fell through to the
 * versioned defaults — urgent email, immediately, at 03:00. The answer here
 * becomes the person's default, both channels, and nothing is asked. No other
 * property has a setting of its own, so there is nothing to reset either.
 */
export const MakesACategoryMyDefault: Story = {
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    resetPropertyCategoryMock.mockClear()
    const canvas = within(canvasElement)
    const button = canvas.getByRole('button', { name: MAKE_WORKFLOW_DEFAULT })
    // It says what a property without its own setting gets, so it is not a leap.
    expect(button).toHaveAccessibleDescription(
      'A new property gets in-app on, email off.',
    )
    expect(
      canvas.queryByRole('button', { name: /^Workflow and collaboration: Reset / }),
    ).toBeNull()

    await makeDefaultWithoutReset(button)
  },
}

/**
 * With one property there is nobody else to apply it to, but the default is
 * still what the next property gets. The button used to be dimmed here.
 */
export const OnePropertyCanStillMakeADefault: Story = {
  args: { properties: properties.slice(0, 1) },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    const button = within(canvasElement).getByRole('button', {
      name: MAKE_WORKFLOW_DEFAULT,
    })
    expect(button).toBeEnabled()

    await userEvent.click(button)
    await expectToast(DEFAULT_SAVED)
    expectWorkflowSavedAsDefault()
  },
}

/** A row `propertyId` has of its own, which a default leaves alone (D7). */
const preferenceAt = (
  propertyId: string,
  overrides: Partial<NotificationPreference> & Pick<NotificationPreference, 'category'>,
): NotificationPreference =>
  ({
    ...preference(overrides),
    id: `pref-${propertyId}-${overrides.category}-${overrides.channel ?? 'email'}`,
    propertyId,
  }) as unknown as NotificationPreference

/** Workflow in-app switched off at Second Property, as a mute from the bell leaves it. */
const mutedAtSecondProperty: readonly NotificationPreference[] = [
  ...preferences,
  preferenceAt(OTHER_PROPERTY_ID, {
    category: 'workflow_collaboration',
    channel: 'in_app',
    enabled: false,
  }),
]

/**
 * D7: exceptions stay when a default changes. Making a default used to replace
 * every other property's own setting, a mute from the bell included; now it
 * leaves them as they are, says which, and asks nothing.
 */
export const MakingADefaultKeepsAMute: Story = {
  args: { preferences: mutedAtSecondProperty },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    resetPropertyCategoryMock.mockClear()
    const button = within(canvasElement).getByRole('button', {
      name: MAKE_WORKFLOW_DEFAULT,
    })
    expect(button).toHaveAccessibleDescription(
      'A new property gets in-app on, email off. Second Property keeps its own setting, including a mute from the notification bell.',
    )

    await makeDefaultWithoutReset(button)
  },
}

/**
 * Ending another property's own setting is a choice of its own, and it asks
 * first: the question names the property and the mute it would undo. Keeping
 * them changes nothing.
 */
export const ResettingAMuteAsksFirst: Story = {
  args: { preferences: mutedAtSecondProperty },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    resetPropertyCategoryMock.mockClear()
    const reset = within(canvasElement).getByRole('button', {
      name: 'Workflow and collaboration: Reset it to my default',
    })
    expect(reset).toHaveTextContent('Reset it to my default')

    await userEvent.click(reset)
    const dialog = await within(document.body).findByRole('alertdialog', {
      name: 'Use your defaults for these notifications?',
    })
    expect(dialog).toHaveTextContent('Second Property · Workflow and collaboration')
    expect(dialog).toHaveTextContent('In-app from muted to on')
    expect(dialog).toHaveTextContent('Email already follows your default (off)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await expectNoDialog()
    expect(resetPropertyCategoryMock).not.toHaveBeenCalled()
    expect(updatePreferenceMock).not.toHaveBeenCalled()
  },
}

const threeProperties = [...properties, { id: THIRD_PROPERTY_ID, name: 'Lakeside Lodge' }]

/** Workflow email set differently at Second Property and Lakeside Lodge; neither is a mute. */
const setAtTwoOtherProperties: readonly NotificationPreference[] = [
  ...preferences,
  preferenceAt(OTHER_PROPERTY_ID, {
    category: 'workflow_collaboration',
    channel: 'email',
  }),
  preferenceAt(THIRD_PROPERTY_ID, {
    category: 'workflow_collaboration',
    channel: 'email',
    cadence: 'immediate',
  }),
]

const RESET_BOTH_OTHERS = 'Workflow and collaboration: Reset them to my default'

/** Presses Workflow's reset and returns the question it asks about both. */
async function askToResetBothOthers(canvasElement: HTMLElement): Promise<HTMLElement> {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: RESET_BOTH_OTHERS }),
  )
  return within(document.body).findByRole('alertdialog', {
    name: 'Use your defaults for these notifications?',
  })
}

async function confirmTwoChannelResets(dialog: HTMLElement) {
  expect(resetPropertyCategoryMock).not.toHaveBeenCalled()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Use my defaults' }))
  await expectToast('Selected channels now follow your defaults')
  expect(resetPropertyCategoryMock).toHaveBeenCalledTimes(2)
}

/** Confirmed, every listed property is reset, one request apiece, and nothing else. */
export const ResetsEachListedPropertyOnceConfirmed: Story = {
  args: { properties: threeProperties, preferences: setAtTwoOtherProperties },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    resetPropertyCategoryMock.mockClear()
    const canvas = within(canvasElement)
    // Both are named beneath the default, which keeps them.
    expect(
      canvas.getByRole('button', { name: MAKE_WORKFLOW_DEFAULT }),
    ).toHaveAccessibleDescription(
      'A new property gets in-app on, email off. Second Property and Lakeside Lodge keep their own setting.',
    )
    expect(canvas.getByRole('button', { name: RESET_BOTH_OTHERS })).toHaveTextContent(
      'Reset them to my default',
    )

    const dialog = await askToResetBothOthers(canvasElement)
    expect(dialog).toHaveTextContent('Second Property · Workflow and collaboration')
    expect(dialog).toHaveTextContent('Lakeside Lodge · Workflow and collaboration')
    await confirmTwoChannelResets(dialog)
    expect(resetPropertyCategoryMock).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        propertyId: OTHER_PROPERTY_ID,
        category: 'workflow_collaboration',
        channel: 'email',
      }),
    })
    expect(resetPropertyCategoryMock).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        propertyId: THIRD_PROPERTY_ID,
        category: 'workflow_collaboration',
        channel: 'email',
      }),
    })
    expect(updatePreferenceMock).not.toHaveBeenCalled()
    await expectNoDialog()
  },
}

/** Resets Second Property, then fails at Lakeside Lodge, as a dropped connection would. */
let failing = true
const resetThenFailMock = fn(async (input: ResetInput): Promise<void> => {
  if (input.data.propertyId === THIRD_PROPERTY_ID && failing) {
    failing = false
    throw new Error('Failed to fetch')
  }
})

/**
 * A reset that fails part-way has already reset the properties before it, so
 * it has to say what happened rather than end in silence.
 */
export const AFailedResetSaysSo: Story = {
  args: {
    properties: threeProperties,
    preferences: setAtTwoOtherProperties,
    resetPropertyCategory: asAction(resetThenFailMock),
  },
  play: async ({ canvasElement }) => {
    failing = true
    resetThenFailMock.mockClear()
    const dialog = await askToResetBothOthers(canvasElement)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Use my defaults' }))
    await waitFor(() => expect(resetThenFailMock).toHaveBeenCalledTimes(2))
    const review = within(dialog)
    expect(await review.findByText(/1 of 2 changes saved/)).toBeVisible()
    expect(dialog).not.toHaveTextContent('Second Property')
    expect(dialog).toHaveTextContent('Lakeside Lodge')
    await userEvent.click(review.getByRole('button', { name: 'Try again' }))
    await expectNoDialog()
    expect(resetThenFailMock.mock.calls.map(([input]) => input.data.propertyId)).toEqual([
      OTHER_PROPERTY_ID,
      THIRD_PROPERTY_ID,
      THIRD_PROPERTY_ID,
    ])
  },
}

export const UseMyDefaultHereResetsOnlyThisProperty: Story = {
  args: { preferences: mutedAtSecondProperty },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    resetPropertyCategoryMock.mockClear()
    const canvas = within(canvasElement)
    expect(
      canvas.queryByRole('button', { name: 'Action needed: Use my default here' }),
    ).toBeNull()

    await userEvent.click(
      canvas.getByRole('button', {
        name: 'Workflow and collaboration: Use my default here',
      }),
    )
    const dialog = await within(document.body).findByRole('alertdialog')
    expect(dialog).not.toHaveTextContent('Second Property')
    await confirmTwoChannelResets(dialog)
    for (const channel of ['in_app', 'email']) {
      expect(resetPropertyCategoryMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          propertyId: PROPERTY_ID,
          category: 'workflow_collaboration',
          channel,
        }),
      })
    }
    expect(updatePreferenceMock).not.toHaveBeenCalled()
  },
}

/**
 * Email the Property in view cannot send is not made the default. The email
 * save used to go out anyway, the server refused it for the missing
 * `notification.send_email` capability, and the page reported a failure
 * although in-app had already been saved.
 */
export const MakingADefaultLeavesUnavailableEmailAlone: Story = {
  args: { emailAvailability: 'unavailable' },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()

    await userEvent.click(
      within(canvasElement).getByRole('button', { name: MAKE_WORKFLOW_DEFAULT }),
    )

    await expectToast('In-app is now your default; email is not enabled here')
    expect(updatePreferenceMock).toHaveBeenCalledOnce()
    expect(updatePreferenceMock).toHaveBeenCalledWith({
      data: expect.objectContaining({ channel: 'in_app', applyToAllProperties: true }),
    })
    expect(updatePreferenceMock).not.toHaveBeenCalledWith({
      data: expect.objectContaining({ channel: 'email' }),
    })
  },
}

/** A property with no row of its own shows what it inherits, not a blank. */
export const InheritedDefaultIsWhatANewPropertyGets: Story = {
  args: {
    categoryDefaults: [
      {
        userId: 'user-story',
        organizationId: 'org-story',
        category: 'workflow_collaboration',
        channel: 'email',
        enabled: true,
        cadence: 'daily',
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        updatedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
    ] as never,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('button', { name: MAKE_WORKFLOW_DEFAULT }),
    ).toHaveAccessibleDescription('A new property gets in-app on, email daily at 08:00.')
  },
}

export const PersonalDefaultKeepsPropertyExceptions: Story = {
  args: {
    propertyId: '',
    preferences: mutedAtSecondProperty,
    propertyWindows: [override],
  },
  play: async ({ canvasElement }) => {
    updateDefaultMock.mockClear()
    updatePreferenceMock.mockClear()
    resetPropertyCategoryMock.mockClear()
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('combobox', { name: 'Property: My default, every property' }),
    ).toBeVisible()
    expect(canvas.queryByRole('button', { name: MAKE_WORKFLOW_DEFAULT })).toBeNull()
    await userEvent.click(
      canvas.getByRole('switch', { name: 'Workflow and collaboration: In-app' }),
    )
    await waitFor(() => expect(updateDefaultMock).toHaveBeenCalledOnce())
    expect(updateDefaultMock).toHaveBeenCalledWith({
      data: {
        category: 'workflow_collaboration',
        channel: 'in_app',
        enabled: false,
        cadence: 'daily',
      },
    })
    expect(updatePreferenceMock).not.toHaveBeenCalled()
    expect(resetPropertyCategoryMock).not.toHaveBeenCalled()
    expect(updateQuietHoursMock).not.toHaveBeenCalled()
  },
}

async function confirmOneChannelReset(
  review: ReturnType<typeof within>,
  category: NotificationPreference['category'],
  channel: NotificationPreference['channel'],
) {
  await userEvent.click(review.getByRole('button', { name: 'Use my defaults' }))
  await expectNoDialog()
  expect(resetPropertyCategoryMock).toHaveBeenCalledOnce()
  expect(resetPropertyCategoryMock).toHaveBeenCalledWith({
    data: expect.objectContaining({ propertyId: PROPERTY_ID, category, channel }),
  })
}

export const SelectOnlyOneChannelAndKeepQuietHours: Story = {
  args: {
    propertyId: '',
    preferences: [
      preferenceAt(PROPERTY_ID, {
        category: 'workflow_collaboration',
        channel: 'email',
        enabled: true,
      }),
      preferenceAt(PROPERTY_ID, {
        category: 'workflow_collaboration',
        channel: 'in_app',
        enabled: false,
      }),
      preferenceAt(THIRD_PROPERTY_ID, {
        category: 'workflow_collaboration',
        channel: 'in_app',
        enabled: false,
      }),
    ],
    propertyWindows: [override],
  },
  play: async ({ canvasElement }) => {
    resetPropertyCategoryMock.mockClear()
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Use these there too' }))
    const review = within(await within(document.body).findByRole('alertdialog'))
    expect(review.getAllByRole('checkbox')).toHaveLength(2)
    const muted = review.getByRole('checkbox', { name: 'In-app from muted to on' })
    const email = review.getByRole('checkbox', {
      name: 'Email from daily at 08:00 to off',
    })
    await userEvent.click(muted)
    await userEvent.click(email)
    expect(review.getByRole('button', { name: 'Use my defaults' })).toBeDisabled()
    await userEvent.click(email)
    await confirmOneChannelReset(review, 'workflow_collaboration', 'email')
    expect(updateQuietHoursMock).not.toHaveBeenCalled()
    await userEvent.click(canvas.getByRole('button', { name: 'Review quiet hours' }))
    const quiet = within(await within(document.body).findByRole('alertdialog'))
    expect(quiet.getAllByRole('checkbox')).toHaveLength(1)
    await userEvent.click(quiet.getByRole('button', { name: 'Cancel' }))
    expect(updateQuietHoursMock).not.toHaveBeenCalled()
    await expectNoDialog()
  },
}

export const UnavailableEmailKeptDuringReset: Story = {
  args: {
    propertyId: '',
    emailAvailability: 'unavailable',
    preferences: [
      preferenceAt(PROPERTY_ID, {
        category: 'low_ratings',
        channel: 'in_app',
        enabled: true,
        maxRating: 1,
      }),
      preferenceAt(PROPERTY_ID, {
        category: 'low_ratings',
        channel: 'email',
        enabled: true,
        maxRating: 4,
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    resetPropertyCategoryMock.mockClear()
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Use these there too' }),
    )
    const review = within(await within(document.body).findByRole('alertdialog'))
    expect(review.getAllByRole('checkbox')).toHaveLength(1)
    expect(review.getByText(/unchanged while email is unavailable/)).toBeVisible()
    await confirmOneChannelReset(review, 'low_ratings', 'in_app')
  },
}

export const FirstUrgentOverrideKeepsUnsavedHours: Story = {
  render: function RefetchAfterSave(args) {
    const [windows, setWindows] = useState(args.propertyWindows)
    const updateQuietHours = asAction(async (input: QuietHoursUpdate) => {
      const settings = await updateQuietHoursMock(input)
      const { follow, quietHoursStart, quietHoursEnd, urgentBypassEnabled } = input.data
      setWindows(
        follow
          ? []
          : [
              {
                ...override,
                quietHoursStart: quietHoursStart ?? null,
                quietHoursEnd: quietHoursEnd ?? null,
                urgentBypassEnabled: urgentBypassEnabled ?? false,
              },
            ],
      )
      return settings
    })
    return (
      <NotificationsSettingsPage
        {...args}
        propertyWindows={windows}
        updateQuietHours={updateQuietHours}
      />
    )
  },
  play: async ({ canvasElement }) => {
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    const name = properties[0]!.name
    const start = () => canvas.getByLabelText(`${name}: Quiet from`)
    const end = () => canvas.getByLabelText(`${name}: quiet hours until`)
    const urgent = () =>
      canvas.getByRole('switch', { name: /Let urgent email through anyway at/ })
    const save = () =>
      canvas.getByRole('button', { name: `Save quiet hours for ${name}` })
    await userEvent.click(
      canvas.getByRole('button', { name: 'Use different hours here' }),
    )
    // No window is inherited: setting one starts from these times, unsaved.
    await userEvent.click(
      canvas.getByRole('button', { name: `Set quiet hours for ${name}` }),
    )
    expect(start()).toHaveValue('22:00')
    await userEvent.click(urgent())

    await waitFor(() => expect(urgent()).toBeChecked())
    expect(updateQuietHoursMock).toHaveBeenCalledWith({
      data: {
        propertyId: PROPERTY_ID,
        quietHoursStart: null,
        quietHoursEnd: null,
        urgentBypassEnabled: true,
      },
    })
    expect(start()).toHaveValue('22:00')
    expect(end()).toHaveValue('07:00')
    await userEvent.click(save())
    await waitFor(() => expect(save()).toBeDisabled())
    expect(updateQuietHoursMock).toHaveBeenLastCalledWith({
      data: {
        propertyId: PROPERTY_ID,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        urgentBypassEnabled: true,
      },
    })

    await userEvent.click(
      canvas.getByRole('button', { name: 'Follow my quiet hours here' }),
    )
    const dialog = within(await within(document.body).findByRole('alertdialog'))
    expect(dialog.getByRole('checkbox', { name: /from 22:00–07:00/ })).toBeChecked()
    await userEvent.click(dialog.getByRole('button', { name: 'Use my quiet hours' }))
    await expectNoDialog()
    expect(canvas.getByRole('button', { name: 'Use different hours here' })).toBeVisible()
  },
}

export const ReviewAssignmentIsSeparateFromPortalFeedback: Story = {
  args: { propertyId: OTHER_PROPERTY_ID },
  render: (args) => (
    <NotificationsSettingsPage
      {...args}
      recipients={
        <NotificationRecipients
          propertyId={OTHER_PROPERTY_ID}
          canOpenTeam
          review="You"
          feedback={{
            status: 'ready',
            portals: [
              { portalId: 'desk', name: 'Front desk', recipients: 'Riley Chen' },
              {
                portalId: 'door',
                name: 'Entrance',
                recipients: 'Account admins by default',
              },
            ],
          }}
        />
      }
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const region = canvas.getByRole('region', { name: 'Alert recipients' })
    const recipients = within(region)
    expect(recipients.getByText('You')).toBeVisible()
    expect(recipients.getByText('Riley Chen')).toBeVisible()
    expect(recipients.getByText('Account admins by default')).toBeVisible()
    expect(recipients.queryByRole('switch')).toBeNull()
    expect(
      canvas.getByRole('group', { name: 'Notification choices' }),
    ).not.toContainElement(region)
    expect(canvas.getByRole('link', { name: 'View Team' })).toHaveAttribute(
      'href',
      `/properties/${OTHER_PROPERTY_ID}/people`,
    )
  },
}
