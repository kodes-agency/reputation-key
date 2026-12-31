import { useState, useTransition, type ReactNode } from 'react'
import type { Action } from '#/components/hooks/use-action'
import { PropertyPicker } from '#/components/forms/property-picker'
import { Button } from '#/components/ui/button'
import { namesInBrief } from './notification-apply-everywhere'
import {
  reviewNotificationExceptions,
  type ResetGroup,
} from './notification-reset-review'
import { NotificationResetDialog } from './notification-reset-dialog'
import type { NotificationResetInput } from '../contracts'
import {
  type ConfigurableNotificationCategory,
  type EffectiveNotificationSettings,
  NOTIFICATION_SETTINGS_CATEGORIES,
  type NotificationChannel,
  type NotificationPreference,
  type NotificationCategoryDefault,
  type NotificationPropertyDeliveryWindow,
  type PersonalDeliveryWindow,
} from '#/contexts/feed/public-api'
import { describeTimezone } from '#/shared/format/timezone-display'
import { NotificationsCategoryRow } from './notifications-category-row'
import {
  EmailAvailabilityNotice,
  type EmailAvailability,
} from './email-availability-notice'
import type { PreferencePatch, PreferenceValues } from './notification-preference-saves'
import type { SetDifferently } from './notification-apply-everywhere'
import { CATEGORY_COPY } from './notifications-type-rows'
import {
  NotificationQuietHoursCard,
  type QuietHoursUpdate,
} from './notification-quiet-hours-card'

export type NotificationPreferencePatch = PreferencePatch

type NotificationsSettingsViewProps = Readonly<{
  recipients?: ReactNode
  properties: readonly Readonly<{ id: string; name: string }>[]
  propertyId: string
  preferences: readonly NotificationPreference[]
  categoryDefaults: readonly NotificationCategoryDefault[]
  propertyWindows: readonly NotificationPropertyDeliveryWindow[]
  saving: boolean
  /** The quiet hours and the clock delivery uses now, Organization fallback applied. */
  settings: EffectiveNotificationSettings
  /** The selected Property's server-enforced email capability, as far as known. */
  emailAvailability: EmailAvailability
  retryEmailAvailability: () => void
  emailAvailabilityRetrying?: boolean
  setPropertyId: (value: string) => void | Promise<void>
  updateQuietHours: Action<QuietHoursUpdate, EffectiveNotificationSettings>
  /** This property's override of the person's quiet hours, if it has one. */
  quietHoursOverride: PersonalDeliveryWindow | null
  /** What a property with no row of its own inherits, per category. */
  inheritedFor: (category: ConfigurableNotificationCategory) => string
  /** The other properties whose own setting "Apply to all" would replace. */
  setDifferentlyFor: (
    category: ConfigurableNotificationCategory,
  ) => ReadonlyArray<SetDifferently>
  /** Whether the property in view has a setting of its own for the category. */
  ownSettingHere: (category: ConfigurableNotificationCategory) => boolean
  resetToDefault: (data: NotificationResetInput) => Promise<void>
  applyToAll: (category: ConfigurableNotificationCategory) => Promise<void>
  preferenceFor: (
    category: ConfigurableNotificationCategory,
    channel: NotificationChannel,
  ) => PreferenceValues | undefined
  savePreference: (
    category: ConfigurableNotificationCategory,
    channel: NotificationChannel,
    patch: NotificationPreferencePatch,
  ) => Promise<boolean>
}>

export function NotificationsSettingsView(props: NotificationsSettingsViewProps) {
  const clockLabel = describeTimezone(props.settings.timezone).label
  const emailAllowed = props.emailAvailability === 'allowed'
  const selected = props.properties.find((property) => property.id === props.propertyId)
  const [pickerOpen, setPickerOpen] = useState(false)
  // The URL supplies the active property. While the router switches scopes,
  // keep focus on the picker but prevent edits to the former scope.
  const [switching, selectScope] = useTransition()
  const [review, setReview] = useState<readonly ResetGroup[] | null>(null)
  const { channels, quiet, names } = reviewNotificationExceptions({
    ...props,
    emailAllowed,
  })
  const defaultLabel = 'My default, every property'
  return (
    <div className="@container min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        <span>What you receive. Choices for</span>
        <div className="min-w-0 max-w-full">
          <PropertyPicker
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            triggerId="notifications-property"
            triggerLabel={selected?.name ?? defaultLabel}
            triggerAriaLabel={`Property: ${selected?.name ?? defaultLabel}`}
            heading="Notification settings by property"
            activeValue={props.propertyId || 'default'}
            groups={[
              [{ value: 'default', label: defaultLabel }],
              props.properties.map((property) => ({
                value: property.id,
                label: property.name,
              })),
            ]}
            onSelect={(value) => {
              setPickerOpen(false)
              selectScope(() => props.setPropertyId(value === 'default' ? '' : value))
            }}
          />
        </div>
        <span>Channel changes save automatically.</span>
      </div>
      {selected && props.recipients}
      <fieldset
        disabled={switching}
        aria-busy={switching}
        aria-label="Notification choices"
        className="min-w-0 space-y-4"
      >
        {!selected ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <p>
              {names.length
                ? `${namesInBrief(names)} ${names.length === 1 ? 'has' : 'have'} separate choices.`
                : 'All properties follow your defaults.'}
            </p>
            {channels.length ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={props.saving}
                onClick={() => setReview(channels)}
              >
                Use these there too
              </Button>
            ) : null}
            {quiet.length ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={props.saving}
                onClick={() => setReview(quiet)}
              >
                Review quiet hours
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Changes here apply only to {selected.name} unless you make them your default.
          </p>
        )}
        <EmailAvailabilityNotice
          availability={props.emailAvailability}
          personal={!selected}
          onRetry={props.retryEmailAvailability}
          retrying={props.emailAvailabilityRetrying}
        />
        <div className="divide-y">
          <div
            aria-hidden="true"
            className="hidden items-center gap-3 rounded-md bg-muted px-2 py-2 text-xs font-medium text-muted-foreground @[48rem]:grid @[48rem]:grid-cols-[minmax(12rem,1fr)_9rem_9rem_10rem]"
          >
            <span>Activity</span>
            <span className="text-center">In-app</span>
            <span className="text-center">Email</span>
            <span>Email timing</span>
          </div>
          {NOTIFICATION_SETTINGS_CATEGORIES.map((category) => (
            <NotificationsCategoryRow
              key={category}
              category={category}
              label={CATEGORY_COPY[category].label}
              description={CATEGORY_COPY[category].description}
              inApp={props.preferenceFor(category, 'in_app')}
              email={props.preferenceFor(category, 'email')}
              emailAllowed={emailAllowed}
              inherited={props.inheritedFor(category)}
              setDifferently={props.setDifferentlyFor(category)}
              ownHere={props.ownSettingHere(category)}
              propertyInView={props.propertyId}
              reviewReset={(category, ids) =>
                setReview(
                  channels.filter(
                    (group) =>
                      group.category === category && ids.includes(group.propertyId),
                  ),
                )
              }
              savePreference={props.savePreference}
              applyToAll={props.applyToAll}
            />
          ))}
        </div>
        <NotificationQuietHoursCard
          key={props.propertyId}
          settings={props.settings}
          property={selected}
          override={props.quietHoursOverride}
          clockLabel={clockLabel}
          updateQuietHours={props.updateQuietHours}
          confirmFollow={() =>
            setReview(quiet.filter((group) => group.propertyId === props.propertyId))
          }
        />
        <p className="text-sm text-muted-foreground">
          Account and security notices are always on. Email delivery depends on your
          current access, recipient assignments and organization settings.
        </p>
      </fieldset>
      {review && (
        <NotificationResetDialog
          groups={review}
          close={() => setReview(null)}
          reset={props.resetToDefault}
          followWindow={(data) => props.updateQuietHours({ data })}
        />
      )}
    </div>
  )
}
