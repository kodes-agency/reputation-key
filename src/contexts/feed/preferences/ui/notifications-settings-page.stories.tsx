import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type {
  NotificationPreference,
  NotificationPropertyDeliveryWindow,
} from '#/contexts/feed/public-api'
import { settingsStoryLayout } from './notification-settings.stories.layout'
import { NotificationsSettingsPage } from './notifications-settings-page'
import {
  PROPERTY_ID,
  OTHER_PROPERTY_ID,
  properties,
  preference,
  preferences,
  userSettings,
  organizationSettings,
  asAction,
  updatePreferenceMock,
  updateQuietHoursMock,
  retryEmailAvailability,
  override,
  type PreferenceInput,
  settingsArgs,
} from './notification-settings.stories.fixtures'

const meta = {
  title: 'Settings/NotificationsSettingsPage',
  component: NotificationsSettingsPage,
  ...settingsStoryLayout,
  args: settingsArgs,
} satisfies Meta<typeof NotificationsSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

export const EmailAllowed: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // No "unavailable" notice, and the email controls are operable.
    expect(canvas.queryByTestId('email-unavailable-notice')).toBeNull()
    const emailSwitch = canvas.getByRole('switch', {
      name: 'Workflow and collaboration: Email',
    })
    expect(emailSwitch).toBeEnabled()
  },
}

/** The settings row a category's heading names. */
function rowNamed(canvasElement: HTMLElement, name: string) {
  const heading = within(canvasElement).getByRole('heading', { name })
  const fieldset = heading.closest('fieldset')
  if (!fieldset) throw new Error(`the ${name} notification fieldset is missing`)
  return fieldset
}

/**
 * Goal notices are live, so each goal gets a row like any other optional
 * category: in-app on by default, email opt-in (ADR 0046). The Google rating
 * goal and the portal goals have a row each (amended 2026-10-17), so muting
 * one never silences the other. They used to share one "Goals" row, and
 * before that a hidden `recognition` category nobody could mute or email.
 */
export const EachGoalHasItsOwnRow: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('heading', { name: 'Goals' })).toBeNull()

    const google = within(rowNamed(canvasElement, 'Google rating goal'))
    expect(google.getByText('Changes to your Google rating goal.')).toBeInTheDocument()
    expect(
      google.getByLabelText('In-app', { selector: '#recognition-in_app' }),
    ).toBeEnabled()
    expect(
      google.getByLabelText('Email', { selector: '#recognition-email' }),
    ).toBeEnabled()

    const portals = within(rowNamed(canvasElement, 'Portal goals'))
    expect(portals.getByText('Monthly results of your portal goals.')).toBeInTheDocument()
    expect(
      portals.getByLabelText('In-app', { selector: '#portal_goals-in_app' }),
    ).toBeEnabled()
    expect(
      portals.getByLabelText('Email', { selector: '#portal_goals-email' }),
    ).toBeEnabled()

    // The Google rating goal's row comes first, the portal goals' right after.
    const headings = canvas
      .getAllByRole('heading', { level: 3 })
      .filter((h) => h.closest('fieldset')?.getAttribute('aria-labelledby') === h.id)
      .map((h) => h.textContent)
    expect(headings.slice(-3)).toEqual([
      'Google rating goal',
      'Portal goals',
      'Customer voice summary',
    ])
    expect(canvas.queryByText(/past awards/i)).toBeNull()
  },
}

/**
 * Switching Portal goals saves the `portal_goals` row and nothing of the
 * Google rating goal's: that is the point of two rows.
 */
export const PortalGoalsSaveTheirOwnRow: Story = {
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    const canvas = within(canvasElement)

    await userEvent.click(canvas.getByRole('switch', { name: 'Portal goals: In-app' }))

    await waitFor(() => expect(updatePreferenceMock).toHaveBeenCalledOnce())
    expect(updatePreferenceMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        propertyId: PROPERTY_ID,
        category: 'portal_goals',
        channel: 'in_app',
        enabled: false,
      }),
    })
    expect(
      canvas.getByRole('switch', { name: 'Google rating goal: In-app' }),
    ).toBeChecked()
  },
}

/**
 * One Goal Program over up to 250 Portals closes its results in the same hour,
 * so goal email is a daily digest only (ADR 0046, amended 2026-09-22), for
 * both goals' rows (amended 2026-10-17). A row saved before that may still say
 * immediate; saving must not send it back.
 */
export const GoalEmailIsDailyOnly: Story = {
  args: {
    preferences: [
      ...preferences.filter(
        (item) => item.category !== 'recognition' && item.category !== 'portal_goals',
      ),
      preference({
        category: 'recognition',
        channel: 'email',
        enabled: false,
        cadence: 'immediate',
      }),
      preference({
        category: 'portal_goals',
        channel: 'email',
        enabled: false,
        cadence: 'immediate',
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    const canvas = within(canvasElement)
    for (const name of ['Google rating goal', 'Portal goals']) {
      const row = within(canvas.getByRole('group', { name }))
      // Nothing to choose, so the one timing is words rather than a dropdown.
      expect(row.getByText('Daily at 08:00')).toBeVisible()
      expect(row.queryByRole('combobox')).toBeNull()
    }
    // A category whose email is on still offers the choice. (Workflow's email
    // is off in these fixtures, and timing waits until email is on.)
    expect(
      canvas.getByLabelText('Email timing', { selector: '#urgent_operational-cadence' }),
    ).toBeEnabled()

    await userEvent.click(
      canvas.getByLabelText('Email', { selector: '#portal_goals-email' }),
    )
    await waitFor(() => expect(updatePreferenceMock).toHaveBeenCalledOnce())
    expect(updatePreferenceMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: 'portal_goals',
        channel: 'email',
        enabled: true,
        cadence: 'daily',
      }),
    })
  },
}

/**
 * The Monday email is opt-in on both channels (v3 contract decision 11; ADR 0046,
 * amended 2026-10-30): a manager who never asked has both switches off, and turning
 * email on saves the one cadence it has, on its own row and nothing else's.
 */
export const GuestVoiceSummaryIsOptIn: Story = {
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    const canvas = within(canvasElement)
    const row = within(canvas.getByRole('group', { name: 'Customer voice summary' }))

    expect(row.getByText(/Weekly highlights and a monthly recap/)).toBeVisible()
    expect(
      canvas.getByRole('switch', { name: 'Customer voice summary: In-app' }),
    ).not.toBeChecked()
    expect(
      canvas.getByRole('switch', { name: 'Customer voice summary: Email' }),
    ).not.toBeChecked()
    // One message on its Monday morning: nothing to choose, and it says when.
    expect(row.getByText('Mondays 08:00')).toBeVisible()
    expect(row.queryByRole('combobox')).toBeNull()

    await userEvent.click(
      canvas.getByRole('switch', { name: 'Customer voice summary: Email' }),
    )

    await waitFor(() => expect(updatePreferenceMock).toHaveBeenCalledOnce())
    expect(updatePreferenceMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        propertyId: PROPERTY_ID,
        category: 'guest_voice',
        channel: 'email',
        enabled: true,
        cadence: 'immediate',
      }),
    })
    // The other rows' answers did not move.
    expect(
      canvas.getByRole('switch', { name: 'Google rating goal: In-app' }),
    ).toBeChecked()
  },
}

export const GuestVoiceSummaryIsOptInPhone: Story = {
  ...GuestVoiceSummaryIsOptIn,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
}

export const TitleColumnKeepsItsWidth: Story = {
  play: async ({ canvasElement }) => {
    const fieldset = canvasElement.querySelector('fieldset')
    // The row's title is a real h3 now (it was a div with role="heading").
    const heading = fieldset?.querySelector('h3')
    const description = fieldset?.querySelector('p')
    if (!(heading instanceof HTMLElement) || !(description instanceof HTMLElement)) {
      throw new Error('category row is missing its heading or description')
    }
    // A regression I shipped: the controls row spanned only columns 2-3, so it
    // sized both `auto` tracks to the full fieldset width and left `1fr` at
    // ZERO. "Account and safety" then wrapped one character per line — 0px wide
    // and 72px tall. The earlier assertions all still passed, because state and
    // alignment were both fine; nothing measured whether the column had usable
    // width. This does.
    expect(heading.getBoundingClientRect().width).toBeGreaterThan(150)
    expect(description.getBoundingClientRect().width).toBeGreaterThan(150)
    // Single line, not a vertical character stack. The heading is a grid item and
    // stretches to its row, so its text is measured, not its box.
    const lines = document.createRange()
    lines.selectNodeContents(heading)
    expect(lines.getClientRects()).toHaveLength(1)
  },
}

export const EmailUnavailableForProperty: Story = {
  args: { emailAvailability: 'unavailable' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The defect this story exists for: the whole Email column used to render
    // fully enabled for a property without `notification.send_email`, and every
    // write failed with a generic toast. It must now say so and be inert.
    expect(canvas.getByTestId('email-unavailable-notice')).toBeInTheDocument()
    expect(
      canvas.getByRole('switch', { name: 'Workflow and collaboration: Email' }),
    ).toBeDisabled()
    expect(
      canvas.getByRole('switch', { name: 'Google rating goal: Email' }),
    ).toBeDisabled()
    expect(canvas.getByRole('switch', { name: 'Portal goals: Email' })).toBeDisabled()
    // In-app is a separate capability and stays operable.
    expect(
      canvas.getByRole('switch', { name: 'Workflow and collaboration: In-app' }),
    ).toBeEnabled()
    // No timing is offered for email that cannot be sent, not even dimmed.
    expect(canvas.queryByRole('combobox', { name: /: Email timing$/ })).toBeNull()
  },
}

export const MandatoryCategoryIsOrganizationPolicy: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Mandatory account notices are Organization policy, not a Property
    // preference with disabled controls that imply it could later be changed.
    expect(canvas.queryByRole('heading', { name: 'Account and security' })).toBeNull()
    expect(canvas.queryByRole('switch', { name: /^Account and security/ })).toBeNull()
  },
}

export const ActionNeededKeepsInAppOn: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const locked = canvas.getByRole('switch', { name: 'Action needed: In-app' })
    expect(locked).toBeDisabled()
    // A dimmed switch alone does not say why it cannot be turned off.
    expect(canvas.getByText('Always on')).toBeVisible()
    expect(locked).toHaveAccessibleDescription(/Always on/)
    expect(canvas.getByRole('switch', { name: 'Action needed: Email' })).toBeEnabled()
  },
}

export const EveryControlNamesItsCategory: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Both rows used to announce the same "In-app", "Email" and "Email timing", so
    // a screen-reader user tabbing through could not tell which category they
    // were changing.
    for (const category of ['Action needed', 'Workflow and collaboration']) {
      expect(canvas.getByRole('group', { name: category })).toBeInTheDocument()
      expect(
        canvas.getByRole('switch', { name: `${category}: In-app` }),
      ).toBeInTheDocument()
      expect(
        canvas.getByRole('switch', { name: `${category}: Email` }),
      ).toBeInTheDocument()
      expect(
        canvas.getByRole('button', { name: `${category}: Make this my default` }),
      ).toBeInTheDocument()
    }
    expect(
      canvas.getByRole('combobox', { name: 'Action needed: Email timing' }),
    ).toBeInTheDocument()
    // Workflow email is off here, so there is no timing to choose.
    expect(
      canvas.queryByRole('combobox', {
        name: 'Workflow and collaboration: Email timing',
      }),
    ).toBeNull()
    // Workflow has a setting of its own at this property, and the button that
    // ends it names its category too.
    expect(
      canvas.getByRole('button', {
        name: 'Workflow and collaboration: Use my default here',
      }),
    ).toBeInTheDocument()
    // Quiet hours are the person's one setting now, so they are named once,
    // not once per category (ADR 0046, amended 2026-09-23).
    expect(canvas.getByRole('button', { name: 'Use different hours here' })).toBeVisible()
    expect(canvas.queryByLabelText(/Action needed: Quiet from/)).toBeNull()
  },
}

/**
 * Timezone and date format moved to Profile (D6): they are the person's clock,
 * not one Property's. Quiet hours still say which clock they run on, and where
 * it is set.
 */
export const TimezoneIsSetInProfile: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByText('Timezone and date format')).toBeNull()
    expect(canvas.queryByRole('combobox', { name: 'Timezone' })).toBeNull()
    expect(canvas.queryByRole('combobox', { name: 'Date and time format' })).toBeNull()
    expect(canvas.getByRole('link', { name: 'Profile' })).toHaveAttribute(
      'href',
      '/settings/profile',
    )
  },
}

export const QuietHoursRunOnTheOrganizationClock: Story = {
  args: { userSettings: organizationSettings },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // A user who never saved a timezone is on the Organization's, and quiet
    // hours say so — said once, where they are set, not once per category row.
    expect(
      canvas.getAllByText(/on your own clock \(Sofia/, { exact: false }),
    ).toHaveLength(1)
    expect(canvas.queryByText(/property-local/)).toBeNull()
  },
}

async function enterPersonalQuietHours(
  canvas: ReturnType<typeof within>,
  start: string,
  end: string,
) {
  // No window yet, so no empty time fields (some browsers draw a made-up time in them).
  expect(canvas.queryByLabelText(/Your quiet hours: /)).toBeNull()
  await userEvent.click(
    canvas.getByRole('button', { name: 'Set quiet hours for Your quiet hours' }),
  )
  const from = canvas.getByLabelText('Your quiet hours: Quiet from')
  await userEvent.clear(from)
  await userEvent.type(from, start)
  const until = canvas.getByLabelText('Your quiet hours: quiet hours until')
  await userEvent.clear(until)
  await userEvent.type(until, end)
}

/**
 * One window, saved once, for every property. It used to live on every
 * (property, category, channel) row: about sixty saves to stop 03:00 email for
 * a manager with thirty properties, and a window set on some properties only
 * split the one daily digest in two.
 */
export const PersonalQuietHoursCoverEveryProperty: Story = {
  args: { propertyId: '' },
  play: async ({ canvasElement }) => {
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    await enterPersonalQuietHours(canvas, '22:00', '07:00')
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save quiet hours for Your quiet hours' }),
    )

    await waitFor(() => expect(updateQuietHoursMock).toHaveBeenCalledOnce())
    // No propertyId: this is the person's answer everywhere.
    expect(updateQuietHoursMock).toHaveBeenCalledWith({
      data: {
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        urgentBypassEnabled: false,
      },
    })
  },
}

/** Setting a window starts from a night's hours; Reset takes the unsaved ones away again. */
export const SettingQuietHoursCanBeTakenBack: Story = {
  args: { propertyId: '' },
  play: async ({ canvasElement }) => {
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    expect(canvas.getByText('No quiet hours set.')).toBeVisible()
    const set = () =>
      canvas.getByRole('button', { name: 'Set quiet hours for Your quiet hours' })

    await userEvent.click(set())

    const from = canvas.getByLabelText('Your quiet hours: Quiet from')
    expect(from).toHaveValue('22:00')
    expect(from).toHaveFocus()
    expect(canvas.getByLabelText('Your quiet hours: quiet hours until')).toHaveValue(
      '07:00',
    )
    expect(
      canvas.getByRole('button', { name: 'Save quiet hours for Your quiet hours' }),
    ).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))
    expect(canvas.getByText('No quiet hours set.')).toBeVisible()
    expect(set()).toHaveFocus()
    expect(updateQuietHoursMock).not.toHaveBeenCalled()
  },
}

export const QuietHoursNeedTwoDifferentTimes: Story = {
  args: { propertyId: '' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await enterPersonalQuietHours(canvas, '22:00', '22:00')
    // Delivery reads equal times as no quiet hours at all.
    expect(
      canvas.getByRole('button', { name: 'Save quiet hours for Your quiet hours' }),
    ).toBeDisabled()
    expect(canvas.getByText('Choose different start and end times.')).toBeVisible()
  },
}

/** Reset puts the saved window back, and shows only once a time was edited. */
export const QuietHoursResetPutsTheSavedWindowBack: Story = {
  args: {
    propertyId: '',
    userSettings: { ...userSettings, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const from = canvas.getByLabelText('Your quiet hours: Quiet from')
    expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull()
    await userEvent.clear(from)
    await userEvent.type(from, '23:30')
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset' }))
    expect(from).toHaveValue('22:00')
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull(),
    )
  },
}

/**
 * A Save is a form submit, so its refusal is the banner above the editor's
 * actions and not also a toast.
 */
export const QuietHoursRefusalIsABannerNotAToast: Story = {
  args: {
    propertyId: '',
    updateQuietHours: asAction(async () => Promise.reject(new Error('refused'))),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await enterPersonalQuietHours(canvas, '22:00', '07:00')
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save quiet hours for Your quiet hours' }),
    )

    expect(await canvas.findByText('Unable to complete this action')).toBeVisible()
    expect(within(document.body).queryByText(/Couldn.t update quiet hours/)).toBeNull()
  },
}

export const ChangeOnlyUrgentEmail: Story = {
  args: {
    userSettings: {
      ...userSettings,
      quietHoursStart: '00:00',
      quietHoursEnd: '06:00',
      urgentBypassEnabled: true,
    },
    propertyWindows: [override],
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Follow my quiet hours here' }),
    )
    const review = await within(document.body).findByRole('alertdialog')
    expect(review).toHaveTextContent('keep 00:00–06:00 and follow future changes')
    expect(review).toHaveTextContent(
      'Urgent email during quiet hours changes from held to allowed.',
    )
  },
}

const EMPTY_TIMES_HINT =
  "Leave both times empty to send this property's email at any hour."

export const OnePropertyCanOverrideTheWindow: Story = {
  args: {
    userSettings: { ...userSettings, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
    propertyWindows: [override],
  },
  play: async ({ canvasElement }) => {
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    const property = properties[0]!.name
    // The override is shown as this property's own answer, not as the
    // person's window with a footnote.
    expect(canvas.getByLabelText(`${property}: Quiet from`)).toHaveValue('00:00')
    expect(canvas.getByText(EMPTY_TIMES_HINT)).toBeVisible()

    await userEvent.click(
      canvas.getByRole('button', { name: 'Follow my quiet hours here' }),
    )

    const review = await within(document.body).findByRole('alertdialog')
    expect(review).toHaveTextContent('from 00:00–06:00 to 22:00–07:00')
    expect(review).toHaveTextContent('Urgent email during quiet hours stays held.')
    expect(updateQuietHoursMock).not.toHaveBeenCalled()
    await userEvent.click(
      within(review).getByRole('button', { name: 'Use my quiet hours' }),
    )
    await waitFor(() => expect(updateQuietHoursMock).toHaveBeenCalledOnce())
    expect(updateQuietHoursMock).toHaveBeenCalledWith({
      data: {
        propertyId: PROPERTY_ID,
        follow: true,
        reviewed: {
          updatedAt: override.updatedAt.toISOString(),
          quietHoursStart: '22:00',
          quietHoursEnd: '07:00',
          urgentBypassEnabled: false,
        },
      },
    })
  },
}

/**
 * Following the Property again is saved before the row stops showing the override: a
 * refusal leaves the override where it was, with its own times, and says so in a toast
 * (it used to flip to "follows" and show a state the server never stored).
 */
export const FollowingAgainIsKeptWhenTheSaveFails: Story = {
  args: {
    userSettings: { ...userSettings, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
    propertyWindows: [override],
    updateQuietHours: asAction(async () => Promise.reject(new Error('refused'))),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const property = properties[0]!.name
    const section = within(canvas.getByRole('region', { name: property }))
    expect(section.getByText(/Set here instead of/)).toBeVisible()

    await userEvent.click(
      canvas.getByRole('button', { name: 'Follow my quiet hours here' }),
    )

    const dialog = within(await within(document.body).findByRole('alertdialog'))
    await userEvent.click(dialog.getByRole('button', { name: 'Use my quiet hours' }))
    expect(await dialog.findByText(/0 of 1 changes saved/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }))
    await expectNoDialog()
    // Still the Property's own answer, with its own times.
    expect(canvas.getByLabelText(`${property}: Quiet from`)).toHaveValue('00:00')
    expect(
      canvas.getByRole('button', { name: 'Follow my quiet hours here' }),
    ).toBeEnabled()
    expect(canvas.queryByRole('button', { name: 'Use different hours here' })).toBeNull()
  },
}

/** The row says what the Property follows, and what the person's quiet hours are, with a way to them. */
export const TheQuietHoursRowNamesWhatItFollows: Story = {
  args: {
    userSettings: { ...userSettings, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const section = within(canvas.getByRole('region', { name: properties[0]!.name }))
    const status = section.getByText(/^Follows /)

    expect(status).toHaveTextContent(
      'Follows your quiet hours, currently 22:00 to 07:00.',
    )
    expect(
      within(status).getByRole('link', { name: 'your quiet hours' }),
    ).toHaveAttribute('href', expect.stringContaining('#quiet-hours-personal'))
    expect(section.getByText('The daily digest always does.')).toBeVisible()
  },
}

/** A category row says whether the Property follows the person's default or has its own setting. */
export const EachCategoryRowSaysWhoseSettingItIs: Story = {
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const actionNeeded = within(canvas.getByRole('group', { name: 'Action needed' }))
    const workflow = within(
      canvas.getByRole('group', { name: 'Workflow and collaboration' }),
    )

    expect(actionNeeded.getByText('Follows your default.')).toBeVisible()
    expect(workflow.getByText('Set here instead of your default.')).toBeVisible()
  },
}

/**
 * Picking another Property shows that Property's own answer. The card used to
 * keep the first Property's mode, so a Property whose override sends email at
 * any hour read "Follows your quiet hours", and saving the bypass on a
 * Property without one stored an override that ended quiet hours there.
 */
export const SwitchingPropertyShowsItsOwnOverride: Story = {
  args: {
    userSettings: { ...userSettings, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
    propertyWindows: [
      {
        ...override,
        propertyId: OTHER_PROPERTY_ID,
        quietHoursStart: null,
        quietHoursEnd: null,
      } as unknown as NotificationPropertyDeliveryWindow,
    ],
  },
  render: function SwitchingProperty(args) {
    const [propertyId, setPropertyId] = useState(args.propertyId)
    return (
      <NotificationsSettingsPage
        {...args}
        propertyId={propertyId}
        setPropertyId={setPropertyId}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('button', { name: 'Use different hours here' })).toBeVisible()

    await userEvent.click(canvas.getByRole('combobox', { name: /^Property:/ }))
    await userEvent.click(
      await within(document.body).findByRole('option', { name: 'Second Property' }),
    )

    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: 'Follow my quiet hours here' }),
      ).toBeVisible(),
    )
    expect(canvas.queryByText(/Follows your quiet hours/)).toBeNull()
    // Its own answer is no window: said in words, with no fields to explain.
    expect(canvas.getByText('No quiet hours set.')).toBeVisible()
    expect(canvas.queryByText(EMPTY_TIMES_HINT)).toBeNull()
  },
}

/** Each save waits until the play function releases it, like a slow network. */
const releaseSaves: Array<() => void> = []
const slowUpdatePreferenceMock = fn(
  (input: PreferenceInput) =>
    new Promise<NotificationPreference>((resolve) => {
      releaseSaves.push(() =>
        resolve(
          preference({ category: input.data.category, channel: input.data.channel }),
        ),
      )
    }),
)

export const RapidChangesBuildOnEachOther: Story = {
  args: { updatePreference: asAction(slowUpdatePreferenceMock) },
  play: async ({ canvasElement }) => {
    slowUpdatePreferenceMock.mockClear()
    releaseSaves.length = 0
    const canvas = within(canvasElement)
    const email = canvas.getByRole('switch', {
      name: 'Workflow and collaboration: Email',
    })
    await userEvent.click(email)
    // The switch answers at once instead of after the round trip.
    expect(email).toBeChecked()
    await userEvent.click(
      canvas.getByRole('combobox', { name: 'Workflow and collaboration: Email timing' }),
    )
    await userEvent.click(
      await within(document.body).findByRole('option', { name: 'Immediate' }),
    )
    // One request per row at a time, so the second cannot land first.
    expect(slowUpdatePreferenceMock).toHaveBeenCalledOnce()
    releaseSaves[0]!()
    await waitFor(() => expect(slowUpdatePreferenceMock).toHaveBeenCalledTimes(2))
    // Built on the first request, not on the stale snapshot: turning Email on
    // survives choosing Immediate.
    expect(slowUpdatePreferenceMock).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        category: 'workflow_collaboration',
        channel: 'email',
        enabled: true,
        cadence: 'immediate',
      }),
    })
    releaseSaves[1]!()
  },
}

export const EmailTimingWaitsForEmail: Story = {
  // Held open so the row keeps showing the requested state, as it does in the
  // app until the refetch lands; the static fixture never reflects a save.
  args: { updatePreference: asAction(slowUpdatePreferenceMock) },
  play: async ({ canvasElement }) => {
    slowUpdatePreferenceMock.mockClear()
    releaseSaves.length = 0
    const canvas = within(canvasElement)
    // Workflow email is off: a timing cannot take effect, so none is offered.
    const timing = { name: 'Workflow and collaboration: Email timing' }
    expect(canvas.queryByRole('combobox', timing)).toBeNull()
    // Action needed email is on by default, so its timing stays editable.
    expect(
      canvas.getByRole('combobox', { name: 'Action needed: Email timing' }),
    ).toBeEnabled()
    await userEvent.click(
      canvas.getByRole('switch', { name: 'Workflow and collaboration: Email' }),
    )
    expect(canvas.getByRole('combobox', timing)).toBeEnabled()
    releaseSaves[0]!()
  },
}

export const ChecksEmailAvailabilityFirst: Story = {
  args: { emailAvailability: 'checking' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // An in-flight check is not a "no": saying email is not enabled here was
    // wrong for every property that does allow it.
    expect(
      canvas.getByText('Checking whether email is available for this property…'),
    ).toBeVisible()
    expect(canvas.queryByTestId('email-unavailable-notice')).toBeNull()
    expect(canvas.getByRole('switch', { name: 'Action needed: Email' })).toBeDisabled()
  },
}

export const EmailAvailabilityCheckFailed: Story = {
  args: { emailAvailability: 'unknown' },
  play: async ({ canvasElement }) => {
    retryEmailAvailability.mockClear()
    const canvas = within(canvasElement)
    expect(
      canvas.getByText('Email availability for this property couldn’t be checked.'),
    ).toBeVisible()
    expect(canvas.queryByTestId('email-unavailable-notice')).toBeNull()
    expect(canvas.getByRole('switch', { name: 'Action needed: Email' })).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    expect(retryEmailAvailability).toHaveBeenCalledOnce()
  },
}

// ── Low ratings (ADR 0046, amended 2026-09-30) ──────────────────────────────

/** Picks one option of a Low ratings select; the list opens outside the canvas. */
async function chooseLowRating(
  canvas: ReturnType<typeof within>,
  channel: 'In the app' | 'By email',
  option: string,
) {
  await userEvent.click(canvas.getByRole('combobox', { name: `Low ratings: ${channel}` }))
  await userEvent.click(
    await within(document.body).findByRole('option', { name: option }),
  )
}

/**
 * How low is the person's, per channel: 3★ or lower in the app and 2★ or
 * lower by email until they choose, and the row says what a new property gets.
 */
export const LowRatingsAskHowLow: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = within(canvas.getByRole('group', { name: 'Low ratings' }))
    expect(
      row.getByRole('combobox', { name: 'Low ratings: In the app' }),
    ).toHaveTextContent('3★ or lower')
    expect(
      row.getByRole('combobox', { name: 'Low ratings: By email' }),
    ).toHaveTextContent('2★ or lower')
    // A threshold, not a switch.
    expect(row.queryByRole('switch')).toBeNull()
    expect(
      row.getByText(
        'A new property gets 3★ or lower in the app, 2★ or lower by email, immediately.',
      ),
    ).toBeInTheDocument()
    // What the row means, and that a Google review's stars stay out of it.
    expect(
      row.getByText(/A Google review's stars show when you open it/),
    ).toBeInTheDocument()

    await userEvent.click(row.getByRole('combobox', { name: 'Low ratings: By email' }))
    const list = within(document.body)
    expect(await list.findAllByRole('option')).toHaveLength(5)
    expect(list.getByRole('option', { name: 'Off' })).toBeVisible()
    // Stars on screen, words when read aloud ("★" is spoken "black star").
    for (const [shown, spoken] of [
      ['1★ only', '1 star only'],
      ['2★ or lower', '2 stars or lower'],
      ['3★ or lower', '3 stars or lower'],
      ['4★ or lower', '4 stars or lower'],
    ] as const) {
      const option = list.getByRole('option', { name: spoken })
      expect(within(option).getByText(shown)).toBeVisible()
    }
    await userEvent.keyboard('{Escape}')
  },
}

/** A choice saves its threshold; Off turns the channel off and keeps it. */
export const ChoosingHowLowSavesIt: Story = {
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    const canvas = within(canvasElement)

    await chooseLowRating(canvas, 'By email', '1 star only')
    await waitFor(() =>
      expect(updatePreferenceMock).toHaveBeenCalledWith({
        data: {
          propertyId: PROPERTY_ID,
          category: 'low_ratings',
          channel: 'email',
          enabled: true,
          cadence: 'immediate',
          maxRating: 1,
        },
      }),
    )

    await chooseLowRating(canvas, 'In the app', 'Off')
    await waitFor(() =>
      expect(updatePreferenceMock).toHaveBeenLastCalledWith({
        data: {
          propertyId: PROPERTY_ID,
          category: 'low_ratings',
          channel: 'in_app',
          enabled: false,
          cadence: 'immediate',
          maxRating: 3,
        },
      }),
    )
  },
}

/** "Make this my default" carries the threshold to every property that follows it. */
export const LowRatingsDefaultCarriesTheThreshold: Story = {
  play: async ({ canvasElement }) => {
    updatePreferenceMock.mockClear()
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Low ratings: Make this my default' }),
    )

    await waitFor(() => expect(updatePreferenceMock).toHaveBeenCalledTimes(2))
    expect(updatePreferenceMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: 'low_ratings',
        channel: 'in_app',
        maxRating: 3,
        applyToAllProperties: true,
      }),
    })
    expect(updatePreferenceMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: 'low_ratings',
        channel: 'email',
        maxRating: 2,
        applyToAllProperties: true,
      }),
    })
  },
}

/** Stands in for the utilities layer, which this runner does not compile: a link in a sentence stays underlined (axe link-in-text-block). */
const UTILITY_LAYER = `@layer utilities {
  .underline { text-decoration-line: underline; }
}`

/**
 * The two goal rows at each story viewport: both drawn, both named, each with
 * its two switches. This runner compiles no Tailwind, so the widths read here
 * are unstyled block layout: they show no fixed size forces a row wider than
 * its frame, not that the styled row fits.
 */
const goalRowsAt = (
  viewport: 'mobileNarrow' | 'mobileStaff' | 'tablet' | 'desktopManager',
  width: number,
  theme: 'dark' | 'light' = 'dark',
): Story => ({
  parameters: { viewport: { defaultViewport: viewport }, theme },
  decorators: [
    (Story) => (
      <div data-testid="goal-rows-frame" style={{ width, maxWidth: '100%' }}>
        {theme === 'light' ? <style>{UTILITY_LAYER}</style> : null}
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const frame = within(canvasElement).getByTestId('goal-rows-frame')
    for (const name of ['Google rating goal', 'Portal goals']) {
      const row = rowNamed(canvasElement, name)
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
      expect(within(row).getByRole('switch', { name: `${name}: In-app` })).toBeVisible()
      expect(within(row).getByRole('switch', { name: `${name}: Email` })).toBeVisible()
    }
    expect(frame.scrollWidth).toBeLessThanOrEqual(width)
  },
})

export const GoalRowsAtMobileNarrow: Story = goalRowsAt('mobileNarrow', 320)
export const GoalRowsAtMobileStaff: Story = goalRowsAt('mobileStaff', 390)
export const GoalRowsAtTablet: Story = goalRowsAt('tablet', 820)
export const GoalRowsAtDesktopManager: Story = goalRowsAt('desktopManager', 1440)
export const GoalRowsInLightTheme: Story = goalRowsAt('mobileNarrow', 320, 'light')

const expectNoDialog = () =>
  waitFor(() => expect(within(document.body).queryByRole('alertdialog')).toBeNull())

export const UrgentOverrideKeepsInheritedTimes: Story = {
  args: {
    userSettings: { ...userSettings, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
  },
  play: async ({ canvasElement }) => {
    updateQuietHoursMock.mockClear()
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Use different hours here' }),
    )
    expect(canvas.getByLabelText(`${properties[0]!.name}: Quiet from`)).toHaveValue(
      '22:00',
    )
    await userEvent.click(
      canvas.getByRole('switch', { name: /Let urgent email through anyway at/ }),
    )
    await waitFor(() =>
      expect(updateQuietHoursMock).toHaveBeenCalledWith({
        data: {
          propertyId: PROPERTY_ID,
          quietHoursStart: '22:00',
          quietHoursEnd: '07:00',
          urgentBypassEnabled: true,
        },
      }),
    )
  },
}
