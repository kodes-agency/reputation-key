import { Button } from '#/components/ui/button'
import { useStaffAccounts } from '#/contexts/identity/staff/ui/accounts/staff-accounts-context'
import type { StaffMember } from '#/contexts/identity/staff/ui/accounts/staff-account-view'
// One Portal in the overview. One DOM for every width: below a 56 rem container
// a row is a card (name and menu, then Edit and Share); from 56 rem it is a
// table row. The same rule as the Properties list, so a Portal's name renders
// once, which Storybook (no CSS container queries to lean on) and the e2e
// journeys both rely on.
import { OwnerDisc } from '#/components/ui/owner-disc'
import { personInitials } from '#/components/ui/person-initials'
import { StaffPortalMeta } from '#/contexts/identity/staff/ui/accounts/staff-portal-meta'
import type { ReactNode } from 'react'
import { DataTableRow } from '#/components/ui/data-table'
import { TableCell, TableHead } from '#/components/ui/table'
import { cn } from '#/shared/class-names/utils'
import { PortalAttentionLine } from './portal-attention-line'
import {
  PortalManagersCell,
  PortalMetaLine,
  PortalNameLink,
} from './portal-overview-cells'
import type { PortalArchiveMutations } from './portal-archive-dialog'
import { useOverviewClasses } from './portal-overview-density'
import { PortalMeasureCells } from './portal-overview-measure-cells'
import type { MeasureSlot } from './portal-overview-results'
import { PortalRowButtons, PortalRowMenu } from './portal-overview-row-actions'
import type { PortalOverviewItem } from './portal-overview-view'

/** Columns a head row spans: Portal, Responsible, the actions, the menu. */
export const PORTAL_OVERVIEW_COLUMNS = 4

type Props = PortalArchiveMutations &
  Readonly<{
    item: PortalOverviewItem
    /** This Portal's figures: drawn beside its name in a table, as one line in a card. */
    staffHint?: boolean
    figures: MeasureSlot
    propertyId: string
    /** A flat list has no group heads, so the row says which group it is in. */
    showGroup: boolean
    /** Extra entries in the "more actions" menu. */
    menuExtra?: ReactNode
    /** How many heads the row stands under: its Property's, its group's, or both. */
    depth: 0 | 1 | 2
  }>

export function PortalOverviewTableRow({
  item,
  staffHint,
  figures,
  propertyId,
  showGroup,
  menuExtra,
  depth,
  archiveMutation,
  restoreMutation,
  disableMutation,
}: Props) {
  const staff = useStaffAccounts()
  const classes = useOverviewClasses()
  const { row } = item
  const member = staff?.members.find(
    (member) =>
      member.portalId === row.portalId || member.participationId === row.portalId,
  )
  const unmade = isUnmade(member)
  const archived = row.publicationState === 'archived'
  const draft = row.publicationState === 'draft'
  return (
    <DataTableRow>
      <PortalRowNameCell
        item={item}
        member={member}
        staffHint={staffHint}
        // A draft has no results: its card says so by saying nothing, as its table row does.
        summary={figures.kind === 'figures' && !draft ? figures.measures.summary : null}
        propertyId={propertyId}
        showGroup={showGroup}
        depth={depth}
      />
      <PortalMeasureCells slot={figures} draft={draft} />
      <TableCell className={classes.managersCell}>
        {archived ? null : <PortalManagersCell managers={item.managers} />}
      </TableCell>
      <TableCell className={classes.buttonsCell}>
        {unmade || row.kind === 'personal' ? null : (
          <PortalRowButtons item={item} propertyId={propertyId} />
        )}
      </TableCell>
      <TableCell className={classes.menuCell}>
        {row.kind === 'personal' ? null : (
          <PortalRowMenu
            item={item}
            propertyId={propertyId}
            archiveMutation={archiveMutation}
            restoreMutation={restoreMutation}
            disableMutation={disableMutation}
            extra={menuExtra}
          />
        )}
      </TableCell>
    </DataTableRow>
  )
}

/** The row's header: the Portal's or person's name, what needs doing, and one line under it. */
function PortalRowNameCell({
  item,
  member,
  staffHint,
  summary,
  propertyId,
  showGroup,
  depth,
}: Pick<Props, 'item' | 'staffHint' | 'propertyId' | 'showGroup' | 'depth'> &
  Readonly<{
    member: StaffMember | undefined
    summary: string | null
  }>) {
  const staff = useStaffAccounts()
  const classes = useOverviewClasses()
  const { row } = item
  const unmade = isUnmade(member)
  return (
    <TableHead
      scope="row"
      className={cn(
        classes.nameCell,
        depth === 1 && classes.nameCellDepth1,
        depth === 2 && classes.nameCellDepth2,
      )}
    >
      <div className={cn('flex min-w-0 flex-col', classes.nameLines)}>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {row.kind === 'personal' ? (
            <OwnerDisc
              size="person"
              initials={personInitials(row.name)}
              isAssigned
              tone="neutral"
            />
          ) : null}
          {member ? (
            <Button
              variant="row-name"
              size="inline"
              touch
              onClick={() => staff?.openPerson?.(member.participationId)}
            >
              {row.name}
            </Button>
          ) : (
            <PortalNameLink
              row={{ propertyId, portalId: row.portalId, name: row.name }}
            />
          )}
          {unmade ? null : <PortalAttentionLine item={item} propertyId={propertyId} />}
        </div>
        {row.kind === 'personal' ? (
          <>
            <StaffPortalMeta
              portalId={row.portalId}
              hint={staffHint}
              skipsRating={row.skipPrivateRating === true}
            />
            {summary ? (
              <p className={cn('text-sm', classes.cardOnly)}>{summary}</p>
            ) : null}
          </>
        ) : (
          <PortalMetaLine item={item} showGroup={showGroup} summary={summary} />
        )}
      </div>
    </TableHead>
  )
}

/** A person whose portal could not be made has nothing to fix or open on it. */
function isUnmade(member: StaffMember | undefined) {
  return member?.access === 'failed' && !member.portalId
}
