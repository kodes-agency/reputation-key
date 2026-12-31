import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { matchQuery, useQueryClient } from '@tanstack/react-query'
import { inboxKeys } from '#/shared/queries/query-keys'
import type {
  InboxItem,
  PrivateFeedbackHandlingOutcome,
} from '#/contexts/reputation/public-api'
import type { NoteDraft } from '#/contexts/reputation/replies/ui/composer/composer-policy'
import {
  InboxAccessLost,
  keepsInboxDraft,
  onInboxScopeRetired,
} from './page/inbox-access-policy'
import { ReviewSetUnavailable } from './page/inbox-search-schema'
import { canRecoverDetail } from './page/inbox-state-helpers'
import type { InboxAssignmentOption } from '#/contexts/reputation/inbox/ui/page/inbox-owner-view'
import type { InboxDetailFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { ComposerFocusBox } from '#/contexts/reputation/replies/ui/composer/use-inbox-composer-controller'
import type { InboxCurrentUser } from './inbox-case-toolbar-props'

/**
 * What the detail pane needs from the page beyond the item's own state: the
 * detail commands, the signed-in viewer, the people an item can be assigned
 * to, and the box the page's `r` / `n` shortcuts reach the composer through.
 * The panel and the sheet both mount `InboxDetailContent`, so the page provides
 * this once instead of each surface relaying four props.
 */
export type InboxDetailPaneEnv = Readonly<{
  detailFns: InboxDetailFns
  currentUser?: InboxCurrentUser
  assignmentOptions?: ReadonlyArray<InboxAssignmentOption>
  composerFocusRef?: ComposerFocusBox
  setPendingNoteId?: (itemId: string | undefined) => void
}>

const InboxDetailPaneContext = createContext<InboxDetailPaneEnv | null>(null)

type DecisionDraft = Readonly<{
  revision: string
  commandRevision: number
  knownNotes: ReadonlySet<string>
  outcome?: PrivateFeedbackHandlingOutcome
  internalNote: string
}>
type ItemDrafts = Readonly<{
  propertyId: string
  note?: NoteDraft
  decision?: DecisionDraft
}>
type Drafts = ReadonlyMap<string, ItemDrafts>
const NoteDraftContext = createContext<ReturnType<typeof useNoteDrafts> | null>(null)

function withoutDraft(drafts: Drafts, id: string) {
  if (!drafts.has(id)) return drafts
  const next = new Map(drafts)
  next.delete(id)
  return next
}

// A draft belongs to this page and item, independently of the shorter
// lifetime of inactive query data. A newly opened pane still has to load its
// detail before rendering the form.
function useItemDraft<K extends 'note' | 'decision'>(
  { id, propertyId }: InboxItem,
  kind: K,
) {
  const state = useContext(NoteDraftContext)
  if (!state) throw new Error('Inbox notes need an InboxDetailPaneProvider')
  const [drafts, setDrafts] = state
  const stored = drafts.get(id)
  const draft = stored?.propertyId === propertyId ? stored[kind] : undefined
  const setDraft = (update: (current: ItemDrafts[K]) => ItemDrafts[K]) => {
    setDrafts((previous) => {
      const current = previous.get(id)
      if (current && current.propertyId !== propertyId) return previous
      const value = update(current?.[kind])
      // A late save cannot clear a later edit or the other form.
      if (!value && current?.[kind] !== draft) return previous
      const next = { ...current, propertyId, [kind]: value }
      if (!next.note && !next.decision) return withoutDraft(previous, id)
      return new Map(previous).set(id, next)
    })
  }
  return [draft, setDraft] as const
}

export function useInboxDecisionDraft(item: InboxItem) {
  return useItemDraft(item, 'decision')
}

export function useInboxNoteDraft(item: InboxItem) {
  const [stored, save] = useItemDraft(item, 'note')
  const draft = stored ?? { itemId: item.id, text: '' }
  const setDraft = (update: SetStateAction<NoteDraft>) => {
    save((current) => {
      const next = typeof update === 'function' ? update(current ?? draft) : update
      return next.text ? next : undefined
    })
  }
  return [draft, setDraft] as const
}

function useNoteDrafts() {
  const drafts = useState<Drafts>(() => new Map())
  const [byItem, setDrafts] = drafts
  const qc = useQueryClient()
  // The field can disappear during a failed read or after switching rows.
  // A full reload would still lose the page's unsaved notes.
  const hasDrafts = byItem.size > 0
  useEffect(() => {
    if (!hasDrafts) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasDrafts])
  useEffect(
    () =>
      onInboxScopeRetired(qc, (propertyId) => {
        setDrafts((current) => {
          if (!propertyId) return new Map()
          return new Map(
            [...current].filter(([, draft]) => draft.propertyId !== propertyId),
          )
        })
      }),
    [qc, setDrafts],
  )
  useEffect(
    () =>
      qc.getQueryCache().subscribe(({ type, query }) => {
        // Explicit retirement clears the data and reports an error before
        // removing the query. Routine cache collection has no such event.
        if (type !== 'updated' || query.state.status !== 'error') return
        const { error } = query.state
        if (keepsInboxDraft(error)) return
        if (
          !(error instanceof InboxAccessLost || error instanceof ReviewSetUnavailable) &&
          canRecoverDetail(error)
        )
          return
        const id = query.queryKey.at(-1)
        if (
          typeof id === 'string' &&
          [inboxKeys.detail(id), inboxKeys.notes(id), inboxKeys.history(id)].some(
            (queryKey) => matchQuery({ queryKey, exact: true }, query),
          )
        )
          setDrafts((current) => withoutDraft(current, id))
      }),
    [qc, setDrafts],
  )
  return drafts
}

export function InboxDetailPaneProvider({
  value,
  children,
}: Readonly<{ value: InboxDetailPaneEnv; children: ReactNode }>) {
  const drafts = useNoteDrafts()
  return (
    <InboxDetailPaneContext.Provider value={value}>
      <NoteDraftContext.Provider value={drafts}>{children}</NoteDraftContext.Provider>
    </InboxDetailPaneContext.Provider>
  )
}

export function useInboxDetailPane(): InboxDetailPaneEnv {
  const env = useContext(InboxDetailPaneContext)
  if (!env) throw new Error('useInboxDetailPane needs an InboxDetailPaneProvider')
  return env
}
