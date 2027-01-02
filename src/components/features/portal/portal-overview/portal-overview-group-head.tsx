// The head of a group in the overview: a button that folds the group's Portals
// away, the group's name (a link to the group's page) and how many Portals it
// holds, its figures, and the group's actions menu. The ungrouped head is not a
// group: it has no page and no menu.
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { OwnerDisc } from '#/components/ui/owner-disc'
import { personInitials } from '#/components/ui/person-initials'
import { staffSectionCount, overviewSectionName } from './portal-staff-sections'
import { Folder } from 'lucide-react'
import { TableCell, TableHead, TableRow } from '#/components/ui/table'
import { cn } from '#/shared/class-names/utils'
import { useOverviewClasses } from './portal-overview-density'
import { PortalMeasureCells } from './portal-overview-measure-cells'
import { groupHeadCount, type MeasureSlot } from './portal-overview-results'
import { PORTAL_OVERVIEW_COLUMNS } from './portal-overview-table-row'
import {
  countBesideName,
  describeGroupCount,
  type PortalOverviewSection,
} from './portal-overview-view'
import { PortalOverviewToggle } from './portal-overview-toggle'

type Props = Readonly<{
  propertyId: string
  /** The group's actions menu; the ungrouped head has none. */
  actions?: ReactNode
  section: PortalOverviewSection
  /** The group's own figures: its scans, ratings, average, Google opens and notes. */
  figures: MeasureSlot
  /** How many Portals the results count in the group today; null until they arrive. */
  readCount: number | null
  expanded: boolean
  onToggle: () => void
  /** Under a Property's head: indented, and without the shade the Property's head has. */
  nested?: boolean
}>

export function PortalOverviewGroupHead({
  propertyId,
  actions,
  section,
  figures,
  readCount,
  expanded,
  onToggle,
  nested = false,
}: Props) {
  const classes = useOverviewClasses()
  const name = overviewSectionName(section)
  const { members, matched } = groupHeadCount(section, readCount)
  const summary = figures.kind === 'figures' ? figures.measures.summary : null
  return (
    <TableRow
      className={cn(
        classes.groupRow,
        // Under a Property's head the group is lighter: no shade of its own. As a card
        // it is set in from the Property's head (a table row has no margin, so this is
        // the card's alone), as the table does with its padding.
        nested &&
          'ml-4 @4xl:bg-transparent @4xl:hover:bg-transparent @4xl:has-aria-expanded:bg-transparent',
      )}
    >
      <TableHead
        // Under a Property's head the Property is the rowgroup header; a group's own
        // head covers only its row, not the Portals of the groups beside it.
        scope={nested ? 'row' : 'rowgroup'}
        colSpan={figures.kind === 'off' ? PORTAL_OVERVIEW_COLUMNS - 1 : 1}
        className={cn(classes.groupName, nested && '@4xl:pl-8')}
      >
        <PortalOverviewToggle name={name} expanded={expanded} onToggle={onToggle} />
        <span className={classes.groupWords}>
          {nested && section.group ? (
            <Folder
              aria-hidden="true"
              className="mr-1 inline size-4 align-middle text-muted-foreground @4xl:hidden"
            />
          ) : null}
          {section.group ? (
            <Link
              to="/properties/$propertyId/portals/groups/$groupId"
              params={{ propertyId, groupId: section.group.id }}
              className="rounded-sm font-medium underline-offset-4 hover:underline focus-ring max-md:inline-block max-md:min-h-(--control-touch) max-md:min-w-(--control-touch) max-md:max-w-full max-md:py-3 max-md:wrap-anywhere"
            >
              {name}
            </Link>
          ) : (
            <span className="font-medium">{name}</span>
          )}
          <span className="text-sm text-muted-foreground">
            {countBesideName(
              !section.staff
                ? describeGroupCount(members, matched)
                : matched === members
                  ? staffSectionCount(section.staff)
                  : `${matched} of ${members}`,
            )}
          </span>
          <StaffDiscs staff={section.staff} />
          {summary ? <span className={classes.groupSummary}>{summary}</span> : null}
        </span>
      </TableHead>
      <PortalMeasureCells slot={figures} strong />
      {figures.kind === 'off' ? null : (
        <TableCell
          colSpan={PORTAL_OVERVIEW_COLUMNS - 2}
          className={classes.groupSpacer}
        />
      )}
      {/* One place for the menu at every width: a corner of the card, a column of the table. */}
      <TableCell className={classes.groupActions}>{actions}</TableCell>
    </TableRow>
  )
}

function StaffDiscs({ staff }: Readonly<{ staff: PortalOverviewSection['staff'] }>) {
  if (!staff) return null
  return (
    // A bare span may not be named: as an image the stack is read by its people.
    <span
      role="img"
      className="ml-2 inline-flex items-center gap-1"
      aria-label={staff.names.join(', ')}
    >
      {staff.names.slice(0, 3).map((name, index) => (
        <OwnerDisc
          key={`${index}-${name}`}
          initials={personInitials(name)}
          isAssigned
          tone="neutral"
        />
      ))}
      {staff.count > 3 ? (
        <span className="text-xs text-muted-foreground">+{staff.count - 3}</span>
      ) : null}
    </span>
  )
}
