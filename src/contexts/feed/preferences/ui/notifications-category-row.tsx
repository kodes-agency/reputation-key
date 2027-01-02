import { SectionTitle } from '#/components/ui/section-title'
import { Field, FieldLabel } from '#/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import {
  effectiveEmailCadence,
  getDefaultEnabled,
  isPreferenceDisableable,
  offeredEmailCadences,
  type ConfigurableNotificationCategory,
  type NotificationCadence,
} from '#/contexts/feed/public-api'
import type { NotificationPreferencePatch } from './notifications-settings-view'
import type { PreferenceValues } from './notification-preference-saves'
import type { SetDifferently } from './notification-apply-everywhere'
import { DefaultControls, named } from './notification-default-controls'
import { LowRatingSelect } from './notifications-low-ratings-controls'

const CADENCE_LABELS: Readonly<Record<NotificationCadence, string>> = {
  immediate: 'Immediate',
  daily: 'Daily at 08:00',
}

/**
 * A category with one offered cadence that "Immediate" would misname: the Guest voice
 * summary is a message of its own on a Property's Monday morning, never a digest line.
 */
const ONLY_CADENCE_LABELS: Partial<Record<ConfigurableNotificationCategory, string>> = {
  guest_voice: 'Mondays 08:00',
}

const cadenceLabel = (
  category: ConfigurableNotificationCategory,
  cadence: NotificationCadence,
): string => ONLY_CADENCE_LABELS[category] ?? CADENCE_LABELS[cadence]

type SavePreference = (
  category: ConfigurableNotificationCategory,
  channel: 'in_app' | 'email',
  patch: NotificationPreferencePatch,
) => Promise<boolean>

/** What every control in one category's row knows about that category. */
type CategoryControlProps = Readonly<{
  category: ConfigurableNotificationCategory
  categoryLabel: string
  savePreference: SavePreference
}>

function InAppSwitch({
  category,
  categoryLabel,
  savePreference,
  inApp,
}: CategoryControlProps & Readonly<{ inApp: PreferenceValues | undefined }>) {
  const locked = !isPreferenceDisableable(category, 'in_app')
  return (
    <SettingSwitchRow
      id={`${category}-in_app`}
      accessibleName={named(categoryLabel, 'In-app')}
      note={locked ? 'Always on' : undefined}
      commit="immediate"
      checked={inApp?.enabled ?? getDefaultEnabled(category, 'in_app')}
      disabled={locked}
      onCheckedChange={(enabled) => savePreference(category, 'in_app', { enabled })}
      className="@[48rem]:justify-center"
      label={<span className="@[48rem]:sr-only">In-app</span>}
    />
  )
}

function CadenceSelect({
  category,
  categoryLabel,
  savePreference,
  cadence,
}: CategoryControlProps & Readonly<{ cadence: NotificationCadence | undefined }>) {
  const chosen = effectiveEmailCadence(category, cadence)
  return (
    <Field className="w-auto">
      <FieldLabel className="@[48rem]:sr-only" htmlFor={`${category}-cadence`}>
        Email timing
      </FieldLabel>
      <Select
        value={chosen}
        onValueChange={(value) =>
          void savePreference(category, 'email', {
            cadence: value as NotificationCadence,
          })
        }
      >
        <SelectTrigger
          id={`${category}-cadence`}
          aria-label={named(categoryLabel, 'Email timing')}
          className="w-full min-w-0"
        >
          <SelectValue>{cadenceLabel(category, chosen)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {offeredEmailCadences(category).map((option) => (
              <SelectItem key={option} value={option}>
                {cadenceLabel(category, option)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

/**
 * When email arrives. One offered timing is words, whatever email is set to. A
 * choice is drawn only while it can take effect, so it is never shown dimmed; its
 * saved value is kept until then. Quiet hours and the urgent bypass used to live
 * here too; they are the person's now, in their own card (ADR 0046, amended
 * 2026-09-23).
 */
function EmailTiming({
  email,
  choosable,
  ...control
}: CategoryControlProps &
  Readonly<{
    email: PreferenceValues | undefined
    /** Email is on, and can be changed here. */
    choosable: boolean
  }>) {
  const offered = offeredEmailCadences(control.category)
  const only = offered.length === 1 ? offered[0] : undefined
  return (
    // The empty cell holds the desktop column; stacked, it would only add a gap.
    <div className="relative min-w-0 empty:hidden @[48rem]:empty:block">
      {only ? (
        <p className="text-sm text-muted-foreground">
          {cadenceLabel(control.category, only)}
        </p>
      ) : choosable ? (
        <CadenceSelect {...control} cadence={email?.cadence} />
      ) : null}
    </div>
  )
}

export function NotificationsCategoryRow({
  category,
  label,
  description,
  inApp,
  email,
  emailAllowed,
  inherited,
  setDifferently,
  ownHere,
  propertyInView,
  savePreference,
  applyToAll,
  reviewReset,
}: Readonly<{
  category: ConfigurableNotificationCategory
  label: string
  description: string
  inApp: PreferenceValues | undefined
  email: PreferenceValues | undefined
  emailAllowed: boolean
  /** What a property with no row of its own gets, in words. */
  inherited: string
  /** The other properties with a setting of their own, which a default keeps. */
  setDifferently: ReadonlyArray<SetDifferently>
  /** This property has a setting of its own for the category. */
  ownHere: boolean
  propertyInView: string
  savePreference: SavePreference
  applyToAll: (category: ConfigurableNotificationCategory) => Promise<void>
  reviewReset: (
    category: ConfigurableNotificationCategory,
    propertyIds: ReadonlyArray<string>,
  ) => void
}>) {
  const control = { category, categoryLabel: label, savePreference }
  const emailControlsDisabled =
    !isPreferenceDisableable(category, 'email') || !emailAllowed
  const emailOn = email?.enabled ?? getDefaultEnabled(category, 'email')
  const headingId = `${category}-heading`
  return (
    <fieldset
      aria-labelledby={headingId}
      className="grid min-w-0 grid-cols-1 items-center gap-3 px-2 py-3 @[48rem]:grid-cols-[minmax(12rem,1fr)_9rem_9rem_10rem]"
    >
      <div className="col-span-full min-w-0 @[48rem]:col-span-1">
        <SectionTitle level={3} id={headingId}>
          {label}
        </SectionTitle>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {category === 'low_ratings' ? (
        // How low, per channel, in place of an on/off switch.
        <>
          <LowRatingSelect
            channel="in_app"
            categoryLabel={label}
            values={inApp}
            onChange={(patch) => void savePreference(category, 'in_app', patch)}
            className="relative min-w-0 @[48rem]:[&_[data-slot=field-label]]:sr-only"
          />
          <LowRatingSelect
            channel="email"
            categoryLabel={label}
            values={email}
            disabled={emailControlsDisabled}
            onChange={(patch) => void savePreference(category, 'email', patch)}
            className="relative min-w-0 @[48rem]:[&_[data-slot=field-label]]:sr-only"
          />
        </>
      ) : (
        <>
          <InAppSwitch {...control} inApp={inApp} />
          <SettingSwitchRow
            id={`${category}-email`}
            label={<span className="@[48rem]:sr-only">Email</span>}
            accessibleName={named(label, 'Email')}
            commit="immediate"
            checked={emailOn}
            disabled={emailControlsDisabled}
            onCheckedChange={(enabled) => savePreference(category, 'email', { enabled })}
            className="@[48rem]:justify-center"
          />
        </>
      )}
      <EmailTiming
        {...control}
        email={email}
        choosable={!emailControlsDisabled && emailOn}
      />
      {propertyInView ? (
        <DefaultControls
          category={category}
          categoryLabel={label}
          inherited={inherited}
          setDifferently={setDifferently}
          ownHere={ownHere}
          propertyInView={propertyInView}
          applyToAll={applyToAll}
          reviewReset={reviewReset}
        />
      ) : null}
    </fieldset>
  )
}
