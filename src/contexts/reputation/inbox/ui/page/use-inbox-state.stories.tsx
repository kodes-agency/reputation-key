// The list and detail hooks share a QueryClient, with scripted server replies.
import { Button } from '#/components/ui/button'
import type { Meta, StoryObj } from '@storybook/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState, type ReactNode } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { InboxFilterValues } from '#/contexts/reputation/inbox/ui/page/inbox-filters'
import type { InboxItemDetailResult, InboxQueue } from '#/contexts/reputation/public-api'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  makeInboxItem,
  createInboxContainer,
  inboxTestIds,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { InboxPageHarness, inboxPageFrame } from './inbox-page.stories.decorators'
import { ReviewSetUnavailable, type InboxSearchParams } from './inbox-search-schema'
import type { InboxNavigate } from './inbox-state-helpers'
import type { InboxServerFns } from './types'
import { useInboxDetail } from '#/contexts/reputation/inbox/ui/use-inbox-detail'
import { useInboxState } from './use-inbox-state'

type DetailReply = NonNullable<InboxItemDetailResult['reply']>

const ITEM = {
  ...makeInboxItem({ id: 'item-under-review', sourceType: 'review' }),
  reviewSourceRevision: 4,
}
const OTHER_ITEM = makeInboxItem({ id: 'item-alongside', sourceType: 'review' })

const NO_FILTERS: InboxFilterValues = {
  propertyId: undefined,
  sourceType: undefined,
  ratingMin: undefined,
  ratingMax: undefined,
  attention: undefined,
  aspect: undefined,
  polarity: undefined,
  issue: undefined,
  since: undefined,
  until: undefined,
  q: undefined,
  sort: undefined,
}

type EntityReply = Exclude<DetailReply, { kind: 'google_observation' }>

function reply(overrides: Partial<EntityReply>): EntityReply {
  const at = new Date('2026-09-14T09:00:00.000Z')
  return {
    id: 'reply-under-review',
    reviewId: ITEM.sourceId,
    organizationId: ITEM.organizationId,
    text: 'Thank you for staying with us.',
    status: 'pending_approval',
    source: 'internal',
    createdBy: null,
    approvedBy: null,
    rejectedBy: null,
    rejectionReason: null,
    aiGenerated: false,
    stateRevision: 1,
    submittedAt: at,
    approvedAt: null,
    publishedAt: null,
    publicationState: null,
    publicationAttempts: 0,
    publicationCycle: 0,
    publicationLastErrorClass: null,
    reconcileDueAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  } as EntityReply
}

/** What the scripted server answers next, and how often it was asked. */
type Script = {
  listHasItem: boolean
  detailReply: DetailReply | null
  detailRefused: boolean
  listReads: number
  detailReads: number
  countReads: number
}

let script: Script = makeScript(null)

function makeScript(detailReply: DetailReply | null): Script {
  return {
    listHasItem: true,
    detailReply,
    detailRefused: false,
    listReads: 0,
    detailReads: 0,
    countReads: 0,
  }
}

const unused = (async () => {
  throw new Error('not part of this harness')
}) as never

const fns = {
  getInboxItems: (async () => {
    script.listReads += 1
    const items = script.listHasItem ? [ITEM, OTHER_ITEM] : [OTHER_ITEM]
    return {
      items,
      nextCursor: null,
      totalCount: items.length,
      responseCutoff: new Date('2026-09-14T10:00:00.000Z'),
      viewedUpTo: null,
    }
  }) as unknown as InboxServerFns['getInboxItems'],
  getInboxItemDetail: (async () => {
    script.detailReads += 1
    if (script.detailRefused) {
      throw new ServerFunctionError(
        'InboxError',
        'No access to this inbox source',
        'forbidden',
        403,
      )
    }
    return {
      item: ITEM,
      reviewContentStatus: 'available',
      reply: script.detailReply,
      analysis: null,
      feedbackHandling: null,
      responseTarget: null,
    }
  }) as unknown as InboxServerFns['getInboxItemDetail'],
  getInboxNotes: (async () => []) as unknown as InboxServerFns['getInboxNotes'],
  getInboxItemHistory: (async () => ({
    inboxItemId: ITEM.id,
    entries: [],
    truncated: false,
  })) as unknown as InboxServerFns['getInboxItemHistory'],
  updateInboxStatus: unused,
  escalateInboxItem: unused,
  resolveEscalation: unused,
  assignInboxItem: unused,
  setInboxItemPriority: unused,
  markFeedbackHandled: unused,
  correctFeedbackHandlingOutcome: unused,
}

function PresenceHarness({
  queue,
  commandResult,
}: Readonly<{ queue: InboxQueue; commandResult: DetailReply }>): ReactNode {
  const qc = useQueryClient()
  const [itemId, setItemId] = useState<string | undefined>(ITEM.id)
  const onNavigate = useCallback<InboxNavigate>(
    (options) =>
      setItemId(
        (current) => options.search({ itemId: current } as InboxSearchParams).itemId,
      ),
    [],
  )
  const list = useInboxState(
    'org',
    queue,
    'viewer',
    NO_FILTERS,
    itemId,
    onNavigate,
    fns.getInboxItems,
  )
  const detail = useInboxDetail(null, true, fns, { selectedItemId: itemId })
  // An active counts observer, so a counts invalidation is a real re-read.
  useQuery({
    queryKey: inboxKeys.countsFor(),
    queryFn: async () => {
      script.countReads += 1
      return {}
    },
  })

  return (
    <main>
      <p>Open item: {itemId ?? 'none'}</p>
      <p>Loaded rows: {list.items.length}</p>
      <p>Detail reply: {detail.detail?.reply?.status ?? 'none'}</p>
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          detail.onReplyMutated({
            kind: 'state_changed',
            reply: commandResult,
            reviewId: ITEM.sourceId,
          })
        }
      >
        Apply the command result
      </Button>
      <Button type="button" variant="outline" onClick={() => detail.refetch()}>
        Poll the detail
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => void qc.invalidateQueries({ queryKey: inboxKeys.lists() })}
      >
        Refresh the list
      </Button>
    </main>
  )
}

const meta: Meta<typeof PresenceHarness> = {
  title: 'Inbox/Hooks/Open item across queue moves',
  component: PresenceHarness,
}
export default meta
type Story = StoryObj<typeof PresenceHarness>

function failedPageScenario(): InboxServerFns {
  const first = { ...ITEM, reviewerName: 'First Guest' }
  const second = { ...OTHER_ITEM, reviewerName: 'Second Guest' }
  const third = { ...ITEM, id: 'third-review', reviewerName: 'Third Guest' }
  let phase: 'initial' | 'failed' | 'recovered' = 'initial'
  return {
    ...makeInboxFns(createInboxContainer()),
    getInboxItems: (async ({ data }: { data: { cursor?: string } }) => {
      if (data.cursor && phase !== 'recovered') {
        phase = 'failed'
        throw new ServerFunctionError('InboxError', 'Unavailable', 'offline', 503)
      }
      // The first review closed while the second page was unavailable.
      if (phase === 'failed') phase = 'recovered'
      const firstPage = phase === 'initial' ? [first, second] : [second]
      return {
        items: data.cursor ? [third] : firstPage,
        nextCursor: data.cursor ? null : { id: second.id, sourceDate: second.sourceDate },
        totalCount: firstPage.length + 1,
        responseCutoff: new Date(),
        viewedUpTo: null,
      }
    }) as unknown as InboxServerFns['getInboxItems'],
  }
}

let failedPage: InboxServerFns
export const FailedPageRequiresRefreshBeforeLoadingMore: Story = {
  ...inboxPageFrame(SidebarStoryProvider),
  beforeEach: () => {
    failedPage = failedPageScenario()
  },
  render: () => (
    <InboxPageHarness
      ctx={{ activeOrganization: { id: String(inboxTestIds.ORG) } }}
      inboxFns={failedPage}
      initialSearch={{ queue: 'open' }}
    />
  ),
  play: async ({ canvas }) => {
    const first = /Open review from First Guest/
    await canvas.findByRole('button', { name: first })
    const more = { name: 'Load more' }
    await userEvent.click(canvas.getByRole('button', more))
    const retry = await canvas.findByRole('button', { name: 'Try again' })
    expect(canvas.queryByRole('button', more)).toBeNull()
    await userEvent.click(retry)
    await canvas.findByRole('button', { name: /Open review from Second Guest/ })
    expect(canvas.queryByRole('button', { name: first })).toBeNull()
    await userEvent.click(canvas.getByRole('button', more))
    await canvas.findByRole('button', { name: /Open review from Third Guest/ })
    expect(canvas.queryByRole('button', { name: first })).toBeNull()
  },
}

const directFilters = { ...NO_FILTERS, propertyId: ITEM.propertyId }

function useLink(initial: InboxSearchParams) {
  const [search, setSearch] = useState(initial)
  const [replaced, setReplaced] = useState(false)
  const navigate = useCallback<InboxNavigate>((options) => {
    setReplaced(options.replace === true)
    setSearch(options.search)
  }, [])
  return { search, navigate, replaced }
}

function DirectExample({ notification = false }: { notification?: boolean }) {
  const qc = useQueryClient()
  const { search, navigate, replaced } = useLink({
    propertyId: notification ? undefined : ITEM.propertyId,
    itemId: ITEM.id,
  })
  const [late] = useState(() => Promise.withResolvers<void>())
  const [reading, setReading] = useState(false)
  const list = useInboxState(
    'org',
    'open',
    'viewer',
    notification ? NO_FILTERS : directFilters,
    search.itemId,
    navigate,
    fns.getInboxItems,
  )
  const detail = useInboxDetail(
    list.selectedItem,
    !!list.selectedItemId,
    {
      ...fns,
      getInboxItemDetail: (async () => {
        setReading(true)
        await late.promise
        return { item: ITEM, reply: null }
      }) as unknown as InboxServerFns['getInboxItemDetail'],
    },
    { selectedItemId: list.selectedItemId },
  )
  return (
    <main>
      <p>
        {reading ? 'Reading' : 'Waiting'} {list.items.length} rows, open{' '}
        {list.selectedItemId ?? 'none'}
      </p>
      <p>
        {replaced ? 'Replaced' : 'Original'} link: {search.itemId ?? 'none'}
      </p>
      <p>Pane: {detail.currentItem?.id ?? 'none'}</p>
      <Button
        onClick={() =>
          void qc.prefetchQuery({
            staleTime: 0,
            queryKey: notification
              ? inboxKeys.notes(ITEM.id)
              : inboxKeys.countsFor(ITEM.propertyId),
            queryFn: () =>
              Promise.reject(
                new ServerFunctionError('InboxError', 'No access', 'forbidden', 403),
              ),
            retry: false,
          })
        }
      >
        Deny access
      </Button>
      <Button onClick={() => late.resolve()}>Finish detail</Button>
    </main>
  )
}

async function denyPendingExample(canvas: ReturnType<typeof within>) {
  await canvas.findByText(`Reading 1 rows, open ${ITEM.id}`)
  await userEvent.click(canvas.getByRole('button', { name: 'Deny access' }))
  await canvas.findByText('Replaced link: none')
}

export const DeniedWhileOpeningHandledExample: Story = {
  beforeEach: () => {
    script = { ...makeScript(null), listHasItem: false }
  },
  render: () => <DirectExample />,
  play: async ({ canvas }) => {
    await denyPendingExample(canvas)
    await userEvent.click(canvas.getByRole('button', { name: 'Finish detail' }))
    await nextFrame()
    expect(canvas.getByText('Reading 0 rows, open none')).toBeVisible()
    expect(canvas.getByText('Pane: none')).toBeVisible()
  },
}

function ReopenedExample() {
  const [visit, setVisit] = useState(0)
  return (
    <>
      <Button onClick={() => setVisit(visit + 1)}>Reopen link</Button>
      <DirectExample key={visit} />
    </>
  )
}

export const ReopenedDeniedLink: Story = {
  beforeEach: () => {
    script = { ...makeScript(null), listHasItem: false }
  },
  render: () => <ReopenedExample />,
  play: async ({ canvas }) => {
    await denyPendingExample(canvas)
    await userEvent.click(canvas.getByRole('button', { name: 'Reopen link' }))
    await canvas.findByText('Waiting 0 rows, open none')
    await canvas.findByText('Replaced link: none')
  },
}

export const NotesDeniedOnNotification: Story = {
  beforeEach: () => {
    script = { ...makeScript(null), listHasItem: false }
  },
  render: () => <DirectExample notification />,
  play: async ({ canvas }) => {
    await canvas.findByText(`Reading 1 rows, open ${ITEM.id}`)
    await userEvent.click(canvas.getByRole('button', { name: 'Finish detail' }))
    await canvas.findByText(`Pane: ${ITEM.id}`)
    await userEvent.click(canvas.getByRole('button', { name: 'Deny access' }))
    await canvas.findByText('Replaced link: none')
    expect(canvas.getByText('Pane: none')).toBeVisible()
    await canvas.findByText('Reading 1 rows, open none')
    expect(script.listReads).toBe(2)
  },
}

const findingFilters = {
  ...NO_FILTERS,
  propertyId: ITEM.propertyId,
  voice: {
    range: '30d',
    detail: 'topic:facilities_equipment',
    startLocalDate: '2026-07-22',
    endLocalDate: '2026-08-20',
    revision: 'a'.repeat(64),
  },
} satisfies InboxFilterValues

const openReports = {
  ...findingFilters,
  voice: { ...findingFilters.voice, detail: 'open:other:health' },
}

type FindingOutcome =
  | 'present'
  | 'denied'
  | 'refused'
  | 'missing'
  | 'offline'
  | 'revoked'
  | 'counts'
  | 'closed'
  | 'interrupted'
  | 'notes'
  | 'history'
  | 'no_active_org'
  | 'organization_membership_conflict'

function findingReaders(outcome: FindingOutcome, deny: Promise<void>) {
  const refuseAfterDetail = async (): Promise<never> => {
    await deny
    throw new ServerFunctionError('InboxError', 'No access', 'forbidden', 403)
  }
  return {
    ...fns,
    getInboxNotes:
      outcome === 'notes'
        ? (refuseAfterDetail as unknown as InboxServerFns['getInboxNotes'])
        : fns.getInboxNotes,
    getInboxItemHistory:
      outcome === 'history'
        ? (refuseAfterDetail as unknown as InboxServerFns['getInboxItemHistory'])
        : fns.getInboxItemHistory,
    getInboxItemDetail:
      outcome === 'notes' || outcome === 'history'
        ? fns.getInboxItemDetail
        : ((async () => {
            if (outcome === 'closed')
              return {
                item: { ...ITEM, status: 'closed', commandRevision: 2 },
                reviewContentStatus: 'available',
              }
            if (
              outcome === 'no_active_org' ||
              outcome === 'organization_membership_conflict'
            )
              throw new ServerFunctionError(
                'AuthError',
                'Organization changed',
                outcome,
                outcome === 'no_active_org' ? 400 : 409,
              )
            if (outcome === 'revoked')
              throw new ServerFunctionError('InboxError', 'No access', 'forbidden', 403)
            throw new Error('Offline')
          }) as unknown as InboxServerFns['getInboxItemDetail']),
  }
}

function FindingLink({ outcome }: { outcome: FindingOutcome }) {
  const qc = useQueryClient()
  const filters = outcome === 'closed' ? openReports : findingFilters
  const sibling = outcome === 'notes' || outcome === 'history'
  const selectRow = !['present', 'missing', 'refused', 'denied', 'offline'].includes(
    outcome,
  )
  const [deny] = useState(() => Promise.withResolvers<void>())
  const [refresh] = useState(() => Promise.withResolvers<void>())
  const { search, navigate, replaced } = useLink({
    itemId: selectRow ? undefined : ITEM.id,
    propertyId: filters.propertyId,
    voice: filters.voice,
  })
  const list = useInboxState(
    'org',
    'open',
    'viewer',
    filters,
    search.itemId,
    navigate,
    unused,
    true,
    async (propertyId, { range, detail }, cursor) => {
      if (selectRow) {
        if (qc.getQueryData(inboxKeys.list({ queue: 'open', ...filters })))
          await refresh.promise
        return {
          items: [ITEM, OTHER_ITEM],
          nextCursor: null,
          totalCount: 2,
          responseCutoff: new Date(),
          viewedUpTo: null,
        }
      }
      if (outcome === 'refused' && cursor)
        throw new ReviewSetUnavailable(propertyId, { range, detail })
      if (outcome === 'denied' && cursor)
        throw new ServerFunctionError('AiError', 'Denied', 'forbidden', 403)
      if (outcome === 'offline' && cursor) throw new Error('Offline')
      const offset = cursor ? Number(cursor.id) : 0
      const items =
        offset === 100
          ? [outcome === 'missing' ? OTHER_ITEM : ITEM]
          : Array.from({ length: 50 }, (_, i) =>
              makeInboxItem({ id: String(offset + i + 1), sourceType: 'review' }),
            )
      const last = items.at(-1)
      return {
        items,
        totalCount: cursor ? null : 101,
        nextCursor:
          offset < 100 && last ? { id: last.id, sourceDate: last.sourceDate } : null,
        responseCutoff: new Date(),
        viewedUpTo: null,
      }
    },
  )
  const detail = useInboxDetail(
    list.selectedItem,
    selectRow && !!list.selectedItemId,
    findingReaders(outcome, deny.promise),
  )
  return (
    <main>
      <p>
        {list.error ? 'Refused' : 'Loaded'} {list.items.length} rows, open{' '}
        {list.selectedItemId ?? 'none'}
      </p>
      <p>
        {replaced ? 'Replaced' : 'Original'} link: {search.voice?.range}, item{' '}
        {search.itemId ?? 'none'}
      </p>
      {selectRow ? (
        <>
          {outcome === 'counts' && (
            <Button
              onClick={() =>
                void qc.prefetchQuery({
                  queryKey: inboxKeys.countsFor(filters.propertyId),
                  queryFn: () =>
                    Promise.reject(
                      new ServerFunctionError(
                        'InboxError',
                        'No access',
                        'forbidden',
                        403,
                      ),
                    ),
                  retry: false,
                })
              }
            >
              Recheck property counts
            </Button>
          )}
          <Button
            onClick={() => {
              if (outcome === 'revoked') list.refetch()
              list.handleRowClick(ITEM)
            }}
          >
            Open review
          </Button>
          <p>Pane: {detail.currentItem?.id ?? 'none'}</p>
          {sibling && detail.detail && (
            <Button onClick={() => deny.resolve()}>Refuse after detail</Button>
          )}
          <p>{detail.error}</p>
        </>
      ) : null}
      <Button
        onClick={() => {
          list.patchItem(
            makeInboxItem({ id: '1', status: 'closed', sourceType: 'review' }),
          )
          if (selectRow) {
            refresh.resolve()
            void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
          }
        }}
      >
        Finish pending status change
      </Button>
    </main>
  )
}

export const ReloadReview101: Story = {
  render: () => <FindingLink outcome="present" />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(`Loaded 101 rows, open ${ITEM.id}`)
    expect(
      within(canvasElement).getByText(`Original link: 30d, item ${ITEM.id}`),
    ).toBeVisible()
  },
}

async function expectFindingWithdrawn(canvas: ReturnType<typeof within>) {
  await canvas.findByText('Replaced link: 30d, item none')
  await userEvent.click(
    canvas.getByRole('button', { name: 'Finish pending status change' }),
  )
  await nextFrame()
  expect(canvas.getByText('Refused 0 rows, open none')).toBeVisible()
  expect(canvas.getByText('Replaced link: 30d, item none')).toBeVisible()
}

export const RefusedWhileRestoringReview: Story = {
  render: () => <FindingLink outcome="refused" />,
  play: async ({ canvas }) => expectFindingWithdrawn(canvas),
}

export const PermissionLostOnSecondPage: Story = {
  render: () => <FindingLink outcome="denied" />,
  play: async ({ canvas }) => expectFindingWithdrawn(canvas),
}

export const AbsentFromAllVerifiedPages: Story = {
  render: () => <FindingLink outcome="missing" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Loaded 101 rows, open none')
    await canvas.findByText('Replaced link: 30d, item none')
  },
}

export const AccessLostAfterFindingLoaded: Story = {
  render: () => <FindingLink outcome="revoked" />,
  play: async ({ canvas }) => loseAccessOnOpen(canvas),
}

async function loseAccessOnOpen(canvas: ReturnType<typeof within>, sibling = false) {
  await canvas.findByText('Loaded 2 rows, open none')
  await userEvent.click(canvas.getByRole('button', { name: 'Open review' }))
  if (sibling)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Refuse after detail' }),
    )
  await expectFindingWithdrawn(canvas)
  expect(canvas.getByText('Pane: none')).toBeVisible()
}

export const NotesDeniedAfterDetail: Story = {
  render: () => <FindingLink outcome="notes" />,
  play: async ({ canvas }) => loseAccessOnOpen(canvas, true),
}

export const FirstReadAlreadyHandled: Story = {
  render: () => <FindingLink outcome="closed" />,
  play: async ({ canvas }) => {
    await canvas.findByText('Loaded 2 rows, open none')
    await userEvent.click(canvas.getByRole('button', { name: 'Open review' }))
    await canvas.findByText(`Pane: ${ITEM.id}`)
    expect(canvas.getByText(`Loaded 2 rows, open ${ITEM.id}`)).toBeVisible()
  },
}

export const CountsDeniedWithFreshRows: Story = {
  render: () => <FindingLink outcome="counts" />,
  play: async ({ canvas }) => {
    await canvas.findByText('Loaded 2 rows, open none')
    await userEvent.click(canvas.getByRole('button', { name: 'Recheck property counts' }))
    await canvas.findByText('Refused 0 rows, open none')
    expect(canvas.getByText('Pane: none')).toBeVisible()
  },
}

export const HistoryDeniedAfterDetail: Story = {
  render: () => <FindingLink outcome="history" />,
  play: async ({ canvas }) => loseAccessOnOpen(canvas, true),
}

export const OrganizationLostOnDetail: Story = {
  render: () => <FindingLink outcome="no_active_org" />,
  play: async ({ canvas }) => loseAccessOnOpen(canvas),
}

export const MembershipConflictOnDetail: Story = {
  render: () => <FindingLink outcome="organization_membership_conflict" />,
  play: async ({ canvas }) => loseAccessOnOpen(canvas),
}

export const InterruptedDetailKeepsFinding: Story = {
  render: () => <FindingLink outcome="interrupted" />,
  play: async ({ canvas }) => {
    await canvas.findByText('Loaded 2 rows, open none')
    await userEvent.click(canvas.getByRole('button', { name: 'Open review' }))
    await canvas.findByText('This item couldn’t be loaded.')
    expect(canvas.getByText(`Original link: 30d, item ${ITEM.id}`)).toBeVisible()
    expect(canvas.getByText(`Loaded 2 rows, open ${ITEM.id}`)).toBeVisible()
  },
}

export const RetryableFailuresKeepTheLink: Story = {
  render: () => <FindingLink outcome="offline" />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Refused 0 rows, open none')
    expect(
      within(canvasElement).getByText(`Original link: 30d, item ${ITEM.id}`),
    ).toBeVisible()
  },
}

async function ready(canvasElement: HTMLElement, replyStatus: string) {
  const canvas = within(canvasElement)
  await canvas.findByText('Loaded rows: 2')
  await canvas.findByText(`Detail reply: ${replyStatus}`)
  return canvas
}

/** Settles React effects queued by the last commit before asserting a non-event. */
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * Approving from the open pane in Awaiting approval: the command result moves
 * the reply to Waiting for Google, the list re-read drops the item, and the
 * pane stays on it (D8) — because the detail's own reply explains the move.
 */
export const ApprovingKeepsThePaneOpen: Story = {
  args: {
    queue: 'approval',
    commandResult: reply({ status: 'approved', publicationState: 'requested' }),
  },
  beforeEach: () => {
    script = makeScript(reply({ status: 'pending_approval' }))
  },
  play: async ({ canvasElement }) => {
    const canvas = await ready(canvasElement, 'pending_approval')

    script.listHasItem = false
    await userEvent.click(
      canvas.getByRole('button', { name: 'Apply the command result' }),
    )

    await canvas.findByText('Loaded rows: 1')
    await nextFrame()
    expect(canvas.getByText(`Open item: ${ITEM.id}`)).toBeVisible()
    expect(canvas.getByText('Detail reply: approved')).toBeVisible()
  },
}

/**
 * The item left Waiting for Google because the viewer lost access, not because
 * of its reply. The detail read that would explain a move is re-read, it is
 * refused, and the pane closes rather than sit on a header over an error.
 */
export const LosingAccessClosesThePane: Story = {
  args: {
    queue: 'waiting',
    commandResult: reply({ status: 'published', publicationState: 'published' }),
  },
  beforeEach: () => {
    script = makeScript(reply({ status: 'published', publicationState: 'published' }))
  },
  play: async ({ canvasElement }) => {
    const canvas = await ready(canvasElement, 'published')

    script.listHasItem = false
    script.detailRefused = true
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh the list' }))

    expect(await canvas.findByText('Open item: none')).toBeVisible()
  },
}

const STILL_CHECKED = reply({
  status: 'publish_failed',
  approvedAt: new Date('2026-09-14T09:05:00.000Z'),
  publicationState: 'ambiguous',
  publicationLastErrorClass: 'ambiguous',
  publicationAttempts: 1,
  reconcileDueAt: new Date('2099-01-01T00:00:00.000Z'),
})
const CHECKS_ENDED = reply({
  ...STILL_CHECKED,
  publicationState: 'terminal',
  reconcileDueAt: null,
  stateRevision: 2,
})

/** A still-checked reply open in the Waiting queue, whose checks are about to end. */
const checksEndingStory = {
  args: { queue: 'waiting', commandResult: CHECKS_ENDED },
  beforeEach: () => {
    script = makeScript(STILL_CHECKED)
  },
} satisfies Partial<Story>

/** Loads the reply, lets the first count read land, then ends its checks on the server. */
async function endChecksAfterTheFirstCount(canvasElement: HTMLElement) {
  const canvas = await ready(canvasElement, 'publish_failed')
  await waitFor(() => expect(script.countReads).toBe(1))
  script.detailReply = CHECKS_ENDED
  return canvas
}

/**
 * A detail poll sees the automatic checks end: Waiting for Google → Needs
 * reply. Nothing else refreshes the queue counts (a still-checked row does not
 * make the list poll now), so the change detection must.
 */
export const APolledReplyMoveRefreshesTheCounts: Story = {
  ...checksEndingStory,
  play: async ({ canvasElement }) => {
    const canvas = await endChecksAfterTheFirstCount(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Poll the detail' }))

    await waitFor(() => expect(script.countReads).toBe(2))
  },
}

/**
 * The same move arriving as a command result is refreshed by the command
 * (`onReplyChanged`), and recorded as the detail's baseline, so the poll that
 * then reads the same reply is not taken for a second transition.
 */
export const ACommandResultIsNotCountedTwice: Story = {
  ...checksEndingStory,
  play: async ({ canvasElement }) => {
    const canvas = await endChecksAfterTheFirstCount(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Apply the command result' }),
    )
    await waitFor(() => expect(script.countReads).toBe(2))

    const detailReadsBefore = script.detailReads
    await userEvent.click(canvas.getByRole('button', { name: 'Poll the detail' }))
    await waitFor(() => expect(script.detailReads).toBe(detailReadsBefore + 1))
    await nextFrame()
    await nextFrame()
    expect(script.countReads).toBe(2)
  },
}
