// Mounted shared-container regression for the reply input fence: the real
// InboxPageV2 against the in-memory Inbox, whose detail function runs the real
// `getInboxItemDetail` use case. Each story seeds synthetic review sources and
// selects rows the way a manager does; nothing here hands the pane a stubbed
// detail. The direct detail fixture stays in `inbox-page.stories.tsx`.
//
// What every story checks through the normal detail function:
//   - a permitted review read is two metadata reads around one snippet read;
//   - a version is returned only with the exact words it names, and the
//     voice, profile and catalogue versions come from their own read;
//   - missing proof (unseeded, expired, foreign) returns no version and no
//     editor read, and no provider call follows;
//   - feedback keeps its ordinary read with zero source reads.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { InboxPageV2 } from './inbox-page-v2'
import {
  createInboxContainer,
  inboxTestIds,
  makeInboxItem,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import type {
  StoryReplySource,
  StoryReplySourceRead,
} from '../../../../../../.storybook/in-memory/story-only-reply-sources'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxCtx } from './inbox-types'
import type { InboxPageNav } from './use-inbox-page'
import type { InboxServerFns } from './types'
import type { InboxSearchParams } from './inbox-search-schema'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type {
  ReadReplyEditor,
  ReplyEditorRequest,
} from '#/contexts/reputation/replies/reply-editor-inputs.contracts'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import { inboxKeys } from '#/shared/queries/query-keys'
import { propertyId, reviewId } from '#/shared/domain/ids'

// Test-only versions. The editor read answers them on its own, never derived
// from the reply input version, so a mix-up between the two shows.
const VOICE_VERSION = '97204d7320076d8ad0aa76cbe983c6650e6a0f6cb255a27853e9614ed66b35aa'
const PROFILE_VERSION = '0fab7ea7bd64fa9f426b859508b679ad67f8c5091519e1cc94868307a114419e'
const CATALOGUE_VERSION =
  '00f21ee7301ef248a8be7dbb16f5d285126f065ffbaa875fa5d5458a31002628'
const PRAISE_VERSION = 'fff0ae98-fbb4-4b67-b487-1499333087e7'
const CHARGE_VERSION = '505664f4-023c-449a-8b6c-e75b4f66909b'

const CONTAINER_START = Date.parse('2025-01-15T12:00:00Z')
const DAY_MS = 86_400_000
const PROPERTY = propertyId('30000000-0000-4000-8000-000000000001')
const FOREIGN_PROPERTY = propertyId('30000000-0000-4000-8000-000000000002')

const PRAISED = '20000000-0000-4000-8000-000000000101'
const UNSEEDED = '20000000-0000-4000-8000-000000000102'
const EXPIRING = '20000000-0000-4000-8000-000000000103'
const FOREIGN = '20000000-0000-4000-8000-000000000104'
const FEEDBACK = '20000000-0000-4000-8000-000000000105'

const PRAISE_WORDS = 'Wonderful stay, spotless rooms and a lovely breakfast.'
const CHARGE_WORDS = 'I was charged twice for one night and nobody answered.'
const CANNED_WORDS = 'Test review text'
const FEEDBACK_WORDS = 'Test feedback comment'

const praise: StoryReplySource = {
  organizationId: inboxTestIds.ORG,
  propertyId: PROPERTY,
  reviewId: reviewId(PRAISED),
  original: PRAISE_WORDS,
  translation: null,
  rating: 5,
  replyInputVersion: PRAISE_VERSION,
  sourceEpoch: 1,
  sourceRevision: 3,
  sourceBinding: 'story-binding-praised',
  contentExpiresAt: new Date(CONTAINER_START + DAY_MS),
}
// Same review, same Inbox revision: new words, new stars, its own version.
const charge: StoryReplySource = {
  ...praise,
  original: CHARGE_WORDS,
  rating: 1,
  replyInputVersion: CHARGE_VERSION,
  sourceRevision: 4,
}

const row = (id: string, reviewerName: string, sourceType: InboxItem['sourceType']) => ({
  ...makeInboxItem({ id, sourceType, status: 'open', rating: 3 }),
  reviewerName,
  propertyId: PROPERTY,
})

type DetailCall = Readonly<{
  inboxItemId: string
  /** The source reads this one detail call made, in order. */
  reads: readonly StoryReplySourceRead[]
  result: InboxItemDetailResult | null
  errorCode: string | null
}>

type Scenario = Readonly<{
  container: ReturnType<typeof createInboxContainer>
  inboxFns: InboxServerFns
  calls: DetailCall[]
  editorReads: ReplyEditorRequest[]
  providerCalls: unknown[]
  revoke: () => void
  /** Run `change` once, right after the next source read of `kind`. */
  changeAfter: (kind: StoryReplySourceRead, change: () => void) => void
  /** A relevant invalidation of one item's detail, as a settings save makes. */
  refreshDetail: (id: string) => Promise<void>
  /** The mounted page hands over its query client; null once it unmounts. */
  bindQueryClient: (client: QueryClient | null) => void
}>

const errorCodeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : 'unknown'

function createScenario(sources: readonly StoryReplySource[]): Scenario {
  const editorReads: ReplyEditorRequest[] = []
  let revoked = false
  const readReplyEditor: ReadReplyEditor = async (request) => {
    editorReads.push(request)
    return {
      ...request,
      voiceVersion: VOICE_VERSION,
      profileVersion: PROFILE_VERSION,
      catalogueVersion: CATALOGUE_VERSION,
      status: 'current',
      route: 'written',
      localReason: null,
      defaultTarget: { kind: 'review_language' },
      guestLanguage: 'en-Latn-US',
      propertyDefault: null,
      targets: BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
      action: null,
    }
  }
  const container = createInboxContainer({ readReplyEditor })
  container.seed([
    row(PRAISED, 'Praise Guest', 'review'),
    row(UNSEEDED, 'Unseeded Guest', 'review'),
    row(EXPIRING, 'Expiring Guest', 'review'),
    row(FOREIGN, 'Foreign Guest', 'review'),
    row(FEEDBACK, 'Feedback Guest', 'feedback'),
  ])
  for (const source of sources) container.replySources.put(source)

  const reads: StoryReplySourceRead[] = []
  let armed: Readonly<{ kind: StoryReplySourceRead; change: () => void }> | null = null
  container.replySources.onRead((read) => {
    reads.push(read)
    if (armed?.kind !== read) return
    const { change } = armed
    armed = null
    change()
  })

  const calls: DetailCall[] = []
  const providerCalls: unknown[] = []
  const base = makeInboxFns(container)
  const readDetail = base.getInboxItemDetail as unknown as (
    input: Readonly<{ data: { inboxItemId: string } }>,
  ) => Promise<InboxItemDetailResult>
  const inboxFns: InboxServerFns = {
    ...base,
    // The normal detail function, observed: each call keeps the source reads it made.
    getInboxItemDetail: (async (input: Readonly<{ data: { inboxItemId: string } }>) => {
      const from = reads.length
      const record = (result: InboxItemDetailResult | null, errorCode: string | null) =>
        calls.push({
          inboxItemId: input.data.inboxItemId,
          reads: reads.slice(from),
          result,
          errorCode,
        })
      try {
        if (revoked)
          throw new ServerFunctionError('InboxError', 'Access changed', 'forbidden', 403)
        const result = await readDetail(input)
        record(result, null)
        return result
      } catch (error) {
        record(null, errorCodeOf(error))
        throw error
      }
    }) as unknown as InboxServerFns['getInboxItemDetail'],
    // The paid path. Nothing in these stories may reach it.
    generateReplySuggestion: (async (input: unknown) => {
      providerCalls.push(input)
      return Promise.withResolvers<never>().promise
    }) as unknown as NonNullable<InboxServerFns['generateReplySuggestion']>,
  }

  let queryClient: QueryClient | null = null
  return {
    container,
    inboxFns,
    calls,
    editorReads,
    providerCalls,
    revoke: () => {
      revoked = true
    },
    changeAfter: (kind, change) => {
      armed = { kind, change }
    },
    refreshDetail: async (id) => {
      await waitFor(() => expect(queryClient).not.toBeNull())
      await queryClient!.invalidateQueries({ queryKey: inboxKeys.detail(id) })
    },
    bindQueryClient: (client) => {
      queryClient = client
    },
  }
}

const orgCtx: InboxCtx = { activeOrganization: { id: String(inboxTestIds.ORG) } }

function ReplyInputHarness({ scenario }: { scenario: Scenario }) {
  const [search, setSearch] = useState<InboxSearchParams>({})
  const queryClient = useQueryClient()
  const { bindQueryClient } = scenario
  useEffect(() => {
    bindQueryClient(queryClient)
    return () => bindQueryClient(null)
  }, [queryClient, bindQueryClient])
  const onNavigate: InboxPageNav = (o) =>
    setSearch((prev) => ({ ...prev, ...o.search(prev) }))
  return (
    <InboxPageV2
      ctx={orgCtx}
      search={search}
      onNavigate={onNavigate}
      inboxFns={scenario.inboxFns}
      recordInboxVisit={false}
      scopeLabel="All properties"
    />
  )
}

const meta: Meta<typeof InboxPageV2> = {
  title: 'Pages/Inbox/Reply inputs',
  component: InboxPageV2,
  ...inboxPageFrame(SidebarStoryProvider),
}
export default meta
type Story = StoryObj<typeof InboxPageV2>
type Canvas = ReturnType<typeof within>

const PERMITTED_READS: readonly StoryReplySourceRead[] = ['inputs', 'snippet', 'inputs']

/** A fresh scenario per mount: revisiting a story never sees an earlier run's swaps. */
function scenarioStory(
  sources: readonly StoryReplySource[],
  play: (canvas: Canvas, scenario: Scenario) => Promise<void>,
): Story {
  let scenario: Scenario | null = null
  return {
    beforeEach: () => {
      scenario = createScenario(sources)
    },
    render: () => <ReplyInputHarness scenario={scenario!} />,
    play: async ({ canvasElement }) => {
      const current = scenario!
      await play(within(canvasElement), current)
      expectWordsPairedWithTheirVersion(current.calls)
      await expect(current.providerCalls).toHaveLength(0)
    },
  }
}

async function open(canvas: Canvas, name: string, sourceType = 'review') {
  const target = await canvas.findByRole('button', {
    name: (accessibleName: string) =>
      accessibleName.startsWith(`Open ${sourceType} from ${name}`),
  })
  await userEvent.click(target)
}

/** Waits for the next settled detail call for `id` after `after` earlier calls. */
async function nextCall(scenario: Scenario, id: string, after: number) {
  let call: DetailCall | undefined
  await waitFor(() => {
    call = scenario.calls.slice(after).find((c) => c.inboxItemId === id)
    expect(call).toBeDefined()
  })
  return call!
}

async function refresh(scenario: Scenario, id: string) {
  const after = scenario.calls.length
  await scenario.refreshDetail(id)
  return nextCall(scenario, id, after)
}

/** No call ever returns a version beside words it does not name. */
function expectWordsPairedWithTheirVersion(calls: readonly DetailCall[]) {
  for (const { result } of calls) {
    if (result?.replyInputVersion === PRAISE_VERSION) {
      expect(result).toMatchObject({ reviewText: PRAISE_WORDS, reviewRating: 5 })
    }
    if (result?.replyInputVersion === CHARGE_VERSION) {
      expect(result).toMatchObject({ reviewText: CHARGE_WORDS, reviewRating: 1 })
    }
  }
}

function expectVerified(call: DetailCall, version: string) {
  expect(call.errorCode).toBeNull()
  expect(call.reads).toEqual(PERMITTED_READS)
  expect(call.result?.replyInputVersion).toBe(version)
  expect(call.result?.replyEditor).toMatchObject({
    status: 'current',
    replyInputVersion: version,
    voiceVersion: VOICE_VERSION,
    profileVersion: PROFILE_VERSION,
    catalogueVersion: CATALOGUE_VERSION,
  })
}

function expectNoAuthority(call: DetailCall) {
  expect(call.errorCode).toBeNull()
  expect(call.reads).toEqual(PERMITTED_READS)
  expect(call.result).not.toBeNull()
  expect(Object.hasOwn(call.result!, 'replyInputVersion')).toBe(false)
  expect(call.result?.replyEditor).toEqual({ status: 'unavailable' })
}

/**
 * Two matching reads around one snippet, an unchanged version on an identical
 * refresh, and feedback untouched by the source reads.
 */
export const SharedContainerVersions: Story = scenarioStory(
  [praise],
  async (canvas, scenario) => {
    await open(canvas, 'Praise Guest')
    const first = await nextCall(scenario, PRAISED, 0)
    expectVerified(first, PRAISE_VERSION)
    await expect(first.result).toMatchObject({
      reviewText: PRAISE_WORDS,
      reviewRating: 5,
    })
    await canvas.findByText(PRAISE_WORDS)
    await expect(scenario.editorReads.at(-1)).toMatchObject({
      replyInputVersion: PRAISE_VERSION,
      expectedReply: null,
    })

    // An identical refresh that renews expiry keeps the same version.
    scenario.container.replySources.put({
      ...praise,
      contentExpiresAt: new Date(CONTAINER_START + 2 * DAY_MS),
    })
    const renewed = await refresh(scenario, PRAISED)
    expectVerified(renewed, PRAISE_VERSION)
    await expect(canvas.getByText(PRAISE_WORDS)).toBeInTheDocument()

    // Feedback: its ordinary words, no source read, no extra fields.
    const before = scenario.calls.length
    const editorReads = scenario.editorReads.length
    await userEvent.click(canvas.getByRole('button', { name: /^To handle/ }))
    await open(canvas, 'Feedback Guest', 'feedback')
    const feedback = await nextCall(scenario, FEEDBACK, before)
    await canvas.findByText(FEEDBACK_WORDS)
    await expect(feedback.reads).toEqual([])
    await expect(feedback.result?.feedbackComment).toBe(FEEDBACK_WORDS)
    await expect(Object.hasOwn(feedback.result!, 'replyInputVersion')).toBe(false)
    await expect(Object.hasOwn(feedback.result!, 'replyEditor')).toBe(false)
    await expect(scenario.editorReads).toHaveLength(editorReads)
  },
)

/**
 * The source swaps praise for a disputed charge at the same Inbox revision
 * between the reads: the mixed response is discarded, and only a fresh detail
 * shows the charge, its stars and its own version.
 */
async function raceTheReads(
  canvas: Canvas,
  scenario: Scenario,
  kind: StoryReplySourceRead,
) {
  await open(canvas, 'Praise Guest')
  expectVerified(await nextCall(scenario, PRAISED, 0), PRAISE_VERSION)
  await canvas.findByText(PRAISE_WORDS)

  scenario.changeAfter(kind, () => scenario.container.replySources.put(charge))
  const lost = await refresh(scenario, PRAISED)
  await expect(lost.errorCode).toBe('revision_conflict')
  await expect(lost.reads).toEqual(PERMITTED_READS)
  await expect(lost.result).toBeNull()

  // A fresh detail: the pane's own Try again where it offers one, else the
  // next relevant invalidation.
  const after = scenario.calls.length
  const retry = await canvas.findByRole('button', { name: 'Try again' }).catch(() => null)
  if (retry) await userEvent.click(retry)
  else await scenario.refreshDetail(PRAISED)
  const fresh = await nextCall(scenario, PRAISED, after)
  expectVerified(fresh, CHARGE_VERSION)
  await expect(fresh.result).toMatchObject({ reviewText: CHARGE_WORDS, reviewRating: 1 })
  await expect(fresh.result?.item.commandRevision).toBe(1)
  await canvas.findByText(CHARGE_WORDS)
  await expect(canvas.queryByText(PRAISE_WORDS)).toBeNull()
}

export const SharedContainerRaceAfterFirstCheck: Story = scenarioStory(
  [praise],
  (canvas, scenario) => raceTheReads(canvas, scenario, 'inputs'),
)

export const SharedContainerRaceAfterSnippet: Story = scenarioStory(
  [praise],
  (canvas, scenario) => raceTheReads(canvas, scenario, 'snippet'),
)

export const PreserveTypingAfterGuestEdit: Story = scenarioStory(
  [praise],
  async (canvas, scenario) => {
    await open(canvas, 'Praise Guest')
    const text = 'A manager’s unfinished reply'
    const reply = await canvas.findByRole('textbox', { name: 'Public reply' })
    await userEvent.type(reply, text)
    scenario.changeAfter('snippet', () => scenario.container.replySources.put(charge))
    const lost = await refresh(scenario, PRAISED)
    expect(lost.errorCode).toBe('revision_conflict')
    await canvas.findByText(/couldn’t verify the latest review/)
    expect(reply).toHaveValue(text)
    expect(reply).toBeInTheDocument()
    const recover = await canvas.findByRole('button', { name: 'Refresh review' })
    await userEvent.click(recover)
    await canvas.findByText(CHARGE_WORDS)
    expect(reply).toHaveValue(text)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'I reviewed the changes' }),
    )
    await canvas.findByText(/These words are for review only/)
    expect(reply).toHaveValue(text)
    expect(canvas.getByRole('button', { name: /Submit for approval/ })).toBeDisabled()
    scenario.revoke()
    expect((await refresh(scenario, PRAISED)).errorCode).toBe('forbidden')
    await waitFor(() => expect(reply).not.toBeInTheDocument())
    expect(canvas.queryByText(CHARGE_WORDS)).not.toBeInTheDocument()
  },
)

/**
 * Missing proof grants nothing: an unseeded review keeps the canned display,
 * an expired source its ordinary unavailable state, and a source seeded for
 * another Property is never this review's. None gets a version or an editor
 * read, and no provider call follows.
 */
export const SharedContainerMissingProof: Story = scenarioStory(
  [
    {
      ...praise,
      reviewId: reviewId(EXPIRING),
      replyInputVersion: '6d0c3f2e-1b4a-4c59-9e87-3a2b1c0d9e8f',
      sourceBinding: 'story-binding-expiring',
      contentExpiresAt: new Date(CONTAINER_START + 60_000),
    },
    {
      ...praise,
      reviewId: reviewId(FOREIGN),
      propertyId: FOREIGN_PROPERTY,
      replyInputVersion: '7e1d4a3f-2c5b-4d6a-8f98-4b3c2d1e0f9a',
      sourceBinding: 'story-binding-foreign',
    },
  ],
  async (canvas, scenario) => {
    scenario.container.advanceClock(120_000)

    await open(canvas, 'Unseeded Guest')
    const unseeded = await nextCall(scenario, UNSEEDED, 0)
    expectNoAuthority(unseeded)
    await canvas.findByText(CANNED_WORDS)

    let after = scenario.calls.length
    await open(canvas, 'Expiring Guest')
    const expired = await nextCall(scenario, EXPIRING, after)
    expectNoAuthority(expired)
    await expect(expired.result).toMatchObject({
      reviewContentStatus: 'expired',
      reviewText: null,
      reviewRating: null,
    })

    after = scenario.calls.length
    await open(canvas, 'Foreign Guest')
    const foreign = await nextCall(scenario, FOREIGN, after)
    expectNoAuthority(foreign)
    await expect(foreign.result?.reviewText).toBe(CANNED_WORDS)

    await expect(scenario.editorReads).toHaveLength(0)
  },
)
