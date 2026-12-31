import { fn } from 'storybook/test'
import type {
  EffectiveNotificationSettings,
  NotificationPreference,
  NotificationPropertyDeliveryWindow,
} from '#/contexts/feed/public-api'
import type { Action } from '#/components/hooks/use-action'
import type { NotificationDefaultInput } from '../contracts'

export const PROPERTY_ID = '10000000-0000-4000-8000-000000000001'
export const OTHER_PROPERTY_ID = '10000000-0000-4000-8000-000000000002'
export const THIRD_PROPERTY_ID = '10000000-0000-4000-8000-000000000003'

export const properties = [
  { id: PROPERTY_ID, name: 'Harbor & Pine — a deliberately long name for narrow shells' },
  { id: OTHER_PROPERTY_ID, name: 'Second Property' },
]

export const preference = (
  overrides: Partial<NotificationPreference> & Pick<NotificationPreference, 'category'>,
): NotificationPreference =>
  ({
    id: `pref-${overrides.category}-${overrides.channel ?? 'email'}`,
    userId: 'user-story',
    organizationId: 'org-story',
    propertyId: PROPERTY_ID,
    channel: 'email',
    enabled: true,
    cadence: 'daily',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    ...overrides,
  }) as unknown as NotificationPreference

export const preferences: readonly NotificationPreference[] = [
  preference({ category: 'workflow_collaboration', channel: 'in_app', enabled: true }),
  preference({ category: 'workflow_collaboration', channel: 'email', enabled: false }),
  preference({ category: 'recognition', channel: 'email', cadence: 'daily' }),
  preference({ category: 'portal_goals', channel: 'email', cadence: 'daily' }),
]

/** No quiet hours and no bypass: what a person who never chose either has. */
const OPEN_WINDOW = {
  quietHoursStart: null,
  quietHoursEnd: null,
  urgentBypassEnabled: false,
} as const

export const userSettings: EffectiveNotificationSettings = {
  locale: 'en-GB',
  timezone: 'Europe/Sofia',
  timezoneSource: 'user',
  ...OPEN_WINDOW,
}

/** A user who never saved anything: delivery runs on the Organization's zone. */
export const organizationSettings: EffectiveNotificationSettings = {
  locale: 'en',
  timezone: 'Europe/Sofia',
  timezoneSource: 'organization',
  ...OPEN_WINDOW,
}

export type PreferenceInput = Readonly<{
  data: Readonly<{
    propertyId: string
    category: NotificationPreference['category']
    channel: NotificationPreference['channel']
    enabled: boolean
    cadence: NotificationPreference['cadence']
    applyToAllProperties?: boolean
  }>
}>

/** One Property's own settings for a category, removed so it follows the default. */
export type ResetInput = Readonly<{
  data: Readonly<{ propertyId: string; category: NotificationPreference['category'] }>
}>

type QuietHoursInput = Readonly<{
  data: Readonly<{
    propertyId?: string
    follow?: boolean
    quietHoursStart?: string | null
    quietHoursEnd?: string | null
    urgentBypassEnabled?: boolean
  }>
}>

/** `Action` is a callable with mutation state attached; mirror that shape. */
export const asAction = <TInput, TOutput>(
  implementation: (input: TInput) => Promise<TOutput>,
): Action<TInput, TOutput> =>
  Object.assign(implementation, {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  }) as Action<TInput, TOutput>

export const updatePreferenceMock = fn(async (input: PreferenceInput) =>
  preference({ category: input.data.category, channel: input.data.channel }),
)
export const updateDefaultMock = fn(
  async ({ data }: { data: NotificationDefaultInput }) => ({
    ...data,
    userId: preferences[0]!.userId,
    organizationId: preferences[0]!.organizationId,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
)
export const resetPropertyCategoryMock = fn(
  async (_input: ResetInput): Promise<void> => {},
)
export const updateQuietHoursMock = fn(async (_input: QuietHoursInput) => userSettings)
const updatePreference = asAction(updatePreferenceMock)
const resetPropertyCategory = asAction(resetPropertyCategoryMock)
const updateQuietHours = asAction(updateQuietHoursMock)

const setPropertyId = fn()
export const retryEmailAvailability = fn()

export const settingsArgs = {
  properties,
  preferences,
  categoryDefaults: [],
  propertyWindows: [],
  userSettings,
  propertyId: PROPERTY_ID,
  emailAvailability: 'allowed',
  retryEmailAvailability,
  setPropertyId,
  updatePreference,
  updateDefault: asAction(updateDefaultMock),
  resetPropertyCategory,
  updateQuietHours,
} as const
export const override: NotificationPropertyDeliveryWindow = {
  propertyId: PROPERTY_ID,
  userId: 'user-story',
  organizationId: 'org-story',
  quietHoursStart: '00:00',
  quietHoursEnd: '06:00',
  urgentBypassEnabled: false,
  createdAt: new Date('2026-08-01T00:00:00.000Z'),
  updatedAt: new Date('2026-08-01T00:00:00.000Z'),
} as unknown as NotificationPropertyDeliveryWindow
