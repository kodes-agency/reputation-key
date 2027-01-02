import type { ReactNode } from 'react'
import { Skeleton } from '#/components/ui/skeleton'
import { CaseActions, CaseFact, CaseFacts } from './inbox-case-phone-layout'

/**
 * What the detail pane draws while its first read is on its way: the case
 * toolbar's row, the conversation, and the composer's dock, each in the box it
 * fills once loaded, so the page does not jump when the pane arrives. The header
 * above is already the real one (the list row has what it needs).
 *
 * From `md` the classes of the two bars repeat the toolbar's (`inbox-case-toolbar.tsx`)
 * and the composer region's (`reply-composer.tsx`) frame, and the dock is a compose
 * form's height (a head row, a text box, a foot row), the usual first state there. On a
 * phone the dock is the closed reply bar the pane opens on, and the toolbar is its own
 * boxes: one line of facts under the title, and the row of three buttons.
 */
export function InboxDetailPending(): ReactNode {
  return (
    <>
      <div aria-hidden="true" className="shrink-0">
        <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b px-5 py-1 max-md:hidden lg:px-6">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
          <Skeleton className="ml-auto h-8 w-20" />
        </div>
        <div
          data-case-toolbar-placeholder="phone"
          className="flex flex-col border-b md:hidden"
        >
          <CaseFacts>
            <CaseFact>
              <Skeleton className="my-0.75 h-3 w-36" />
            </CaseFact>
          </CaseFacts>
          <CaseActions>
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
          </CaseActions>
        </div>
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
