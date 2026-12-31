import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

// The pane's mutation can outlive the dialog, even when both items are
// already cached. Keep its failure on the submitting dialog alone. If Back
// removed that dialog, report the failure without any guest details.
export function useInboxDialogError(open: boolean, lateMessage: string) {
  const visible = useRef(false)
  const [refusal, setRefusal] = useState<unknown>(null)
  useLayoutEffect(() => {
    visible.current = open
    return () => {
      visible.current = false
    }
  }, [open])
  return {
    refusal,
    clear: () => setRefusal(null),
    report: (error: unknown) => {
      if (visible.current) setRefusal(error)
      else toast.error(lateMessage)
    },
  }
}
