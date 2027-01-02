import type { ReactNode } from 'react'
import { Skeleton } from '#/components/ui/skeleton'

/**
 * What the detail pane draws while its first read is on its way: the case
 * toolbar's row, the conversation, and the composer's dock, each in the box it
 * fills once loaded, so the page does not jump when the pane arrives. The header
 * above is already the real one (the list row has what it needs).
 *
 * The classes of the two bars repeat the toolbar's (`inbox-case-toolbar.tsx`)
 * and the composer region's (`reply-composer.tsx`) frame. On a phone the dock is
 * the closed reply bar the pane opens on; from `md` it is a compose form's height
 * (a head row, a text box, a foot row), the usual first state there.
 *
 * On a phone the toolbar's row is two lines: the status, the owner and the reply
 * date, then the priority and the escalation. The list row does not say whether an
 * open review has a reply date, and most in the work lists have: older imports are
 * kept out of them. Without a date only one that is not escalated fits one line.
 */
export function InboxDetailPending(): ReactNode {
  return (
    <>
      <div
        aria-hidden="true"
        data-case-toolbar-placeholder=""
        className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-5 py-1 max-md:min-h-11 max-md:px-4 max-md:py-0.5 lg:px-6"
      >
        <Skeleton className="h-8 w-24 max-md:h-11 max-md:w-36" />
        <Skeleton className="h-8 w-28 max-md:hidden" />
        <Skeleton className="ml-auto h-8 w-20 max-md:h-11 max-md:w-28" />
        <Skeleton className="h-11 w-48 md:hidden" />
      </div>

      <section
        aria-label="Conversation"
        aria-busy="true"
        className="min-h-0 flex-1 overflow-hidden"
      >
        <div className="flex min-w-0 flex-col gap-6 p-5 max-md:px-4 lg:p-6">
          <Skeleton className="h-6 w-3/4" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-4 w-1/2" />
          <span className="sr-only" role="status">
            Loading the review…
          </span>
        </div>
      </section>

      <div
        aria-hidden="true"
        className="shrink-0 border-t px-5 py-4 max-md:px-4 max-md:py-2.5 lg:px-6"
      >
        <Skeleton className="h-12 w-full md:hidden" />
        <div className="flex flex-col gap-3 max-md:hidden">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-9 w-28 self-end" />
        </div>
      </div>
    </>
  )
}
