import { ChevronRight, Lock } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { SectionTitle } from '#/components/ui/section-title'
import type { MemberRow, PropertyRef } from '#/contexts/identity/members/ui/member-table'
import type { StaffMember } from '../accounts/staff-account-view'

type Entry = PropertyRef &
  Readonly<{
    members?: readonly Pick<StaffMember, 'access' | 'managerUserId' | 'portalId'>[]
    alerts?: readonly Readonly<{ userId: string }>[]
  }>

// Scope is already resolved for each property. Missing roster data is unknown,
// never a count of zero, and an alert assignment is independent of access.
export function directoryManagers(
  members: readonly MemberRow[],
  properties: readonly Entry[],
) {
  const codeHolders = new Set<string>()
  const alerts = new Map<string, string[]>()
  for (const property of properties) {
    for (const row of property.members ?? []) {
      if (row.access === 'active' && row.portalId && row.managerUserId)
        codeHolders.add(row.managerUserId)
    }
    for (const { userId } of property.alerts ?? []) {
      alerts.set(userId, [...(alerts.get(userId) ?? []), property.name])
    }
  }
  return members
    .filter((row) => row.role === 'AccountAdmin' || row.role === 'PropertyManager')
    .map((member) => ({
      ...member,
      hasStaffCode: codeHolders.has(member.userId),
      reviewAlerts: alerts.get(member.userId) ?? [],
    }))
}

function summary(members: NonNullable<Entry['members']>) {
  if (!members.length) return 'No staff yet'
  const pending = members.filter((m) => m.access !== 'active').length
  return `${members.length} staff${pending ? ` · ${pending} not joined` : ''}`
}

export function StaffDirectory({
  properties,
}: Readonly<{ properties: readonly Entry[] }>) {
  return (
    <section aria-label="Staff by property" className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <SectionTitle>Staff</SectionTitle>
        <p className="text-sm text-muted-foreground">
          They show customers their own QR code and see their own results.
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        Open a property under Staff to see its team and change who gets review alerts.
      </p>
      <div className="grid gap-x-6 md:grid-cols-2">
        {properties.map(({ id, name, members }) => (
          <Link
            key={id}
            to="/properties/$propertyId/people"
            params={{ propertyId: id }}
            className="flex min-h-12 min-w-0 items-center justify-between gap-3 border-t py-2 hover:text-primary"
          >
            <div className="min-w-0">
              <p className="font-medium wrap-anywhere">{name}</p>
              {members ? (
                <p className="text-sm text-muted-foreground">{summary(members)}</p>
              ) : null}
            </div>
            <ChevronRight className="size-4 shrink-0" aria-hidden />
          </Link>
        ))}
      </div>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Lock className="size-4 shrink-0" aria-hidden />
        You can’t change or remove yourself. Another account admin can.
      </p>
    </section>
  )
}
