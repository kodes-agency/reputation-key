// Inbox page parts — presentational sub-components split from
// inbox-page-v2.tsx for line-count compliance.

import { FullBleedFrame, PageShell } from '#/components/layout/page-shell'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { InboxDetailState } from '#/contexts/reputation/inbox/ui/use-inbox-detail'
import { InboxDetailPanel } from '#/contexts/reputation/inbox/ui/inbox-detail-panel'
import { PageHeader } from '#/components/layout/page-header'
import { Panel, Separator, type LayoutStorage } from 'react-resizable-panels'
import { Inbox } from 'lucide-react'
import { EmptyState } from '#/components/ui/empty-state'
import type { InboxKind } from './inbox-queues'

/**
 * Stable Panel ids for the desktop inbox layout.
 *
 * `useDefaultLayout` persists a `{ [panelId]: size }` map, so these ids are
 * part of the saved-layout contract: renaming one orphans stored layouts.
 * Without them the panels fall back to `useId`, which is not stable across
 * releases.
 */
export const INBOX_PANEL_IDS = {
  list: 'inbox-list',
  detail: 'inbox-detail',
} as const

/**
 * v4 renders a Panel as an outer flex box (`overflow: visible`) wrapping an
 * inner content div that it hard-codes to `overflow: auto`. `className` lands
 * on that inner div, so a Tailwind `overflow-hidden` class loses to the inline
 * style. Passing overflow through `style` is the only way to keep the clipping
 * v2 gave us (v2's single panel div had inline `overflow: hidden`).
 */
export const CLIP_PANEL_CONTENT = { overflow: 'hidden' } as const

// The pane widths and the row spacing are conveniences: where the browser refuses
// storage, both still hold for the visit.
function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Nothing to tell the reader: the page already shows the choice.
  }
}

/**
 * Persistence adapter for the resizable Inbox layout.
 *
 * `useDefaultLayout` reads it through `useSyncExternalStore` with the SAME
 * getter as the server snapshot, so during hydration a saved layout in
 * localStorage is rendered against server HTML that had none: React logs the
 * attribute mismatch on the sidebar Panel and keeps the server flex-grow, and
 * the saved layout never applies. The page hands this adapter over only once
 * hydrated (`useHydrated`); until then `HYDRATING_LAYOUT_STORAGE` reads
 * nothing, matching the server exactly.
 */
export const inboxLayoutStorage: LayoutStorage = {
  getItem: readStored,
  setItem: writeStored,
}

export const HYDRATING_LAYOUT_STORAGE: LayoutStorage = {
  getItem: () => null,
  setItem: () => undefined,
}

const ROW_SPACING_KEY = 'inbox-row-spacing'

export const inboxRowSpacingStorage = {
  readCompact: (): boolean => readStored(ROW_SPACING_KEY) === 'compact',
  write: (compact: boolean): void =>
    writeStored(ROW_SPACING_KEY, compact ? 'compact' : 'roomy'),
}

export const ResizeHandle = () => (
  <Separator className="w-1.5 bg-border/50 hover:bg-primary/30 active:bg-primary/50 transition-colors" />
)

/**
 * The Inbox is a full-bleed route, so `<main>` pads nothing above this: the
 * state brings the page gutter back, or it sits flush to the viewport edge.
 */
export function InboxNoOrgState() {
  return (
    <FullBleedFrame scroll>
      <PageShell>
        <PageHeader
          title="Inbox"
          description="Select an organization to view your inbox."
        />
      </PageShell>
    </FullBleedFrame>
  )
}

function EmptyDetailPlaceholder({ kind }: Readonly<{ kind: InboxKind | null }>) {
  const review = kind === 'review'
  return (
    <div className="grid h-full place-items-center px-8">
      <EmptyState
        icon={Inbox}
        title={
          review
            ? 'Choose a review'
            : kind === 'feedback'
              ? 'Choose a private message'
              : 'Choose an item'
        }
        description={
          review
            ? 'Its text, history and reply open here.'
            : 'Its text and history open here.'
        }
      />
    </div>
  )
}

type InboxDetailPaneProps = Readonly<{
  kind: InboxKind | null
  selectedItem: InboxItem | null
  detailState: InboxDetailState
  onClose: () => void
  showPropertyName: boolean
}>

/**
 * The third Panel of the DESKTOP layout, and only that.
 *
 * `InboxPageV2` returns its mobile branch before it ever reaches the `Group`
 * this lives in, so every render of this component is a render at `md` and
 * above. It used to mount an `InboxDetailSheet` beside the Panel, keyed
 * `open={isMobile && !!selectedItem}`; `isMobile` is false by construction on
 * this branch, so that sheet had been permanently closed — Radix renders no
 * portal and no children for a closed dialog, so it had never put a node in the
 * document either. Its cost was that it made "the sheet" ambiguous: an edit to
 * the mobile surface could land on the copy that is never open and appear to do
 * nothing. PR 6 deleted it; the live one is mounted by `InboxPageV2` directly.
 *
 * `isMobile` went with it rather than staying as an unread prop — the one
 * sentence that keeps this honest is that the mobile branch never gets here.
 */
export function InboxDetailPane({
  kind,
  selectedItem,
  detailState,
  onClose,
  showPropertyName,
}: InboxDetailPaneProps) {
  return (
    <Panel id={INBOX_PANEL_IDS.detail} minSize={472} style={CLIP_PANEL_CONTENT}>
      {selectedItem ? (
        <InboxDetailPanel
          selectedItem={selectedItem}
          detailState={detailState}
          onClose={onClose}
          showPropertyName={showPropertyName}
        />
      ) : (
        <EmptyDetailPlaceholder kind={kind} />
      )}
    </Panel>
  )
}
