import { useEffect, useState } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'

/** How long rows that have arrived wait for the counts before they are drawn alone. */
const COUNTS_WAIT_MS = 1_000

/** True from the request to its first answer; a failure is an answer, also before a retry. */
export function isFirstAnswerComing(
  query: Pick<UseQueryResult, 'isFetched' | 'failureCount'>,
): boolean {
  return !query.isFetched && query.failureCount === 0
}

type RowsLoading = Readonly<{
  isListLoading: boolean
  areCountsComing: boolean
  /** The counts may put a row above the list, which only the compact layout draws. */
  mayHaveShortcut: boolean
  isCompactLayout: boolean
}>

/**
 * Whether the skeleton stands where the rows will. Rows that are here stay behind it a
 * little longer while the counts are on their way: a row that the counts put above them
 * afterwards would push the first one from under a thumb. Counts that do not come are
 * given up for the rest of the visit, so they never take away rows on screen.
 */
export function useRowsLoading({
  isListLoading,
  areCountsComing,
  mayHaveShortcut,
  isCompactLayout,
}: RowsLoading): boolean {
  const isWaiting =
    !isListLoading && areCountsComing && mayHaveShortcut && isCompactLayout
  const [hasGivenUp, setHasGivenUp] = useState(false)
  useEffect(() => {
    if (!isWaiting) return
    const timeout = setTimeout(() => setHasGivenUp(true), COUNTS_WAIT_MS)
    return () => clearTimeout(timeout)
  }, [isWaiting])
  return isListLoading || (isWaiting && !hasGivenUp)
}
