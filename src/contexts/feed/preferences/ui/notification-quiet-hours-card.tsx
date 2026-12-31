// Quiet hours and the urgent bypass: one answer for every property the person
// has, with an optional override for the property in view (ADR 0046, amended
// 2026-09-23).

import { useState } from 'react'
import { toast } from 'sonner'
import type { Action } from '#/components/hooks/use-action'
import { InheritedSetting } from '#/components/forms/inherited-setting'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { SectionTitle } from '#/components/ui/section-title'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import type {
  EffectiveNotificationSettings,
  PersonalDeliveryWindow,
} from '#/contexts/feed/public-api'
import { QuietHoursEditor } from './quiet-hours-editor'
import { actionFailureMessage } from '#/components/hooks/use-action-mutation'
import { InlineLink } from '#/components/ui/inline-link'

import type { NotificationQuietHoursInput } from '../contracts'

export type QuietHoursUpdate = Readonly<{ data: NotificationQuietHoursInput }>

type Props = Readonly<{
  /** The person's own window, as delivery reads it. */
  settings: EffectiveNotificationSettings
  /** The property in view, and its override if it has one. */
  property?: Readonly<{ id: string; name: string }>
  confirmFollow: () => void
  override: PersonalDeliveryWindow | null
  /** The recipient's delivery clock, e.g. "Sofia (UTC+3)" (ADR 0046 r.3). */
  clockLabel: string
  updateQuietHours: Action<QuietHoursUpdate, EffectiveNotificationSettings>
}>

/** A window in words, for the setting that follows it: "22:00 to 07:00", or no window at all. */
const quietHoursWords = (start: string | null, end: string | null): string =>
  start !== null && end !== null ? `${start} to ${end}` : 'no quiet hours'

/** The bypass saves as it is flipped: it says so while the request runs. */
function UrgentBypassSwitch({
  id,
  checked,
  disabled,
  accessibleName,
  onChange,
}: Readonly<{
  id: string
  checked: boolean
  /** Another quiet-hours save is running. */
  disabled: boolean
  accessibleName?: string
  /** Saves and reports its own refusal (a toast): it resolves `false` for one, and never rejects. */
  onChange: (value: boolean) => Promise<unknown>
}>) {
  const [saving, setSaving] = useState(false)
  return (
    <SettingSwitchRow
      id={id}
      label="Let urgent email through anyway"
      accessibleName={accessibleName}
      commit="immediate"
      pending={saving}
      disabled={disabled}
      checked={checked}
      onCheckedChange={(value) => {
        setSaving(true)
        return onChange(value).finally(() => setSaving(false))
      }}
    />
  )
}

export function NotificationQuietHoursCard({
  settings,
  property,
  confirmFollow,
  override,
  clockLabel,
  updateQuietHours,
}: Props) {
  const pending = updateQuietHours.isPending
  // The first bypass save creates an override without saving the editor's draft.
  // Once it arrives, the saved override alone keeps the editor open.
  const [startingOverride, setStartingOverride] = useState(false)
  if (override && startingOverride) setStartingOverride(false)
  const overriding = override !== null || startingOverride
  const personalWindow: PersonalDeliveryWindow = {
    quietHoursStart: settings.quietHoursStart,
    quietHoursEnd: settings.quietHoursEnd,
    urgentBypassEnabled: settings.urgentBypassEnabled,
  }
  // Starting an override copies the full effective window. Changing only
  // the urgent bypass must keep the inherited times, including an explicit
  // pair of null times on a saved override.
  const effective = override ?? personalWindow
  const propertyWindow = {
    propertyId: property?.id,
    quietHoursStart: effective.quietHoursStart,
    quietHoursEnd: effective.quietHoursEnd,
    urgentBypassEnabled: effective.urgentBypassEnabled,
  }
  const propertySaved = `Quiet hours updated for ${property?.name}`

  // A Save is a form submit: a refusal is the editor's banner, so it is rethrown
  // to the editor. A switch or a button is an immediate action: its refusal is a
  // toast.
  const saveEditor = async (data: QuietHoursUpdate['data'], done: string) => {
    await updateQuietHours({ data })
    toast.success(done)
  }
  const save = async (data: QuietHoursUpdate['data'], done: string): Promise<boolean> => {
    try {
      await saveEditor(data, done)
      return true
    } catch (error) {
      toast.error(actionFailureMessage("Couldn't update quiet hours.")(error))
      return false
    }
  }
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle as="h2">Quiet hours</CardTitle>
        <CardDescription>
          Quiet hours run on your own clock ({clockLabel}, set in{' '}
          <InlineLink to="/settings/profile" underline="always">
            Profile
          </InlineLink>
          ). Your daily digest follows your personal hours.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!property ? (
          <section aria-labelledby="quiet-hours-personal" className="space-y-3">
            <SectionTitle level={3} id="quiet-hours-personal">
              Your quiet hours
            </SectionTitle>
            <QuietHoursEditor
              key={`personal:${settings.quietHoursStart}:${settings.quietHoursEnd}`}
              start={settings.quietHoursStart}
              end={settings.quietHoursEnd}
              categoryLabel="Your quiet hours"
              disabled={pending}
              onSave={(quietHoursStart, quietHoursEnd) =>
                saveEditor(
                  {
                    ...personalWindow,
                    quietHoursStart,
                    quietHoursEnd,
                  },
                  'Quiet hours updated',
                )
              }
            />
            <UrgentBypassSwitch
              id="quiet-hours-urgent-bypass"
              checked={settings.urgentBypassEnabled}
              disabled={pending}
              onChange={(urgentBypassEnabled) =>
                save(
                  {
                    ...personalWindow,
                    urgentBypassEnabled,
                  },
                  'Quiet hours updated',
                )
              }
            />
          </section>
        ) : (
          <section aria-labelledby="quiet-hours-property" className="space-y-3">
            <SectionTitle level={3} id="quiet-hours-property">
              {property.name}
            </SectionTitle>
            <InheritedSetting
              source={
                <InlineLink
                  to="/settings/notifications"
                  hash="quiet-hours-personal"
                  underline="always"
                >
                  your quiet hours
                </InlineLink>
              }
              value={quietHoursWords(settings.quietHoursStart, settings.quietHoursEnd)}
              overridden={overriding}
              commit="immediate"
              disabled={pending}
              overrideLabel="Use different hours here"
              inheritLabel="Follow my quiet hours here"
              onOverride={() => setStartingOverride(true)}
              onInherit={() => (override ? confirmFollow() : setStartingOverride(false))}
              note={overriding ? undefined : 'The daily digest always does.'}
            />
            {overriding ? (
              <>
                <QuietHoursEditor
                  key={`${property.id}:${effective.quietHoursStart}:${effective.quietHoursEnd}`}
                  start={propertyWindow.quietHoursStart}
                  end={propertyWindow.quietHoursEnd}
                  categoryLabel={property.name}
                  disabled={pending}
                  onSave={(quietHoursStart, quietHoursEnd) =>
                    saveEditor(
                      {
                        ...propertyWindow,
                        quietHoursStart,
                        quietHoursEnd,
                      },
                      propertySaved,
                    )
                  }
                />
                <UrgentBypassSwitch
                  id="quiet-hours-property-urgent-bypass"
                  checked={propertyWindow.urgentBypassEnabled}
                  disabled={pending}
                  accessibleName={`Let urgent email through anyway at ${property.name}`}
                  onChange={(urgentBypassEnabled) =>
                    save(
                      {
                        ...propertyWindow,
                        urgentBypassEnabled,
                      },
                      propertySaved,
                    )
                  }
                />
                <p className="text-sm text-muted-foreground">
                  Leave both times empty to send this property&apos;s email at any hour.
                </p>
              </>
            ) : null}
          </section>
        )}
      </CardContent>
    </Card>
  )
}
