import type { ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { OwnerDisc } from '#/components/ui/owner-disc'
import { personInitials } from '#/components/ui/person-initials'
import { DataTableRow, DataTableCell } from '#/components/ui/data-table'
import { cn } from '#/shared/class-names/utils'
import type { PortalResultsPortalRow } from '#/contexts/reporting/public-api'
import { staffAccessLine, type StaffMember } from './staff-account-view'
import { staffProblem } from './staff-batch'
import {
  staffQuietWords,
  staffLastScanWords,
  staffLastScanInSentence,
  staffDaysSince,
} from './staff-no-scans-lately'
import { StaffInvitationRepair } from './staff-member-actions'

export function StaffAccountRow({
  member,
  alsoManager,
  actions,
  figures,
  zone,
  now,
  selectable,
  selected,
  onSelect,
  onOpen,
}: Readonly<{
  member: StaffMember
  alsoManager?: boolean
  actions?: ReactNode
  figures?: PortalResultsPortalRow
  zone?: string
  now: Date
  selectable: boolean
  selected: boolean
  onSelect: () => void
  onOpen: () => void
}>) {
  return (
    <DataTableRow key={member.participationId} tracks={2}>
      {selectable ? (
        // On a card the name spans both columns, so the box stands over its free end.
        <DataTableCell className="z-10 col-start-2 row-start-1 self-center justify-self-end @4xl:table-cell @4xl:p-3">
          <Checkbox
            aria-label={`Select ${member.displayName}`}
            checked={selected}
            onCheckedChange={onSelect}
          />
        </DataTableCell>
      ) : null}
      <DataTableCell
        className={cn(
          'col-span-2 col-start-1 row-start-1 whitespace-normal @4xl:table-cell @4xl:p-3',
          selectable && '@max-4xl:pr-8',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <OwnerDisc
            size="person"
            initials={personInitials(member.displayName)}
            isAssigned
            tone="neutral"
          />
          <div className="min-w-0">
            <Button variant="row-name" size="inline" onClick={onOpen}>
              {member.displayName}
            </Button>
            {alsoManager ? (
              <span className="ml-2 text-xs text-muted-foreground">Also a manager</span>
            ) : null}
            {member.email ? (
              <p className="break-all text-sm text-muted-foreground">{member.email}</p>
            ) : null}
          </div>
        </div>
      </DataTableCell>
      <DataTableCell
        className={cn(
          'col-span-2 text-sm wrap-break-word text-muted-foreground @max-4xl:whitespace-normal @4xl:table-cell @4xl:p-3',
          !member.group && '@max-4xl:hidden',
        )}
      >
        {member.group?.name ?? 'No group'}
      </DataTableCell>
      <StaffAccessCell member={member} actions={actions} />
      <DataTableCell className="col-start-1 text-sm @max-4xl:whitespace-normal @4xl:table-cell @4xl:p-3">
        <span className="font-mono">{figures?.kpis.scans.value ?? '—'}</span>
        <span className="@4xl:hidden"> scans this month</span>
      </DataTableCell>
      <DataTableCell className="col-start-2 text-sm @4xl:table-cell @4xl:p-3">
        <span className="tabular-nums">{figures?.kpis.ratings.value ?? '—'}</span>
        <span className="@4xl:hidden"> ratings this month</span>
      </DataTableCell>
      <DataTableCell className="col-span-2 text-sm @4xl:table-cell @4xl:p-3">
        <LastScan member={member} figures={figures} zone={zone} now={now} />
      </DataTableCell>
    </DataTableRow>
  )
}

/**
 * A card leaves out that someone signed in, and the whole cell when it then holds nothing:
 * `actions` can be an element that draws no button, so the button itself is what counts.
 */
function StaffAccessCell({
  member,
  actions,
}: Readonly<{ member: StaffMember; actions?: ReactNode }>) {
  const signedIn = member.access === 'active'
  return (
    <DataTableCell
      className={cn(
        'col-span-2 text-sm @max-4xl:whitespace-normal @4xl:table-cell @4xl:p-3',
        signedIn && !member.code && '@max-4xl:not-has-[button]:hidden',
      )}
    >
      <p className={cn(signedIn && '@max-4xl:hidden')}>
        {staffAccessLine(member.access)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <StaffInvitationRepair member={member} />
        {actions}
      </div>
      {member.code ? <p className="text-sm">{staffProblem(member.code)}</p> : null}
    </DataTableCell>
  )
}

/** When the code was last scanned, or the one warning for a person who has gone quiet. */
function LastScan({
  member,
  figures,
  zone,
  now,
}: Readonly<{
  member: StaffMember
  figures?: PortalResultsPortalRow
  zone?: string
  now: Date
}>) {
  let words: string | null = null
  if (zone && figures?.kpis.scans.evidence.state === 'ready') {
    const { lastScanAt } = figures
    const quiet = staffQuietWords({ ...member, lastScanAt, now, timeZone: zone })
    if (quiet) return <p className="text-warn">{quiet}</p>
    words = staffLastScanWords(staffDaysSince(lastScanAt, now, zone))
  }
  return (
    <>
      {/* The card says it as a sentence; the table has the column's head. */}
      <span className="@4xl:hidden">{`Last scan ${staffLastScanInSentence(words ?? '—')}`}</span>
      <span className="@max-4xl:hidden">{words ?? '—'}</span>
    </>
  )
}
