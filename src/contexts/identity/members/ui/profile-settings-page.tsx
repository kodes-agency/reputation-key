import type { ReactNode } from 'react'
import { ChevronRight, CircleUserRound } from 'lucide-react'
import { useServedNow } from '#/components/hooks/served-clock'
import { BackLink } from '#/components/ui/back-link'
import { NavLink } from '#/components/ui/nav-link'
import { OwnerDisc } from '#/components/ui/owner-disc'
import { personInitials } from '#/components/ui/person-initials'
import type { Role } from '#/shared/domain/roles'
import { formatPersonalDate } from '#/shared/format/format-date-time'
import { describeTimezone } from '#/shared/format/timezone-display'
import { ProfileSettingsForm, type Props as FormProps } from './profile-settings-form'
import { roleLabel } from './role-utils'

type Clock = Readonly<{ timezone: string; locale: string }>
type Props = FormProps &
  Readonly<{
    role: Role
    edit?: 'details' | 'format'
    clock?: Clock | null
    formatting?: ReactNode
  }>

function dateSample(clock: Clock, now: Date) {
  try {
    return formatPersonalDate(now, { locale: clock.locale, timeZone: clock.timezone })
  } catch {
    // Older memberships can have a locale or fixed offset this device cannot format.
    return clock.locale
  }
}

function ClockLinks({ clock }: Readonly<{ clock: Clock }>) {
  const now = useServedNow()
  const rows = [
    { label: 'Time zone', value: describeTimezone(clock.timezone, now).label },
    { label: 'Date format', value: dateSample(clock, now) },
  ]
  return (
    <div className="divide-y border-b">
      {rows.map(({ label, value }) => (
        <NavLink
          key={label}
          current={false}
          to="/settings/profile"
          search={{ edit: 'format' }}
          className="focus-ring flex items-center gap-3 py-4 text-sm hover:bg-muted/50"
        >
          <span className="shrink-0 text-muted-foreground">{label}</span>
          <span className="ml-auto min-w-0 text-right font-medium">{value}</span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </NavLink>
      ))}
    </div>
  )
}

/** The two edits have their own addresses so reload and Back keep the right form. */
export function ProfileSettingsPage({ role, edit, clock, formatting, ...form }: Props) {
  const { user } = form
  if (edit === 'details' || (edit === 'format' && formatting)) {
    return (
      <div className="space-y-4">
        <BackLink label="Back to profile" to="/settings/profile" search={{}} />
        {edit === 'details' ? <ProfileSettingsForm {...form} /> : formatting}
      </div>
    )
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted p-5">
        {user.image ? (
          <img
            alt=""
            src={user.image}
            width={44}
            height={44}
            className="size-11 rounded-full object-cover"
          />
        ) : (
          <OwnerDisc
            initials={personInitials(user.name)}
            tone="accent"
            size="person"
            isAssigned
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{user.name}</p>
          <p className="text-sm text-muted-foreground">{user.email}</p>
        </div>
        <span className="text-sm text-muted-foreground">{roleLabel(role)}</span>
      </div>
      {clock ? <ClockLinks clock={clock} /> : formatting}
      <NavLink
        current={false}
        to="/settings/profile"
        search={{ edit: 'details' }}
        className="focus-ring flex items-center gap-3 border-b py-4 text-sm hover:bg-muted/50"
      >
        <CircleUserRound aria-hidden className="size-5 shrink-0 text-link" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Edit profile</span>
          <span className="text-muted-foreground">Name and avatar</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </NavLink>
    </div>
  )
}
