import { useEffect } from 'react'

/** Told whether a setup step has a question open, so its page can hold back its own main button. */
export type OnAskingChange = (isAsking: boolean) => void

/** Says that a question is open, and takes it back when it is answered or leaves the page. */
export function useReportAsking(
  isAsking: boolean,
  onAskingChange: OnAskingChange | undefined,
): void {
  useEffect(() => {
    if (!isAsking || !onAskingChange) return
    onAskingChange(true)
    return () => onAskingChange(false)
  }, [isAsking, onAskingChange])
}
