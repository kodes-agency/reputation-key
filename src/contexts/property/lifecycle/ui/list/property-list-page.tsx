// Properties — every property you manage, as one table you can sort, filter
// and search (docs/plan/property-list-table.md).
//
// The list is a management surface first: it renders for a manager whose fleet
// or setup read is slow or denied, and a column whose read is unavailable is
// left out rather than shown as zeros. The figures, the view counts and the
// order they allow are enrichments on top of the list.
//
// Presentational: the route owns the reads and the URL; this page receives the
// search and reports changes through `onSearchChange`.
import { Link } from '@tanstack/react-router'
import { Building2, SearchX } from 'lucide-react'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { AddActionLink } from '#/components/ui/add-action'
import { Button } from '#/components/ui/button'
import { ClearFiltersButton } from '#/components/ui/clear-filters-button'
import { EmptyState } from '#/components/ui/empty-state'
import { formatNumber } from '#/shared/format/format'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { GlossaryTerm } from '#/components/ui/glossary-term'
import { offersPropertySearch } from '#/components/ui/property-search'
import { partitionWorkspaceProperties } from '../property-workspace'
import type { PropertyListSearch, PropertyListSort } from './property-list-search-schema'
import { PropertyListRemoved } from './property-list-removed'
import { PropertyListTabs } from './property-list-summary'
import { PropertyListTable } from './property-list-table'
import { PropertyListToolbar } from './property-list-toolbar'
import { useShownThisVisit } from './use-shown-this-visit'
import {
  buildPropertyListRows,
  filterPropertyListRows,
  propertyListSearchPatch,
  resolvePropertyListView,
  sortPropertyListRows,
  summarizePropertyList,
  type DataState,
  type PropertyComparison,
  type PropertyListProperty,
  type PropertyListSummary,
  type PropertySetupProgress,
} from './property-list-view'

export type { PropertyComparison, PropertySetupProgress } from './property-list-view'

export interface PropertyListPageProps {
  properties: ReadonlyArray<PropertyListProperty>
  /** Keyed by property id; rows without an entry show no figures. */
  comparison?: ReadonlyMap<string, PropertyComparison>
  fleet: DataState
  /** Keyed by property id. */
  setup?: ReadonlyMap<string, PropertySetupProgress>
  setupState: DataState
  search: PropertyListSearch
  onSearchChange: (next: PropertyListSearch) => void
}

/**
 * Google import is the only way a property is created (decision 7), so a first
 * run opens it. A manager who cannot import is not sent to a flow that turns
 * them away, and a list whose properties were all removed is not a first run:
 * restoring one is the way back.
 */
function EmptyPropertyList({
  allRemoved,
  canImport,
}: Readonly<{ allRemoved: boolean; canImport: boolean }>) {
  if (allRemoved) {
    return (
      <EmptyState
        icon={Building2}
        title="No active properties"
        description="Every property you have is currently removed. Restore one to start working again."
      />
    )
  }
  return (
    <EmptyState
      icon={Building2}
      title="No properties yet"
      description={
        canImport
          ? undefined
          : 'Ask an account admin to import a property from Google or give you access to one.'
      }
      action={
        canImport ? (
          // At 320 px the label is wider than the box, so it wraps, balanced.
          <Button asChild wrap>
            <Link to="/properties/import-google">
              Import your first property from Google
            </Link>
          </Button>
        ) : undefined
      }
    />
  )
}

function describe(
  workspace: ReadonlyArray<PropertyListProperty>,
  summary: PropertyListSummary,
  fleet: DataState | 'partial',
  setup: DataState | 'partial',
): readonly string[] | undefined {
  if (workspace.length === 0) return undefined
  const facts = [workspace.length === 1 ? '1 property' : `${workspace.length} properties`]
  const paused = workspace.filter((property) => property.lifecycleState === 'suspended')
  if (paused.length > 0) facts.push(`${paused.length} paused`)
  if (workspace.length > 1 && fleet === 'ready' && summary.averageRating !== null) {
    const reviews =
      summary.ratedReviews === 1
        ? '1 Google review'
        : `${formatNumber(summary.ratedReviews)} Google reviews`
    facts.push(`Average rating ${summary.averageRating.toFixed(1)} from ${reviews}`)
  }
  if (fleet === 'partial' || setup === 'partial')
    facts.push('Some figures are unavailable')
  return facts
}

function propertyListModel({
  properties,
  comparison,
  fleet,
  setup,
  setupState,
  search,
}: PropertyListPageProps) {
  const { workspace, removed } = partitionWorkspaceProperties(properties)
  const view = resolvePropertyListView(search, { fleet, setup: setupState })
  const rows = buildPropertyListRows(workspace, comparison, setup)
  const visible = sortPropertyListRows(
    filterPropertyListRows(rows, view),
    view.appliedSort,
    view.appliedDir,
  )
  const several = workspace.length > 1
  const controls = several || view.show !== null || view.q.trim() !== ''
  const showRemoved = removed.length > 0 && search.tab === 'removed'
  const summary = summarizePropertyList(rows)
  // Use any figures that have arrived in the rows. A missing row prevents
  // totals for that read, including misleading zero counts in filter tabs.
  const fleetSummary =
    fleet === 'ready' && rows.some((row) => row.comparison === undefined)
      ? 'partial'
      : fleet
  const setupSummary =
    setupState === 'ready' && rows.some((row) => row.setup === undefined)
      ? 'partial'
      : setupState

  return {
    removed,
    view,
    visible,
    total: rows.length,
    title: several ? 'All properties' : 'Properties',
    meta: describe(workspace, summary, fleetSummary, setupSummary),
    controls,
    // A search in the address keeps its field, so it can be read and changed.
    searchable: offersPropertySearch(workspace.length) || view.q !== '',
    showRemoved,
    tabs: {
      current: showRemoved ? 'removed' : workspace.length ? view.show : null,
      summary,
      fleet: fleetSummary,
      setup: setupSummary,
    } as const,
  }
}

export function PropertyListPage(props: PropertyListPageProps) {
  const { fleet, setupState, search, onSearchChange } = props
  const canImport = usePermissions().can('property.import_gbp_v2')
  const { removed, view, visible, total, title, meta, showRemoved, tabs, ...toolbar } =
    propertyListModel(props)
  // Clearing the search to type another name must not take the field away.
  const searchable = useShownThisVisit(toolbar.searchable)
  const controls = toolbar.controls || searchable
  const update = (patch: Partial<PropertyListSearch>) =>
    onSearchChange(propertyListSearchPatch(search, patch))
  const onSort = (sort: PropertyListSort) =>
    update(
      sort === view.sort
        ? { sort, dir: view.dir === 'asc' ? 'desc' : 'asc' }
        : { sort, dir: undefined },
    )

  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={title}
        meta={meta}
        actions={
          canImport ? (
            // Quiet: a Property is imported rarely, and this list is read daily.
            <AddActionLink to="/properties/import-google" variant="outline">
              Import from Google
            </AddActionLink>
          ) : undefined
        }
      />

      {controls || removed.length > 0 ? (
        <PropertyListTabs search={search} {...tabs} removed={removed.length} />
      ) : null}
      {showRemoved ? (
        <PropertyListRemoved properties={removed} />
      ) : total === 0 ? (
        <EmptyPropertyList allRemoved={removed.length > 0} canImport={canImport} />
      ) : (
        <section aria-label="Property list" className="flex flex-col gap-4">
          {controls ? (
            <PropertyListToolbar
              view={view}
              fleet={fleet}
              setup={setupState}
              shown={visible.length}
              total={total}
              searchable={searchable}
              onChange={update}
            />
          ) : null}
          {visible.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No properties match"
              action={
                <ClearFiltersButton
                  variant="outline"
                  searching={view.q.trim() !== ''}
                  onClear={() => update({ q: undefined, show: undefined })}
                />
              }
            />
          ) : (
            <PropertyListTable
              rows={visible}
              view={view}
              fleet={fleet}
              setup={setupState}
              onSort={onSort}
            />
          )}
          {fleet === 'ready' ? (
            <p className="text-sm text-muted-foreground">
              Ratings and review counts are Google’s own.{' '}
              <GlossaryTerm term="needs-attention">Needs attention</GlossaryTerm> counts
              work waiting on you.
            </p>
          ) : null}
        </section>
      )}
    </PageShell>
  )
}
