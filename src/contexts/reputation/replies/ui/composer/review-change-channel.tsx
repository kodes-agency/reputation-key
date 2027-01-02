// How the reply box tells the review drawn above it that the customer changed the review.
// Both are slots of `reply-composer.tsx`, so neither can reach the other with a prop.
import { createContext, useContext, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'

const ReviewChangeReport = createContext<((changed: boolean) => void) | null>(null)
const ReviewChanged = createContext(false)

export function ReviewChangeScope({
  children,
}: Readonly<{ children: ReactNode }>): ReactNode {
  const [changed, setChanged] = useState(false)
  return (
    <ReviewChangeReport value={setChanged}>
      <ReviewChanged value={changed}>{children}</ReviewChanged>
    </ReviewChangeReport>
  )
}

/** The reply box's end. It takes its report back when it leaves. */
export function useReviewChangeReport(changed: boolean): void {
  const report = useContext(ReviewChangeReport)
  useLayoutEffect(() => {
    report?.(changed)
    return () => report?.(false)
  }, [report, changed])
}

/** The review's end: true while the reply box asks the manager to read the new review. */
export function useReviewChanged(): boolean {
  return useContext(ReviewChanged)
}
