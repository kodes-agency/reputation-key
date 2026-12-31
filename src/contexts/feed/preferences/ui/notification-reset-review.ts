import { ratingThresholdWords } from '#/components/forms/rating-threshold'
import {
  isPreferenceDisableable,
  NOTIFICATION_SETTINGS_CATEGORIES,
  resolveCategoryPreference,
  type ConfigurableNotificationCategory,
  type EffectiveNotificationSettings,
  type NotificationCategoryDefault,
  type NotificationChannel,
  type NotificationPreference,
  type NotificationPropertyDeliveryWindow,
  type PersonalDeliveryWindow,
} from '#/contexts/feed/public-api'
import type { NotificationResetInput, NotificationQuietHoursInput } from '../contracts'
import { CATEGORY_COPY } from './notifications-type-rows'
import { findCategoryDefault, findOwnPreference } from './notification-preference-saves'

export type ResetChoice = Readonly<{
  id: string
  label: string
  detail: string
  change: NotificationResetInput | NotificationQuietHoursInput | null
}>

export type ResetGroup = Readonly<{
  propertyId: string
  name: string
  category: ConfigurableNotificationCategory | 'quiet'
  title: string
  choices: readonly ResetChoice[]
}>

const answer = (
  category: ConfigurableNotificationCategory,
  channel: NotificationChannel,
  property: NotificationPreference | null,
  personalDefault: NotificationCategoryDefault | null,
) => {
  const values = resolveCategoryPreference({
    category,
    channel,
    property,
    personalDefault,
  })
  if (!values.enabled) return channel === 'in_app' ? 'muted' : 'off'
  const rating = values.maxRating ? ratingThresholdWords(values.maxRating) : null
  if (channel === 'in_app') return rating ?? 'on'
  const timing =
    category === 'guest_voice'
      ? 'Mondays at 08:00'
      : values.cadence === 'daily'
        ? 'daily at 08:00'
        : 'immediately'
  return rating ? `${rating}, ${timing}` : timing
}

const windowWords = (window: PersonalDeliveryWindow) =>
  window.quietHoursStart && window.quietHoursEnd
    ? `${window.quietHoursStart}–${window.quietHoursEnd}`
    : 'no quiet hours'

const urgent = (window: PersonalDeliveryWindow) =>
  window.urgentBypassEnabled ? 'allowed' : 'held'

function windowChange(before: PersonalDeliveryWindow, after: PersonalDeliveryWindow) {
  const hours =
    windowWords(before) === windowWords(after)
      ? `keep ${windowWords(after)} and follow future changes`
      : `from ${windowWords(before)} to ${windowWords(after)}`
  const bypass =
    urgent(before) === urgent(after)
      ? `stays ${urgent(after)}`
      : `changes from ${urgent(before)} to ${urgent(after)}`
  return `${hours}. Urgent email during quiet hours ${bypass}.`
}

/** Only visible properties and configurable categories enter a confirmation.
 * Both channels are named, including inherited and unavailable answers. */
export function reviewNotificationExceptions({
  properties,
  preferences,
  categoryDefaults,
  settings,
  propertyWindows,
  emailAllowed,
}: Readonly<{
  properties: readonly Readonly<{ id: string; name: string }>[]
  preferences: readonly NotificationPreference[]
  categoryDefaults: readonly NotificationCategoryDefault[]
  settings: EffectiveNotificationSettings
  propertyWindows: readonly NotificationPropertyDeliveryWindow[]
  emailAllowed: boolean
}>) {
  const channels: ResetGroup[] = []
  const quiet: ResetGroup[] = []
  const names: string[] = []
  for (const { id: propertyId, name } of properties) {
    const rows = preferences.filter((row) => row.propertyId === propertyId)
    const window = propertyWindows.find((row) => row.propertyId === propertyId)
    let own = false
    for (const category of NOTIFICATION_SETTINGS_CATEGORIES) {
      if (
        !rows.some(
          (row) =>
            row.category === category && isPreferenceDisableable(category, row.channel),
        )
      )
        continue
      own = true
      const choices = (['in_app', 'email'] as const).map((channel): ResetChoice => {
        const row = findOwnPreference(rows, propertyId, category, channel)
        const personal = findCategoryDefault(categoryDefaults, category, channel) ?? null
        const after = answer(category, channel, null, personal)
        const label = channel === 'in_app' ? 'In-app' : 'Email'
        const id = `${propertyId}-${category}-${channel}`
        if (!isPreferenceDisableable(category, channel)) {
          return { id, label, detail: 'always on', change: null }
        }
        if (!row)
          return {
            id,
            label,
            detail: `already follows your default (${after})`,
            change: null,
          }
        const before = answer(category, channel, row, personal)
        if (channel === 'email' && !emailAllowed) {
          return {
            id,
            label,
            detail: `${before}, unchanged while email is unavailable`,
            change: null,
          }
        }
        return {
          id,
          label,
          detail:
            before === after
              ? `keep ${after} and follow future changes`
              : `from ${before} to ${after}`,
          change: {
            propertyId,
            category,
            channel,
            preferenceId: row.id,
            updatedAt: row.updatedAt.toISOString(),
            defaultUpdatedAt: personal?.updatedAt.toISOString() ?? null,
          },
        }
      })
      channels.push({
        propertyId,
        name,
        category,
        title: CATEGORY_COPY[category].label,
        choices,
      })
    }
    if (own || window) names.push(name)
    if (window) {
      quiet.push({
        propertyId,
        name,
        category: 'quiet',
        title: 'Quiet hours and urgent email',
        choices: [
          {
            id: `${propertyId}-quiet`,
            label: 'Quiet hours',
            detail: windowChange(window, settings),
            change: {
              propertyId,
              follow: true,
              reviewed: {
                updatedAt: window.updatedAt.toISOString(),
                quietHoursStart: settings.quietHoursStart,
                quietHoursEnd: settings.quietHoursEnd,
                urgentBypassEnabled: settings.urgentBypassEnabled,
              },
            },
          },
        ],
      })
    }
  }
  return { channels, quiet, names }
}
