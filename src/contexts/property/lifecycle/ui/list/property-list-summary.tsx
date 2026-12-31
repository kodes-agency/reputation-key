// Each view has an address. The search text and ordering survive a visit to
// Removed. Counts describe the full working list, before the search is applied.
import { LinkTab, LinkTabs } from '#/components/ui/link-tabs'
import { TabCount } from '#/components/ui/tabs'
import type { PropertyListSearch, PropertyListShow } from './property-list-search-schema'
import {
  propertyListSearchPatch,
  type DataState,
  type PropertyListSummary,
} from './property-list-view'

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
  function tab(label: string, show: PropertyListShow | null, count?: number) {
    return (
      <LinkTab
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
  return (
    <LinkTabs aria-label="Which properties">
      {tab('All properties', null, summary.properties)}
      {summary.properties > 0 ? (
        <>
          {fleet !== 'unavailable'
            ? tab(
                'Needs attention',
                'attention',
                fleet === 'ready' ? summary.propertiesNeedingAttention : undefined,
              )
            : null}
          {setup !== 'unavailable'
            ? tab(
                'Setup to finish',
                'setup',
                setup === 'ready' ? summary.propertiesWithSetupLeft : undefined,
              )
            : null}
          {tab('Google not linked', 'google', summary.properties - summary.googleLinked)}
        </>
      ) : null}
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
  )
}
