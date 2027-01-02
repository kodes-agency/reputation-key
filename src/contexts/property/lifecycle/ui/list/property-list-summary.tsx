// Each view has an address. The search text and ordering survive a visit to
// Removed. Counts describe the full working list, before the search is applied.
import type { ReactNode } from 'react'
import { LinkTab, LinkTabs } from '#/components/ui/link-tabs'
import { TabCount } from '#/components/ui/tabs'
import type { PropertyListSearch, PropertyListShow } from './property-list-search-schema'
import {
  propertyListSearchPatch,
  type DataState,
  type PropertyListSummary,
} from './property-list-view'
import { useShownThisVisit } from './use-shown-this-visit'

type Props = Readonly<{
  search: PropertyListSearch
  current: PropertyListShow | 'removed' | null
  summary: PropertyListSummary
  removed: number
  fleet: DataState | 'partial'
  setup: DataState | 'partial'
}>

export function PropertyListTabs({
  search,
  current,
  summary,
  removed,
  fleet,
  setup,
}: Props) {
  const waiting = fleet === 'ready' ? summary.propertiesNeedingAttention : undefined
  const unfinished = setup === 'ready' ? summary.propertiesWithSetupLeft : undefined
  // A view drawn before its count was known stays, whatever the count turns out to be.
  const keepsWaiting = useShownThisVisit(fleet === 'loading' || fleet === 'partial')
  const keepsUnfinished = useShownThisVisit(setup === 'loading' || setup === 'partial')

  function tab(label: ReactNode, show: PropertyListShow | null, count?: number) {
    return (
      <LinkTab
        key={show ?? 'all'}
        to="/properties"
        search={propertyListSearchPatch(search, {
          tab: undefined,
          show: show ?? undefined,
        })}
        current={current === show}
      >
        {label}
        {count !== undefined ? <TabCount>{count}</TabCount> : null}
      </LinkTab>
    )
  }
  // A view that would list nothing, or the whole list, narrows nothing, so it has
  // no tab unless the person is on it. A count not yet known says neither.
  function view(label: string, show: PropertyListShow, count?: number, kept = false) {
    const narrows = count !== 0 && count !== summary.properties
    return narrows || kept || current === show ? tab(label, show, count) : null
  }
  const views =
    summary.properties > 0
      ? [
          fleet !== 'unavailable'
            ? view('Needs attention', 'attention', waiting, keepsWaiting)
            : null,
          setup !== 'unavailable'
            ? view('Setup to finish', 'setup', unfinished, keepsUnfinished)
            : null,
          view('Google not linked', 'google', summary.properties - summary.googleLinked),
        ]
      : []
  // "All properties" alone is not a choice.
  if (removed === 0 && views.every((item) => item === null)) return null
  return (
    <div className="@container">
      <LinkTabs aria-label="Which properties">
        {tab(
          // One word where the list is stacked, so three views fit a phone.
          <span>
            All <span className="@max-4xl:sr-only">properties</span>
          </span>,
          null,
          summary.properties,
        )}
        {views}
        {removed > 0 ? (
          <LinkTab
            to="/properties"
            search={propertyListSearchPatch(search, { tab: 'removed' })}
            current={current === 'removed'}
          >
            Removed
            <TabCount>{removed}</TabCount>
          </LinkTab>
        ) : null}
      </LinkTabs>
    </div>
  )
}
