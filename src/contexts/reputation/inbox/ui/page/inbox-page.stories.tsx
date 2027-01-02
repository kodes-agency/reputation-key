// Page-level story: composes the full InboxPageV2 three-panel layout against the
// in-memory container. The list + folder sidebar render with REAL use-case
// logic (getInboxItems + getInboxQueueCounts compute over seeded data); the
// detail-only fns are wired but only fire on item selection. Demonstrates the
// Phase-1 prop channel end-to-end: a route-shaped fn bundle, no server/RPC.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { getInboxItemsFn } from '#/contexts/reputation/server/inbox'
import { InboxPageV2 } from './inbox-page-v2'
import {
  createInboxContainer,
  makeInboxItem,
  inboxTestIds,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { InboxPageHarness, inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxCtx } from './inbox-types'
import type { InboxPageNav } from './use-inbox-page'
import type { InboxServerFns } from './types'
import { ReviewSetUnavailable, type InboxSearchParams } from './inbox-search-schema'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { propertyId, replyId, reviewId, userId } from '#/shared/domain/ids'

const container = createInboxContainer()
// 6 items across folders → sidebar counts computed by the real use-case.
container.seed([
  makeInboxItem({ id: '1', sourceType: 'review', status: 'open', rating: 5 }),
  makeInboxItem({ id: '2', sourceType: 'feedback', status: 'open', rating: 2 }),
  makeInboxItem({ id: '3', sourceType: 'review', status: 'open', rating: 1 }),
  makeInboxItem({
    id: '4',
    sourceType: 'review',
    status: 'open',
    isEscalated: true,
    rating: 1,
  }),
  makeInboxItem({
    id: '5',
    sourceType: 'feedback',
    status: 'open',
    isEscalated: true,
    rating: 2,
  }),
  makeInboxItem({ id: '6', sourceType: 'review', status: 'closed', rating: 4 }),
])

// Empty repo → getInboxItems returns [] → the list empty state.
const emptyContainer = createInboxContainer()

const orgCtx: InboxCtx = { activeOrganization: { id: String(inboxTestIds.ORG) } }

// getInboxItems never settles → the list stays in its loading (skeleton) state.
// Sidebar folder counts still resolve (real use-case over the seeded repo), so
// this mirrors a realistic partial-load: chrome rendered, list pending.
const loadingFns: InboxServerFns = {
  ...makeInboxFns(container),
  getInboxItems: (() =>
    Promise.withResolvers<never>().promise) as unknown as typeof getInboxItemsFn,
}

const meta: Meta<typeof InboxPageV2> = {
  title: 'Pages/Inbox',
  component: InboxPageV2,
  tags: ['autodocs'],
  ...inboxPageFrame(SidebarStoryProvider),
}
export default meta
type Story = StoryObj<typeof InboxPageV2>

export const Default: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={makeInboxFns(container)} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // All seeded rows share reviewerName 'Jane Doe' → multiple matches; click the first.
    // The list loads asynchronously via the real use-case → findAllByRole waits.
    const rows = await canvas.findAllByRole('button', {
      name: /Open review from Jane Doe/i,
    })
    await userEvent.click(rows[0])
    // Row click wired selectedItem into the detail pane → the empty
    // placeholder ("Choose a review") is replaced by the detail panel.
    await expect(canvas.queryByText('Choose a review')).not.toBeInTheDocument()
  },
}

const approvedProperties = [
  { id: '20000000-0000-4000-8000-000000000091', name: 'Cedar Bay Lodge' },
  {
    id: 'prop-00000000-0000-0000-0000-000000000002',
    name: 'Rila Grand Hotel',
  },
  {
    id: 'prop-00000000-0000-0000-0000-000000000003',
    name: 'Black Sea Residence',
  },
]

const APPROVED_ITEM_ID = '10000000-0000-4000-8000-000000000101'
const APPROVED_REPLY_INPUT_VERSION = '3c9e7a51-4d2b-4f86-9a0e-b7c1d2e3f4a5'
const approvedItem: InboxItem = {
  ...makeInboxItem({
    id: APPROVED_ITEM_ID,
    sourceType: 'review',
    status: 'open',
    rating: 4,
  }),
  reviewerName: 'gezgin tekniker',
  propertyId: propertyId(approvedProperties[0]!.id),
  propertyName: 'Cedar Bay Lodge',
  sourceDate: new Date('2026-08-19T07:07:00Z'),
  snippet:
    'Bulgaristanda nadir olarak gorulen Konforlu bir mekan ve konaklamada sabah kahvaltisi dahil',
  contentAvailability: 'text',
  reviewLanguageCode: 'tr-TR',
  attention: 'low',
}

const approvedContainer = createInboxContainer()
approvedContainer.seed([
  {
    ...makeInboxItem({
      id: '10000000-0000-4000-8000-000000000102',
      sourceType: 'review',
      rating: 3,
    }),
    reviewerName: 'Тодор Василев',
    propertyName: 'Rila Grand Hotel',
    propertyId: propertyId(approvedProperties[1]!.id),
    sourceDate: new Date('2026-08-22T09:35:00Z'),
    snippet: null,
    contentAvailability: 'rating_only',
    reviewLanguageCode: 'bg-BG',
  },
  {
    ...makeInboxItem({
      id: '10000000-0000-4000-8000-000000000103',
      sourceType: 'review',
      rating: 5,
    }),
    reviewerName: 'Mumko Dzhunev',
    propertyName: 'Black Sea Residence',
    propertyId: propertyId(approvedProperties[2]!.id),
    sourceDate: new Date('2026-08-21T15:10:00Z'),
    snippet: null,
    contentAvailability: 'rating_only',
    reviewLanguageCode: 'bg-BG',
  },
  {
    ...makeInboxItem({
      id: '10000000-0000-4000-8000-000000000104',
      sourceType: 'review',
      rating: 5,
    }),
    reviewerName: 'Yozen Daud',
    propertyId: propertyId(approvedProperties[0]!.id),
    propertyName: 'Cedar Bay Lodge',
    sourceDate: new Date('2026-08-20T12:20:00Z'),
    snippet: 'Прекрасен хотел и качествено обслужване.',
    contentAvailability: 'text',
    reviewLanguageCode: 'bg-BG',
  },
  approvedItem,
])

const approvedDetail: InboxItemDetailResult = {
  item: approvedItem,
  reviewText: 'A comfortable place to stay, and breakfast was included.',
  reviewTranslatedText:
    'A comfortable place to stay, rarely seen in Bulgaria, and includes breakfast.',
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  googlePropertyReviewsUrl: null,
  reviewContentStatus: 'available',
  // Plan row 7: the stars come from the detail payload, not the item row —
  // the projection NULLs a review row's own copy (`inbox-command-store.ts:936`).
  reviewRating: 4,
  feedbackComment: null,
  feedbackRatingValue: null,
  propertyDefaultReplyLanguage: 'bg-Cyrl',
  reviewReplyLanguage: 'en-Latn-US',
  reply: {
    id: replyId('10000000-0000-4000-8000-000000000201'),
    reviewId: reviewId(String(approvedItem.sourceId)),
    organizationId: inboxTestIds.ORG,
    text: 'Благодарим Ви за чудесния отзив. Радваме се, че сте останали доволни от престоя и закуската. Ще се радваме да Ви посрещнем отново.',
    replyLanguageTag: 'bg-Cyrl',
    status: 'draft',
    source: 'internal',
    createdBy: userId('10000000-0000-4000-8000-000000000301'),
    approvedBy: null,
    rejectedBy: null,
    rejectionReason: null,
    aiGenerated: true,
    stateRevision: 1,
    submittedAt: null,
    approvedAt: null,
    publishedAt: null,
    publicationState: null,
    publicationAttempts: 0,
    publicationCycle: 0,
    publicationLastErrorClass: null,
    reconcileDueAt: null,
    createdAt: new Date('2026-08-19T07:10:00Z'),
    updatedAt: new Date('2026-08-19T07:10:00Z'),
  },
  analysis: {
    status: 'ready',
    sentiment: 'positive',
    aspects: [{ aspect: 'service', polarity: 'positive', intensity: 76 }],
    primaryCategory: 'service',
    attention: 'low',
    generatedAtEpochMillis: Date.parse('2026-08-19T07:08:00Z'),
  },
  feedbackHandling: null,
  responseTarget: null,
  // Direct fixture, kept apart from the mounted container regression
  // (`inbox-page-reply-input.stories.tsx`): the current versions a detail read
  // would carry for these words, with the languages the menu check expects.
  replyInputVersion: APPROVED_REPLY_INPUT_VERSION,
  replyDraftingAvailable: true,
  replyEditor: {
    status: 'current',
    reviewId: String(approvedItem.sourceId),
    propertyId: String(approvedItem.propertyId),
    replyInputVersion: APPROVED_REPLY_INPUT_VERSION,
    expectedReply: { id: '10000000-0000-4000-8000-000000000201', stateRevision: 1 },
    observedCycle: 0,
    voiceVersion: '5a0e3c9d27b14f6e8a1c0d2b3f4e5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f',
    profileVersion: '6b1f4d0e38c25a7f9b2d1e3c4a5f6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a',
    catalogueVersion: '7c2a5e1f49d36b8a0c3e2f4d5b6a7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b',
    route: 'written',
    localReason: null,
    defaultTarget: { kind: 'property_default' },
    guestLanguage: 'en-Latn-US',
    propertyDefault: 'bg-Cyrl',
    targets: [],
    action: {
      reviewId: String(approvedItem.sourceId),
      expectedInputVersion: APPROVED_REPLY_INPUT_VERSION,
      expectedReply: { id: '10000000-0000-4000-8000-000000000201', stateRevision: 1 },
      observedCycle: 0,
      origin: 'provider',
      staleSelection: false,
      warnings: [],
      shorter: true,
      shorterTarget: 'review_language',
      decision: { kind: 'submit' },
    },
  },
}

const approvedFns: InboxServerFns = {
  ...makeInboxFns(approvedContainer),
  getInboxItemDetail: (async () =>
    approvedDetail) as unknown as InboxServerFns['getInboxItemDetail'],
  requestDraft: async ({ data }) => {
    const editor = approvedDetail.replyEditor
    if (
      !editor ||
      editor.status !== 'current' ||
      data.v !== 3 ||
      data.kind !== 'start' ||
      data.target.kind === 'explicit'
    )
      throw Error('Expected the current draft request')
    const useReviewLanguage = data.target.kind === 'review_language'
    return {
      status: 'writer_preview',
      replyInputVersion: editor.replyInputVersion,
      voiceVersion: editor.voiceVersion,
      profileVersion: editor.profileVersion,
      catalogueVersion: editor.catalogueVersion,
      target: data.target,
      languageTag: useReviewLanguage ? 'en-Latn-US' : 'bg-Cyrl',
      guestLanguage: editor.guestLanguage,
      text: useReviewLanguage
        ? 'Thank you for your kind review. We are glad you enjoyed the stay and breakfast.'
        : approvedDetail.reply!.text,
      credential: 'rv1.writer-preview-v1.story',
      expiresAt: Date.now() + 60_000,
      scenario: 'praise',
      overrides: [],
    }
  },
}

/** Approved middle + detail panel direction with multi-property, language, and AI states. */
export const ApprovedPanels: Story = {
  parameters: {
    theme: 'light',
  },
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={approvedFns}
      initialSearch={{ itemId: APPROVED_ITEM_ID }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.findAllByText('Cedar Bay Lodge')).resolves.not.toHaveLength(0)
    await expect(
      canvas.findByRole('textbox', { name: 'Public reply' }, { timeout: 10_000 }),
    ).resolves.toHaveValue(approvedDetail.reply!.text)
    // Plan v2.1 row 17: the language is a group inside `Draft with AI ▾`, not
    // a combobox. Opened, because the language moving is the thing to prove.
    const chevron = await canvas.findByRole('button', { name: /^AI tone and language/ })
    await userEvent.click(chevron)
    // findBy resolves the moment the item EXISTS, which is while the menu
    // content is still animating in from opacity 0 — assert visibility with a
    // retry rather than on whichever frame the machine happened to be on.
    const writeIn = await screen.findByRole('group', { name: 'Write in' })
    const bulgarian = within(writeIn).getByRole('menuitem', {
      name: 'Bulgarian · property default',
    })
    await expect(bulgarian).toHaveAttribute('aria-current', 'true')
    const englishItem = within(writeIn).getByRole('menuitem', {
      name: 'English · review language',
    })
    await waitFor(() => expect(englishItem).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    chevron.blur()
  },
}

const scopedFns = makeInboxFns(approvedContainer)

// Properties are the inbox's second axis: a select above the queues, listing All
// properties and each property, counted for the queue in view by the real use
// case. Choosing a property narrows the list and the queue counts; the property
// counts stay.
function PropertyScopeHarness() {
  const [search, setSearch] = useState<InboxSearchParams>({})
  const onNavigate: InboxPageNav = (o) =>
    setSearch((prev) => ({ ...prev, ...o.search(prev) }))
  const activePropertyId = search.propertyId ?? null
  return (
    <InboxPageV2
      ctx={orgCtx}
      search={search}
      onNavigate={onNavigate}
      inboxFns={scopedFns}
      scopeLabel={
        approvedProperties.find((property) => property.id === activePropertyId)?.name ??
        'All properties'
      }
      propertyScope={{
        properties: approvedProperties,
        activePropertyId,
        includeAll: true,
        // The route moves between /inbox and /properties/$id/reviews; the
        // harness keeps the same contract in search state.
        onSelect: (propertyId) =>
          setSearch(({ itemId: _item, propertyId: _scope, ...rest }) =>
            propertyId ? { ...rest, propertyId } : rest,
          ),
      }}
    />
  )
}

export const PropertyScope: Story = {
  render: () => <PropertyScopeHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    const openSelect = async (current: string) => {
      await userEvent.click(
        await canvas.findByRole('combobox', { name: `Property: ${current}` }),
      )
      return within(await page.findByRole('listbox'))
    }

    // Needs reply 4 = Black Sea 1 + Cedar Bay Lodge 2 + Rila 1.
    let list = await openSelect('All properties')
    await waitFor(() =>
      expect(list.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'All properties4',
        'Black Sea Residence1',
        'Cedar Bay Lodge2',
        'Rila Grand Hotel1',
      ]),
    )

    await userEvent.click(list.getByRole('option', { name: /cedar bay lodge/i }))
    await waitFor(() =>
      expect(canvas.getAllByRole('button', { name: /^Open review from/i })).toHaveLength(
        2,
      ),
    )

    list = await openSelect('Cedar Bay Lodge')
    await waitFor(() =>
      expect(list.getByRole('option', { name: /all properties/i })).toHaveTextContent(
        'All properties4',
      ),
    )
    expect(list.getByRole('option', { name: /cedar bay lodge/i })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('listbox')).toBeNull())
  },
}

// Open the "escalated" folder — the list refilters via the real use-case.
export const EscalatedFolder: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={makeInboxFns(container)}
      initialSearch={{ queue: 'escalated' }}
    />
  ),
}

/**
 * Filtered to Urgent, a manager sets the open item to Low (owner P-8, plan D-9
 * A): the item no longer matches, the list re-reads without it and the pane
 * closes — the way resolving an escalation inside Escalated closes it, through
 * the same `selectedItemDeparture`, with no code of its own. The other Urgent
 * item stays listed. Fresh state per mount, because the play changes it.
 */
function PriorityFilterHarness() {
  const [inboxFns] = useState(() => {
    const scoped = createInboxContainer()
    const setByColleague = {
      managerPrioritySetBy: userId('user-colleague'),
      managerPrioritySetAt: new Date('2025-01-15T10:00:00Z'),
    }
    scoped.seed([
      {
        ...makeInboxItem({ id: 'urgent-1', sourceType: 'review', rating: 1 }),
        managerPriority: 'urgent',
        ...setByColleague,
      },
      {
        ...makeInboxItem({ id: 'urgent-2', sourceType: 'feedback', rating: 2 }),
        snippet: 'The room was not cleaned during our stay.',
        managerPriority: 'urgent',
        ...setByColleague,
      },
    ])
    return makeInboxFns(scoped)
  })
  return (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={inboxFns}
      initialSearch={{ queue: 'open', attention: 'urgent', itemId: 'urgent-1' }}
    />
  )
}

export const PriorityChangeLeavesTheFilter: Story = {
  render: () => <PriorityFilterHarness />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await page.findByRole('button', { name: 'Close detail' })
    await userEvent.click(await page.findByRole('button', { name: 'Priority: Urgent' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Low/ }))

    await waitFor(() =>
      expect(page.queryByRole('button', { name: 'Close detail' })).toBeNull(),
    )
    await expect(
      page.getByText('The room was not cleaned during our stay.'),
    ).toBeVisible()
  },
}

// No active organization → the page renders its NoOrg empty state.
export const NoOrg: Story = {
  render: () => (
    <InboxPageHarness
      ctx={{ activeOrganization: null }}
      inboxFns={makeInboxFns(container)}
    />
  ),
}

// Empty list → the queue-specific empty state.
export const EmptyList: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={makeInboxFns(emptyContainer)} />,
}

// Nothing to handle yet: the queue explains where private feedback comes from
// and, for someone who may create a Portal and whose scope has none, offers to
// set one up (ADR 0057, amended 2026-10-28). The Private feedback section itself
// stays in the rail with nothing in it.
const noPortalFns: InboxServerFns = {
  ...makeInboxFns(emptyContainer),
  getPortalPresence: async () => ({ hasPortal: false }),
}

export const EmptyFeedbackQueue: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={noPortalFns}
      initialSearch={{ queue: 'feedback' }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('No feedback to handle')).toBeVisible()
    await expect(canvas.getByText(/private note from your customer page/)).toBeVisible()
    const setup = await canvas.findByRole('link', { name: 'Set up a feedback page' })
    // No Property is chosen here, so the organization's Portals page opens and
    // asks which Property the new page is for.
    await expect(setup).toHaveAttribute('href', '/portals')
    await expect(
      within(canvas.getByRole('navigation', { name: 'Queues' })).getByRole('button', {
        name: /^To handle/,
      }),
    ).toHaveAttribute('aria-current', 'page')
  },
}

const visitContainer = createInboxContainer()
visitContainer.seed([
  makeInboxItem({ id: 'visit-1', sourceType: 'review', status: 'open', rating: 5 }),
])

export const SuccessfulLoadStampsVisit: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={makeInboxFns(visitContainer)} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /Open review from Jane Doe/i })
    await waitFor(async () => {
      await expect(visitContainer.readLastInboxView()).resolves.not.toBeNull()
    })
  },
}

const failedVisitContainer = createInboxContainer()
const failedVisitFns: InboxServerFns = {
  ...makeInboxFns(failedVisitContainer),
  getInboxItems: (async () => {
    throw new Error('Inbox unavailable')
  }) as unknown as typeof getInboxItemsFn,
}

export const FailedLoadPreservesVisitWatermark: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={failedVisitFns} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('The inbox couldn’t be loaded.')
    await expect(failedVisitContainer.readLastInboxView()).resolves.toBeNull()
  },
}

// A failed request can be retried. Once the server cannot confirm the exact set,
// reopening the finding is the only way to get current figures.
export const MatchingReviewsRetryThenUnavailable: Story = {
  render: () => {
    let requests = 0
    const fns: InboxServerFns = {
      ...makeInboxFns(container),
      getMatchingReviews: async (id, { detail, range }) => {
        if (++requests === 1) throw new Error('Connection interrupted')
        throw new ReviewSetUnavailable(id, { detail, range })
      },
    }
    return (
      <InboxPageHarness
        ctx={orgCtx}
        inboxFns={fns}
        initialSearch={{
          propertyId: String(inboxTestIds.PROP),
          voice: {
            detail: 'topic:facilities_equipment',
            range: '30d',
            startLocalDate: '2026-07-22',
            endLocalDate: '2026-08-20',
            revision: 'a'.repeat(64),
          },
        }}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Try again' }))
    const link = await canvas.findByRole('link', { name: 'Reopen Customer voice' })
    const url = new URL(link.getAttribute('href') ?? '', document.baseURI)
    expect(url.pathname).toBe(`/properties/${inboxTestIds.PROP}/guests`)
    expect(url.searchParams.get('range')).toBe('30d')
    expect(url.searchParams.get('detail')).toBe('topic:facilities_equipment')
    expect(url.searchParams.has('voice')).toBe(false)
    expect(canvas.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(canvas.queryByRole('list', { name: 'Inbox items' })).toBeNull()
  },
}

const propertyVisitContainer = createInboxContainer()
propertyVisitContainer.seed([
  makeInboxItem({ id: 'property-visit-1', sourceType: 'review', status: 'open' }),
])

export const PropertyScopedLoadPreservesOrganizationWatermark: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={makeInboxFns(propertyVisitContainer)}
      initialSearch={{ propertyId: String(inboxTestIds.PROP) }}
      recordInboxVisit={false}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /Open review from Jane Doe/i })
    await expect(propertyVisitContainer.readLastInboxView()).resolves.toBeNull()
  },
}

const findingVisitContainer = createInboxContainer()
findingVisitContainer.seed([
  makeInboxItem({ id: 'finding-visit-1', sourceType: 'review', status: 'open' }),
])
const findingVisitFns = makeInboxFns(findingVisitContainer)

// The reviews behind one Customer voice finding can be months old. Reading them says
// nothing about the new items elsewhere, so those keep their "new" marks and count.
export const FindingLoadPreservesVisitWatermark: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={{
        ...findingVisitFns,
        getMatchingReviews: () =>
          findingVisitFns.getInboxItems({ data: { queue: 'reply', limit: 25 } }),
      }}
      initialSearch={{
        propertyId: String(inboxTestIds.PROP),
        voice: {
          detail: 'concern:other:health',
          range: '90d',
          startLocalDate: '2026-01-01',
          endLocalDate: '2026-03-31',
          revision: 'a'.repeat(64),
        },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /Open review from Jane Doe/i })
    await expect(findingVisitContainer.readLastInboxView()).resolves.toBeNull()
  },
}

// getInboxItems never resolves → the list stays in its loading (skeleton) state.
export const Loading: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={loadingFns} />,
}

// Mobile viewport (390×844): list + queue bar + detail sheet.
//
// This story used to install a `pinMobileBreakpoint` helper, under a comment
// saying `parameters.viewport` "only resizes the preview iframe from the
// Storybook manager" and that the runner "never sees a narrow window". That was
// the widely-copied source of the claim in this folder, and it is no longer
// true: `@storybook/addon-vitest@10.6` awaits `page.viewport(w, h)` before
// every composed story (`dist/vitest-plugin/test-utils.js:51-71, 120`).
// Measured in this runner on 2026-09-12 — `mobileStaff` is a real 390×844
// window and `matchMedia('(width < 48rem)')` matches in it; a story with no
// viewport parameter is reset to 1200×900, so widths do not leak between
// stories either. `useIsMobile` is therefore the real query answering, and the
// patch is deleted rather than left standing: a stub that always returns true
// would keep this story green even if the layout stopped consulting the hook.
// The full measurement is written up in `inbox-mobile-390.stories.tsx`.
export const MobileViewport: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={makeInboxFns(container)} />,
  parameters: {
    viewport: { defaultViewport: 'mobileStaff' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The phone's queue bar: one button naming the queue in view, with its count,
    // and a chip to the other kind's open queue (one open feedback item is seeded).
    const queueButton = await canvas.findByRole('button', { name: /^Needs reply/ })
    await expect(queueButton).toBeVisible()
    await expect(
      canvas.findByRole('button', { name: /^To handle/ }),
    ).resolves.toBeVisible()
    await expect(
      canvas.findByRole('button', { name: 'Select items' }),
    ).resolves.toBeVisible()
    // The rail's sections open in a sheet from the button, headings and all.
    await userEvent.click(queueButton)
    const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Queues',
    })
    await expect(within(sheet).getByText('Reviews')).toBeVisible()
    await expect(within(sheet).getByText('Private feedback')).toBeVisible()
    await userEvent.click(within(sheet).getByRole('button', { name: /^Replied/ }))
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: /^Replied/ })).toBeVisible(),
    )
  },
}

// Two filters and a non-default sort on a phone: the bar carries only the
// Filters trigger, so this row is where the narrowing shows. The filters leave
// rows on screen, so the metrics gate measures the chips and the list together.
export const MobileFilteredViewport: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={makeInboxFns(container)}
      initialSearch={{
        queue: 'open',
        sourceType: 'review',
        ratingMax: 3,
        sort: 'oldest',
      }}
    />
  ),
  parameters: {
    viewport: { defaultViewport: 'mobileStaff' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chips = await canvas.findByRole('group', { name: 'Active filters' })
    await expect(
      within(chips).getByRole('button', { name: 'Remove filter: Reviews' }),
    ).toBeVisible()
    await expect(
      within(chips).getByRole('button', { name: 'Remove filter: Oldest first' }),
    ).toBeVisible()
    await expect(
      within(chips).getByRole('button', { name: 'Remove filter: 3 stars and below' }),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Filters, 2 active' })).toBeVisible()
    await expect(await canvas.findAllByRole('listitem')).not.toHaveLength(0)
    // Sort lives in the filter sheet on a phone, not on the bar.
    expect(canvas.queryByRole('combobox', { name: 'Sort reviews' })).toBeNull()
    // Removing a filter chip narrows the row and the trigger's count with it.
    // The play stops with two chips left: the metrics gate measures the row
    // and the list as this story ends.
    await userEvent.click(
      within(chips).getByRole('button', { name: 'Remove filter: Reviews' }),
    )
    await expect(
      await canvas.findByRole('button', { name: 'Filters, 1 active' }),
    ).toBeVisible()
    await expect(
      within(chips).queryByRole('button', { name: 'Remove filter: Reviews' }),
    ).toBeNull()
    await expect(
      within(chips).getByRole('button', { name: 'Remove filter: 3 stars and below' }),
    ).toBeVisible()
  },
}

// Every chip removed one by one, ending with no row at all and focus on the
// trigger that can bring the filters back.
export const MobileRemovingEveryFilter: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={makeInboxFns(container)}
      initialSearch={{
        queue: 'open',
        sourceType: 'review',
        ratingMax: 3,
        sort: 'oldest',
      }}
    />
  ),
  parameters: {
    viewport: { defaultViewport: 'mobileStaff' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chips = await canvas.findByRole('group', { name: 'Active filters' })
    // The sort is not a counted filter, so its chip leaves the count alone.
    await userEvent.click(
      within(chips).getByRole('button', { name: 'Remove filter: Oldest first' }),
    )
    await waitFor(() =>
      expect(
        within(chips).queryByRole('button', { name: 'Remove filter: Oldest first' }),
      ).toBeNull(),
    )
    await expect(canvas.getByRole('button', { name: 'Filters, 2 active' })).toBeVisible()
    await userEvent.click(
      within(chips).getByRole('button', { name: 'Remove filter: Reviews' }),
    )
    await expect(
      await canvas.findByRole('button', { name: 'Filters, 1 active' }),
    ).toBeVisible()
    // The last chip takes the row with it; focus goes to the Filters trigger.
    await userEvent.click(
      within(chips).getByRole('button', { name: 'Remove filter: 3 stars and below' }),
    )
    await waitFor(() =>
      expect(canvas.queryByRole('group', { name: 'Active filters' })).toBeNull(),
    )
    await expect(canvas.getByRole('button', { name: 'Filters' })).toHaveFocus()
  },
}

// "Clear filters" is one navigation that drops every filter; the sort is not a
// filter, so its chip stays.
export const MobileClearFilters: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={makeInboxFns(container)}
      initialSearch={{
        queue: 'open',
        sourceType: 'review',
        ratingMax: 3,
        sort: 'oldest',
      }}
    />
  ),
  parameters: {
    viewport: { defaultViewport: 'mobileStaff' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chips = await canvas.findByRole('group', { name: 'Active filters' })
    await userEvent.click(within(chips).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() =>
      expect(
        within(chips).queryByRole('button', { name: 'Remove filter: Reviews' }),
      ).toBeNull(),
    )
    // The order stays, with its own chip, and focus goes to it.
    await expect(
      canvas.getByRole('button', { name: 'Remove filter: Oldest first' }),
    ).toHaveFocus()
  },
}

// A filter that matches nothing offers the way back, as the Properties and
// Portals lists do: the same Clear control, in the same words.
export const NoMatchesOfferClearFilters: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={makeInboxFns(container)}
      initialSearch={{ queue: 'open', sourceType: 'feedback', ratingMin: 5 }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('No matches')).toBeVisible()
    // The chips above the list offer the same way out; this one is the empty state's.
    const empty = canvas.getByText('No matches').closest('[data-slot="empty-state"]')
    await userEvent.click(
      within(empty as HTMLElement).getByRole('button', { name: 'Clear filters' }),
    )
    await waitFor(() => expect(canvas.queryByText('No matches')).toBeNull())
  },
}

// The desktop workspace needs 224 px queue rail + 320 px list, a 6 px separator,
// and 472 px detail beside the app sidebar (1,070 px with the rail, 1,278 px
// with it open). Until that floor, use the strip/sheet composition.
export const TabletViewport: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={makeInboxFns(container)} />,
  parameters: {
    viewport: { defaultViewport: 'tablet' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByRole('button', { name: 'Select items' }),
    ).resolves.toBeVisible()
    expect(canvasElement.querySelector('[data-inbox-queue-rail]')).toBeNull()
  },
}

// BQC-6.8 content robustness: 300-char reviewer name, emoji-dense snippet,
// and a review with neither name nor text (named 'Review') — truncation and
// line-clamping must hold with no layout break or horizontal overflow.
const longContentContainer = createInboxContainer()
longContentContainer.seed([
  {
    ...makeInboxItem({ id: 'long-1', sourceType: 'review', status: 'open', rating: 5 }),
    reviewerName:
      'Alexandria Konstantinopolous-Weathersby the Third of Upper Nether Wallop ' +
      'who wrote this review on behalf of her entire extended family reunion ' +
      'and wanted every single word of her very long name to be preserved ' +
      'for posterity in the hotel management dashboard record',
    snippet: 'Lovely stay! 🎉🏨✨ The staff were amazing 👏👏 and breakfast was 🥐☕',
  },
  {
    ...makeInboxItem({ id: 'long-2', sourceType: 'review', status: 'open', rating: 4 }),
    reviewerName: 'Emoji Guest 🧳🌍✈️',
    snippet:
      '🔥🔥🔥 HOT TAKE: great pool 🏊, terrible wifi 📵, incredible views 🌅, ' +
      'noisy corridors 🔇, would still return 💯',
  },
  {
    ...makeInboxItem({ id: 'long-3', sourceType: 'review', status: 'open', rating: 2 }),
    reviewerName: null,
    snippet: '',
  },
])

export const LongContent: Story = {
  render: () => (
    <InboxPageHarness ctx={orgCtx} inboxFns={makeInboxFns(longContentContainer)} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // All three rows render: truncated long name, emoji name, no name and no text.
    // The list loads asynchronously via the real use-case → findAllByRole waits
    // (same pattern as the Default story).
    const rows = await canvas.findAllByRole(
      'button',
      { name: /open review from/i },
      { timeout: 10_000 },
    )
    const names = rows.map((r) => r.getAttribute('aria-label') ?? '')
    expect(names.length, `row aria-labels: ${JSON.stringify(names)}`).toBe(3)
    expect(rows.some((r) => r.getAttribute('aria-label')?.includes('Emoji Guest'))).toBe(
      true,
    )
    expect(rows.some((r) => r.getAttribute('aria-label')?.includes('from Review'))).toBe(
      true,
    )
    // Visual truncation is browser-smoke-tested: the Vitest Storybook canvas
    // does not load Tailwind geometry, so scroll and computed-style values are
    // not meaningful here. The following assertion still detects a horizontal
    // overflow when the canvas exposes dimensions.
    if (canvasElement.clientWidth > 0) {
      expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
    }
  },
}
