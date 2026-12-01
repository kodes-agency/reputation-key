// The Portals overview's window. It is the reader's own viewing preference,
// remembered in the browser, never in the URL (see overview-range-store); the
// Results page carries its period in its own address. The server renders before any of it is
// readable: on the server the hook reports `ready: false`, and the page reads
// nothing until the browser has looked, so the stored range is fetched once
// rather than the default and then it.
import { useSyncExternalStore } from 'react'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { storedOverviewRange } from '../../../../contexts/reporting/portal-results/ui/portal-results-window'
import {
  readOverviewRange,
  rememberOverviewRange,
  subscribeOverviewRange,
} from './overview-range-store'

export function useOverviewRange() {
  const timeRange = useSyncExternalStore(subscribeOverviewRange, readOverviewRange, () =>
    storedOverviewRange(null),
  )
  const ready = useHydrated()
  return { timeRange, setTimeRange: rememberOverviewRange, ready } as const
}
