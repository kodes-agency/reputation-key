import { useCallback, useMemo, useState, type SetStateAction } from 'react'
import type { InboxItem, InboxQueue } from '#/contexts/reputation/public-api'
import type { InboxFilterValues } from './inbox-filters'
import { visibleInboxSelection } from './inbox-selection'

function selectionScope(
  orgId: string | undefined,
  queue: InboxQueue,
  filters: InboxFilterValues,
) {
  return JSON.stringify([
    orgId,
    queue,
    filters.sourceType,
    filters.ratingMin,
    filters.ratingMax,
    filters.attention,
    filters.aspect,
    filters.polarity,
    filters.issue,
    filters.voice,
    filters.since,
    filters.until,
    filters.propertyId,
    filters.q,
    filters.sort,
  ])
}

export function useScopedInboxSelection(
  orgId: string | undefined,
  queue: InboxQueue,
  filters: InboxFilterValues,
  items: readonly InboxItem[],
) {
  const scope = selectionScope(orgId, queue, filters)
  const visible = useMemo(() => new Set<string>(items.map((item) => item.id)), [items])
  const [selection, setSelection] = useState<{
    scope: string
    ids: ReadonlyArray<string>
  }>({ scope, ids: [] })
  // Retire missing choices permanently, including while a refused list is empty.
  const selectedIds =
    selection.scope === scope ? visibleInboxSelection(selection.ids, visible) : []
  if (selection.ids !== selectedIds) setSelection({ scope, ids: selectedIds })
  const setSelectedIds = useCallback(
    (next: SetStateAction<ReadonlyArray<string>>) => {
      setSelection((current) => {
        if (current.scope !== scope) return current
        const ids = typeof next === 'function' ? next(current.ids) : next
        return {
          scope,
          ids: visibleInboxSelection(ids, visible),
        }
      })
    },
    [scope, visible],
  )
  return { selectedIds, setSelectedIds } as const
}
