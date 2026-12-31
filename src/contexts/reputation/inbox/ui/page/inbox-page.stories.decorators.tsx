import type { Decorator } from '@storybook/react'
import { useState, type ComponentType, type ReactNode } from 'react'
import { InboxPageV2 } from './inbox-page-v2'
import type { InboxCtx } from './inbox-types'
import type { InboxPageNav } from './use-inbox-page'
import type { InboxServerFns } from './types'
import type { InboxSearchParams } from './inbox-search-schema'

export function inboxPageFrame(
  Sidebar: ComponentType<{ initiallyOpen: boolean; children: ReactNode }>,
) {
  // The canvas renders no sidebar. Use the icon rail's width for the Inbox panes.
  const inboxViewport: Decorator = (Story) => (
    <div className="h-dvh min-h-[800px] w-full bg-background text-foreground">
      <Sidebar initiallyOpen={false}>
        <main className="relative flex w-full flex-1 flex-col bg-background">
          <Story />
        </main>
      </Sidebar>
    </div>
  )
  return { parameters: { layout: 'fullscreen' as const }, decorators: [inboxViewport] }
}

/**
 * Story harness: holds the inbox `search` params in local state and feeds
 * row-click navigation back into them, mirroring how TanStack router owns
 * `search.itemId` in the real app. A no-op `onNavigate` (as a plain args story
 * would use) never updates `search.itemId`, so the detail pane could never
 * open — this harness makes interaction stories (row-click → detail open)
 * exercisable.
 */
export function InboxPageHarness({
  ctx,
  inboxFns,
  initialSearch = {},
  recordInboxVisit = true,
}: {
  ctx: InboxCtx
  inboxFns: InboxServerFns
  initialSearch?: InboxSearchParams
  recordInboxVisit?: boolean
}) {
  const [search, setSearch] = useState<InboxSearchParams>(initialSearch)
  const onNavigate: InboxPageNav = (o) =>
    setSearch((prev) => ({ ...prev, ...o.search(prev) }))
  return (
    <InboxPageV2
      ctx={ctx}
      search={search}
      onNavigate={onNavigate}
      inboxFns={inboxFns}
      recordInboxVisit={recordInboxVisit}
      scopeLabel={initialSearch.propertyId ? 'Cedar Bay Lodge' : 'All properties'}
    />
  )
}
