// The v3 Inbox detail stories: the scripted live draft owner, the checks they
// share and the story bodies. The owner is a scripted endpoint, not a copy of
// the session: it records each strict command the real browser channel sends,
// writes the `{v:3,sequence,event}` frames the endpoint writes, and answers the
// draft save with the shape the server acknowledges
// (`draft-delivery-store.server.ts` `savedAck`). Nothing here signs: the
// credential is an opaque string.
//
// A play module may not import `.storybook`, so the stories file hands in the
// stubs, its decorators, its args and its multi-read pane as a `StoryKit`.
import type { ReactElement } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { inboxItemId, organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import {
  draftTerminalSchema,
  type DraftCommand,
  type DraftControl,
  type DraftEvent,
  type DraftPreview,
  type DraftStart,
  type DraftStreamFrame,
  type DraftVersions,
} from '#/shared/reply/draft-session'
import { REPLY_DRAFTING_V2_VERSIONS } from '#/shared/reply/schema'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import {
  DraftChannelError,
  openDraftPreviewChannel,
  type DraftPreviewTransport,
} from '#/contexts/reputation/replies/ui/composer/draft-preview-channel'
import {
  readDraftStream,
  type ReplyDraftingStreamEvent,
} from '#/components/inbox/reply-draft-stream'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'

type DraftChannelInput = Readonly<{ data: DraftCommand; signal?: AbortSignal }>
type ChannelAnswer = (input: DraftChannelInput) => Response | Promise<Response>

/** The `.storybook/stubs/ai-reply-suggestion-stream.ts` exports these stories use. */
export interface StreamStub {
  scriptDraftChannel(answer: ChannelAnswer): () => void
  scriptReplySuggestionStreamV2(answer: () => Response): () => void
  draftStreamResponseV2(events: ReadonlyArray<ReplyDraftingStreamEvent>): Response
  draftChannelFrames(
    events: ReadonlyArray<DraftEvent>,
    first?: number,
  ): DraftStreamFrame[]
  draftChannelResponse(lines: ReadonlyArray<DraftStreamFrame | string>): Response
  draftChannelUnavailable(command: DraftCommand): Response
  generateReplySuggestionStreamFn(
    input: Readonly<{ data: unknown; signal?: AbortSignal }>,
  ): Promise<Response>
}

/** One read of the multi-read pane: the open item and its detail. */
export type PaneReadShape = Readonly<{
  label: string
  item: InboxItem
  detail: InboxItemDetailResult
}>

export type StoryKit<Args, Decorators> = Readonly<{
  stream: StreamStub
  scriptReplyCommand(
    name:
      | 'draftReplyFn'
      | 'submitReplyFn'
      | 'approveReplyFn'
      | 'retryPublishFn'
      | 'editPublishedReplyFn',
    answer: (input: unknown) => Promise<unknown>,
  ): () => void
  decorators: Decorators
  /** The v2 review item and its detail, without a reply input fence. */
  base: Readonly<{ item: InboxItem; detail: InboxItemDetailResult }>
  /** Pane args for this item and detail; `read` answers a fresh detail read. */
  args(
    item: InboxItem,
    detail: InboxItemDetailResult | null,
    read?: () => InboxItemDetailResult,
  ): Args
  acrossReads(
    reads: readonly [PaneReadShape, ...PaneReadShape[]],
  ): (args: Args) => ReactElement
  /** Gives the multi-read pane its next read. */
  nextRead(): void
}>

type Play = (context: Readonly<{ canvasElement: HTMLElement }>) => Promise<void>
export type KitStory<Args, Decorators> = Readonly<{
  tags?: string[]
  decorators: Decorators
  parameters?: Readonly<Record<string, unknown>>
  args: Args
  render?: (args: Args) => ReactElement
  beforeEach?: () => () => void
  play: Play
}>

// ── Fixtures: UUID scopes and current versions ──────────────────────

const V3_ORGANIZATION = '0c6f2a8e-3b1d-4e5f-9a7c-1d2e3f4a5b6c'
const V3_PROPERTY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const V3_REVIEW = 'b4d6e8f0-1a2b-4c3d-9e4f-5a6b7c8d9e0f'
const SAVED_REPLY = 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b'

const V3_INPUT_VERSION = '3c9e1f7a-2b4d-4f6e-8a1c-5d7e9f0b2c4a'
/** The same review, read again after its words changed: a new version. */
const V3_CHANGED_INPUT_VERSION = '9f8e7d6c-5b4a-4c3d-a2b1-0f9e8d7c6b5a'
const V3_VERSIONS: DraftVersions = {
  voiceVersion: 'a1'.repeat(32),
  profileVersion: 'b2'.repeat(32),
  catalogueVersion: 'c3'.repeat(32),
}

const BG_V3_REVIEW_TEXT =
  'Много уютно място, а закуската по време на престоя беше чудесна.'
const BG_V3_DRAFT = 'Благодарим Ви за отзива. Радваме се, че престоят Ви е бил приятен.'
const WRITER_CREDENTIAL = 'rv1.writer-preview-v1.storybook-opaque-not-a-signature'
const PREVIEW_LIFETIME_MS = 10 * 60_000

/** The base review item, moved to UUID scopes. */
const v3Item = (base: InboxItem): InboxItem => ({
  ...base,
  id: inboxItemId(V3_REVIEW),
  sourceId: reviewId(V3_REVIEW),
  organizationId: organizationId(V3_ORGANIZATION),
  propertyId: propertyId(V3_PROPERTY),
})

type LanguageFacts = Readonly<{
  guestLanguage: string | null
  propertyDefault: string | null
}>
const NO_KNOWN_LANGUAGE: LanguageFacts = { guestLanguage: null, propertyDefault: null }

/**
 * A manager's detail read with the reply input fence and the current editor
 * versions, as `get-inbox-item-detail.server.ts` returns it. The no-reply
 * base: nothing saved, no publication cycle observed.
 */
function withCurrentReplyInputs(
  base: InboxItemDetailResult,
  replyInputVersion: string,
  language: LanguageFacts = NO_KNOWN_LANGUAGE,
): InboxItemDetailResult {
  return {
    ...base,
    item: v3Item(base.item),
    reply: null,
    reviewReplyLanguage: language.guestLanguage,
    propertyDefaultReplyLanguage: language.propertyDefault,
    replyInputVersion,
    replyDraftingAvailable: true,
    replyEditor: {
      status: 'current',
      reviewId: V3_REVIEW,
      propertyId: V3_PROPERTY,
      replyInputVersion,
      expectedReply: null,
      observedCycle: null,
      ...V3_VERSIONS,
      route: 'written',
      localReason: null,
      defaultTarget:
        language.propertyDefault === null
          ? { kind: 'review_language' }
          : { kind: 'property_default' },
      guestLanguage: language.guestLanguage,
      propertyDefault: language.propertyDefault,
      targets: [...BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS],
      action: null,
    },
  }
}

const writerPreview = (replyInputVersion: string): DraftPreview => {
  const preview = draftTerminalSchema.parse({
    status: 'writer_preview',
    ...V3_VERSIONS,
    replyInputVersion,
    target: { kind: 'review_language' },
    languageTag: 'bg-Cyrl',
    guestLanguage: 'bg-Cyrl',
    text: BG_V3_DRAFT,
    expiresAt: Date.now() + PREVIEW_LIFETIME_MS,
    credential: WRITER_CREDENTIAL,
    scenario: 'praise',
    overrides: [],
  })
  if (preview.status !== 'writer_preview') throw new Error('Not a writer preview')
  return preview
}

// ── The scripted live owner ─────────────────────────────────────────

type Deferred = Readonly<{ promise: Promise<void>; resolve: () => void }>
const deferred = (): Deferred => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/**
 * `on_click`: the preview is written once the manager asked for it, by an
 * explicit start or by promoting an automatic one. `held`: only `release()`
 * writes it, so a story can change the review first.
 */
type PreviewGate = 'on_click' | 'held'

type SaveInput = Readonly<{ data?: Readonly<Record<string, unknown>> }>

type BulgarianOwner = Readonly<{
  commands: () => ReadonlyArray<DraftCommand>
  saves: () => ReadonlyArray<SaveInput>
  adoptions: () => ReadonlyArray<SaveInput>
  /** True once the first attachment has written `attached` and progress. */
  attached: () => boolean
  preview: () => DraftPreview
  release: () => void
  /** Settles after the held preview was written, or dropped on a closed stream. */
  lateWrite: Promise<'written' | 'dropped'>
  acknowledge: () => void
}>

let active: BulgarianOwner | null = null

/** The owner the current story installed in its `beforeEach`. */
function bulgarianOwner(): BulgarianOwner {
  if (!active) throw new Error('No Bulgarian draft owner installed for this story')
  return active
}

const encoder = new TextEncoder()
const NDJSON = {
  'Content-Type': 'application/x-ndjson',
  'Cache-Control': 'private, no-store, max-age=0',
} as const

type Stream = Readonly<{
  response: Response
  write: (event: DraftEvent) => boolean
  close: () => void
}>

function openStream(signal: AbortSignal | undefined): Stream {
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null
  let open = true
  let sequence = 0
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c
    },
    cancel: () => {
      open = false
    },
  })
  signal?.addEventListener('abort', () => {
    open = false
  })
  const write = (event: DraftEvent): boolean => {
    if (!open || !controller) return false
    sequence += 1
    controller.enqueue(encoder.encode(`${JSON.stringify({ v: 3, sequence, event })}\n`))
    return true
  }
  const close = () => {
    if (open && controller) controller.close()
    open = false
  }
  return { response: new Response(body, { headers: NDJSON }), write, close }
}

const controlFor = (
  stream: StreamStub,
  command: DraftCommand,
  state: 'promoted' | 'detached',
) =>
  stream.draftChannelResponse(
    stream.draftChannelFrames([
      {
        status: 'control',
        nonce: command.nonce,
        generation: command.generation,
        state,
      },
    ]),
  )

function savedAck(
  data: Readonly<Record<string, unknown>>,
  stateRevision: number,
): unknown {
  const provider = data.kind === 'accept_provider'
  return {
    status: 'saved',
    reply: {
      id: SAVED_REPLY,
      reviewId: V3_REVIEW,
      organizationId: V3_ORGANIZATION,
      source: 'internal',
      createdBy: null,
      approvedBy: null,
      rejectedBy: null,
      rejectionReason: null,
      publicationAttempts: 0,
      publicationLastErrorClass: null,
      reconcileDueAt: null,
      submittedAt: null,
      approvedAt: null,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      status: 'draft',
      stateRevision,
      text: data.text,
      replyLanguageTag: provider ? 'bg-Cyrl' : (data.replyLanguageTag ?? null),
      origin: provider ? 'provider' : 'manual',
      aiGenerated: provider,
      warnings: [],
      publicationCycle: 0,
      publicationState: null,
      measurementGenerationId: null,
    },
    predecessor: stateRevision === 1 ? 'absent' : 'saved',
    restoreReceipt: null,
  }
}

/**
 * Installs the owner and the draft save for one story run. The returned reset
 * puts BOTH scripts back, so a story's `beforeEach` returns it.
 */
function installBulgarianOwner(
  kit: Pick<StoryKit<unknown, unknown>, 'stream' | 'scriptReplyCommand'>,
  gate: PreviewGate,
): () => void {
  const { stream } = kit
  const commands: DraftCommand[] = []
  const saves: SaveInput[] = []
  const previewGate = deferred()
  const ackGate = deferred()
  let settleLate: (outcome: 'written' | 'dropped') => void = () => undefined
  const lateWrite = new Promise<'written' | 'dropped'>((settle) => {
    settleLate = settle
  })
  const state = { attached: false, attachments: 0, revision: 0 }
  const preview = writerPreview(V3_INPUT_VERSION)

  const attach = ({ data, signal }: DraftChannelInput): Response => {
    state.attachments += 1
    if (gate === 'on_click' && data.preparation === 'explicit') previewGate.resolve()
    const channel = openStream(signal)
    channel.write({
      status: 'control',
      nonce: data.nonce,
      generation: data.generation,
      state: 'attached',
    })
    channel.write({ status: 'progress', step: 'reading' })
    channel.write({ status: 'progress', step: 'writing' })
    state.attached = true
    void previewGate.promise.then(() => {
      const written =
        channel.write({ status: 'progress', step: 'checking' }) && channel.write(preview)
      channel.close()
      settleLate(written ? 'written' : 'dropped')
    })
    return channel.response
  }

  const answer = (input: DraftChannelInput): Response => {
    const { data } = input
    commands.push(data)
    switch (data.kind) {
      case 'start':
      case 'join':
      case 'reattach':
        // Only the first attachment, on the version the story opened, is
        // written; any later session is told nothing can be prepared.
        return state.attachments === 0 && data.replyInputVersion === V3_INPUT_VERSION
          ? attach(input)
          : stream.draftChannelUnavailable(data)
      case 'promote':
        if (gate === 'on_click') previewGate.resolve()
        return controlFor(stream, data, 'promoted')
      case 'detach':
        return controlFor(stream, data, 'detached')
      case 'choose_template':
        return stream.draftChannelUnavailable(data)
    }
  }

  const save = async (input: unknown): Promise<unknown> => {
    const call = (input ?? {}) as SaveInput
    saves.push(call)
    const data = call.data ?? {}
    state.revision += 1
    const revision = state.revision
    if (data.kind === 'accept_provider') await ackGate.promise
    if (data.kind === 'accept_provider' || data.kind === 'text')
      return savedAck(data, revision)
    return { id: SAVED_REPLY, stateRevision: revision }
  }

  const resetSave = kit.scriptReplyCommand('draftReplyFn', save)
  const resetChannel = stream.scriptDraftChannel(answer)
  const owner: BulgarianOwner = {
    commands: () => [...commands],
    saves: () => [...saves],
    adoptions: () => saves.filter((call) => call.data?.kind === 'accept_provider'),
    attached: () => state.attached,
    preview: () => preview,
    release: previewGate.resolve,
    lateWrite,
    acknowledge: ackGate.resolve,
  }
  active = owner
  return () => {
    resetSave()
    resetChannel()
    previewGate.resolve()
    ackGate.resolve()
    if (active === owner) active = null
  }
}

// ── Shared checks ───────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

/**
 * The active request and its subscriber: one v3 start for the displayed review
 * with its current versions, no known language and no default. An automatic
 * start must have been promoted by the click; every later command for the same
 * words keeps the same request key and subscriber.
 */
function expectOneActiveSession(
  owner: BulgarianOwner,
  replyInputVersion: string,
): DraftStart {
  // Commands for another version belong to a later session, not this one.
  const [start, ...rest] = owner
    .commands()
    .filter((command) => command.replyInputVersion === replyInputVersion)
  if (start?.kind !== 'start') throw new Error('The first draft command was not a start')
  expect(start).toEqual(
    expect.objectContaining({
      v: 3,
      kind: 'start',
      reviewId: V3_REVIEW,
      propertyId: V3_PROPERTY,
      replyInputVersion,
      expectedReply: null,
      observedCycle: null,
      ...V3_VERSIONS,
      target: { kind: 'review_language' },
      targetTag: null,
      trigger: 'draft',
      generation: 1,
    }),
  )
  expect(start.requestKey).toMatch(UUID)
  expect(start.nonce).toMatch(/^[A-Za-z0-9_-]{16,128}$/u)
  expect(start).not.toHaveProperty('override')
  for (const command of rest) {
    expect(command.kind).not.toBe('start')
    expect(command.requestKey).toBe(start.requestKey)
    expect(command.nonce).toBe(start.nonce)
    expect(command.generation).toBe(1)
  }
  if (start.preparation === 'automatic')
    expect(rest.map((command) => command.kind)).toContain('promote')
  else expect(start.preparation).toBe('explicit')
  return start
}

const tagText = 'AI draft · Bulgarian'
const aiDraftTag = (canvasElement: HTMLElement): HTMLElement | null =>
  within(canvasElement).queryByText(
    (_, element) => element?.tagName === 'P' && element.textContent === tagText,
  )

/** The `Write in` group checks the review language, and nothing else. */
async function expectReviewLanguageIsCurrent(canvasElement: HTMLElement): Promise<void> {
  const body = within(document.body)
  const menuButton = within(canvasElement).getByRole('button', {
    name: /^AI tone and language/,
  })
  await userEvent.click(menuButton)
  const writeIn = await body.findByRole('group', { name: 'Write in' })
  const current = within(writeIn)
    .getAllByRole('menuitem')
    .filter((item) => item.getAttribute('aria-current') === 'true')
  expect(current.map((item) => item.textContent?.trim())).toEqual([
    'Bulgarian · review language',
  ])
  expect(
    within(writeIn).getByRole('menuitem', { name: 'Bulgarian · review language' }),
  ).toHaveAttribute('aria-current', 'true')
}

/** Waits for the menu opened by `expectReviewLanguageIsCurrent` to close. */
async function expectMenuClosed(): Promise<void> {
  await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull())
}

// ── Stub coverage through the real browser channel ──────────────────

const transportOf =
  (stream: StreamStub): DraftPreviewTransport =>
  (command, signal) =>
    stream.generateReplySuggestionStreamFn({ data: command, signal })

/** A start the shared schema accepts, for the stub's own checks. */
const stubStart = (): DraftStart => ({
  v: 3,
  kind: 'start',
  reviewId: V3_REVIEW,
  propertyId: V3_PROPERTY,
  replyInputVersion: V3_INPUT_VERSION,
  expectedReply: null,
  observedCycle: null,
  ...V3_VERSIONS,
  requestKey: '00000000-0000-4000-8000-000000000022',
  target: { kind: 'review_language' },
  targetTag: null,
  preparation: 'explicit',
  trigger: 'draft',
  nonce: 'storybook-subscriber-0001',
  generation: 1,
})

/**
 * Unscripted, the v3 owner answers its subscriber `unavailable`, a command the
 * shared schema refuses never reaches an answer, and the v2 path still answers
 * a provider outage.
 */
async function playStubControl(stream: StreamStub): Promise<void> {
  const start = stubStart()
  const received: DraftEvent[] = []
  const channel = openDraftPreviewChannel(transportOf(stream), start, (event) => {
    received.push(event)
  })
  await channel.done
  expect(received).toEqual([
    {
      status: 'control',
      nonce: start.nonce,
      generation: 1,
      state: 'unavailable',
    },
  ])

  await expect(
    stream.generateReplySuggestionStreamFn({ data: { ...start, unexpected: true } }),
  ).rejects.toThrow('Invalid draft command')
  await expect(
    stream.generateReplySuggestionStreamFn({ data: { ...start, v: 2 } }),
  ).rejects.toThrow('Invalid draft command')

  const legacy: unknown[] = []
  const response = await stream.generateReplySuggestionStreamFn({
    data: {
      reviewId: V3_REVIEW,
      tone: 'professional',
      targetLanguage: { kind: 'review_language' },
      idempotencyKey: 'storybook-legacy-request',
      intent: 'explicit',
      trigger: 'draft',
      variation: 0,
    },
  })
  await readDraftStream(response, new AbortController().signal, (event) => {
    legacy.push(event)
  })
  expect(legacy).toEqual([
    {
      sequence: 1,
      step: 'refused',
      reason: 'provider_unavailable',
      retryAfterEpochMillis: null,
    },
  ])
}

type MalformedCase = Readonly<{
  name: string
  code: DraftChannelError['code']
  answer: (stream: StreamStub, command: DraftCommand) => Response
}>

const attachedTo = (command: DraftCommand): DraftControl => ({
  status: 'control',
  nonce: command.nonce,
  generation: command.generation,
  state: 'attached',
})

const MALFORMED: ReadonlyArray<MalformedCase> = [
  {
    name: 'a line that is not JSON',
    code: 'malformed',
    answer: (stream) => stream.draftChannelResponse(['{"v":3,"sequence":1,']),
  },
  {
    name: 'a frame out of sequence',
    code: 'malformed',
    answer: (stream, command) =>
      stream.draftChannelResponse(stream.draftChannelFrames([attachedTo(command)], 2)),
  },
  {
    name: 'a v2 event on the v3 channel',
    code: 'malformed',
    answer: (stream) =>
      stream.draftChannelResponse([JSON.stringify({ sequence: 1, step: 'reading' })]),
  },
  {
    name: 'another subscriber',
    code: 'mismatch',
    answer: (stream, command) =>
      stream.draftChannelResponse(
        stream.draftChannelFrames([
          { ...attachedTo(command), nonce: 'someone-elses-subscriber' },
        ]),
      ),
  },
  {
    name: 'a preview for other words',
    code: 'mismatch',
    answer: (stream, command) =>
      stream.draftChannelResponse(
        stream.draftChannelFrames([
          attachedTo(command),
          writerPreview(V3_CHANGED_INPUT_VERSION),
        ]),
      ),
  },
  {
    name: 'a frame after the terminal',
    code: 'malformed',
    answer: (stream, command) =>
      stream.draftChannelResponse(
        stream.draftChannelFrames([
          attachedTo(command),
          writerPreview(V3_INPUT_VERSION),
          { status: 'progress', step: 'writing' },
        ]),
      ),
  },
  {
    name: 'a stream cut off mid-line',
    code: 'incomplete',
    answer: (stream, command) =>
      new Response(JSON.stringify(stream.draftChannelFrames([attachedTo(command)])[0]), {
        headers: NDJSON,
      }),
  },
  {
    name: 'a cacheable answer',
    code: 'unavailable',
    answer: (stream, command) =>
      new Response(
        stream
          .draftChannelFrames([attachedTo(command)])
          .map((f) => `${JSON.stringify(f)}\n`)
          .join(''),
        {
          headers: { 'Content-Type': 'application/x-ndjson' },
        },
      ),
  },
]

/** Each malformed answer fails the channel with its code and delivers no preview. */
async function playStubMalformed(stream: StreamStub): Promise<void> {
  for (const malformed of MALFORMED) {
    const reset = stream.scriptDraftChannel(({ data }) => malformed.answer(stream, data))
    try {
      const received: DraftEvent[] = []
      const channel = openDraftPreviewChannel(
        transportOf(stream),
        stubStart(),
        (event) => {
          received.push(event)
        },
      )
      const failure = await channel.done.then(
        () => null,
        (error: unknown) => error,
      )
      expect(failure, malformed.name).toBeInstanceOf(DraftChannelError)
      expect((failure as DraftChannelError).code, malformed.name).toBe(malformed.code)
      expect(
        received.filter((event) => event.status === 'writer_preview'),
        malformed.name,
      ).toEqual([])
    } finally {
      reset()
    }
  }
}

// ── The stories ─────────────────────────────────────────────────────

const languageRegression = <D>(decorators: D) => ({
  tags: ['ai-language-regression'],
  decorators,
  parameters: { theme: 'light' },
})

/** Wait for the lazy editor module before looking for its toolbar controls. */
async function reviewedCanvas(element: HTMLElement) {
  await import('#/contexts/reputation/replies/ui/composer/reviewed-reply-view')
  return within(element)
}

/** The Bulgarian review with the fence for `version`, no language known. */
const bulgarianDetail = <A, D>(kit: StoryKit<A, D>, version: string) =>
  withCurrentReplyInputs(
    { ...kit.base.detail, reviewText: BG_V3_REVIEW_TEXT, reviewTranslatedText: null },
    version,
  )

/**
 * No property default and no recorded review language. The click asks the
 * live owner for a draft (or promotes the automatic one); the checked writer
 * preview names Bulgarian. Nothing is saved until "Use draft", which sends the
 * provider acceptance for exactly that preview. Only the save's
 * acknowledgement makes it the draft: the result tag names the detected
 * language and the `Write in` group checks the review language, alone.
 */
export function bulgarianAdoptionStory<A, D>(kit: StoryKit<A, D>): KitStory<A, D> {
  const detail = bulgarianDetail(kit, V3_INPUT_VERSION)
  return {
    ...languageRegression(kit.decorators),
    // Every refresh reads the same words and the same current versions.
    args: kit.args(detail.item, detail, () => detail),
    beforeEach: () => installBulgarianOwner(kit, 'on_click'),
    play: async ({ canvasElement }) => {
      const canvas = await reviewedCanvas(canvasElement)
      const owner = bulgarianOwner()

      await userEvent.click(await canvas.findByRole('button', { name: 'Draft with AI' }))
      const useDraft = await canvas.findByRole('button', { name: 'Use draft' })
      const start = expectOneActiveSession(owner, V3_INPUT_VERSION)
      // A preview writes nothing: no save of any kind before "Use draft".
      expect(owner.saves()).toEqual([])

      await userEvent.click(useDraft)
      await waitFor(() => expect(owner.adoptions()).toHaveLength(1))
      expect(owner.adoptions()[0]?.data).toEqual({
        kind: 'accept_provider',
        reviewId: V3_REVIEW,
        propertyId: V3_PROPERTY,
        replyInputVersion: V3_INPUT_VERSION,
        expectedReply: null,
        requestKey: start.requestKey,
        text: BG_V3_DRAFT,
        credential: owner.preview().credential,
      })
      expect(aiDraftTag(canvasElement)).toBeNull()

      owner.acknowledge()
      await waitFor(() => expect(aiDraftTag(canvasElement)).toBeVisible())
      expect(canvas.getByRole('textbox', { name: 'Public reply' })).toHaveValue(
        BG_V3_DRAFT,
      )
      expect(owner.saves()).toHaveLength(1)

      await expectReviewLanguageIsCurrent(canvasElement)
      await userEvent.keyboard('{Escape}')
      await expectMenuClosed()
    },
  }
}

const MANUAL_REPLY = 'Thank you for staying with us. We will pass this on.'
const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/**
 * The same review read again with new words before the draft is adopted: only
 * the input version changed. The preview for the old words arrives late and is
 * never offered, the manager's own text stays, and nothing is adopted.
 */
export function bulgarianDisagreementStory<A, D>(kit: StoryKit<A, D>): KitStory<A, D> {
  const first = bulgarianDetail(kit, V3_INPUT_VERSION)
  const changed = bulgarianDetail(kit, V3_CHANGED_INPUT_VERSION)
  const firstRead = {
    label: 'First read: the Bulgarian review',
    item: first.item,
    detail: first,
  }
  const changedRead = {
    label: 'Read again: the review words changed',
    item: changed.item,
    detail: changed,
  }
  const source = { detail: first }
  return {
    ...languageRegression(kit.decorators),
    args: kit.args(first.item, null, () => source.detail),
    render: kit.acrossReads([firstRead, changedRead]),
    beforeEach: () => {
      source.detail = first
      return installBulgarianOwner(kit, 'held')
    },
    play: async ({ canvasElement }) => {
      const canvas = await reviewedCanvas(canvasElement)
      const owner = bulgarianOwner()
      expect(canvas.getByText(firstRead.label)).toBeVisible()

      await userEvent.click(await canvas.findByRole('button', { name: 'Draft with AI' }))
      await waitFor(() => expect(owner.attached()).toBe(true))
      await userEvent.type(
        canvas.getByRole('textbox', { name: 'Public reply' }),
        MANUAL_REPLY,
      )

      source.detail = changed
      kit.nextRead()
      expect(await canvas.findByText(changedRead.label)).toBeVisible()

      // The old words' preview is written after the disagreement.
      owner.release()
      await owner.lateWrite
      await nextFrame()
      await nextFrame()

      expect(canvas.queryByRole('button', { name: 'Use draft' })).toBeNull()
      expect(aiDraftTag(canvasElement)).toBeNull()
      expect(canvas.getByRole('textbox', { name: 'Public reply' })).toHaveValue(
        MANUAL_REPLY,
      )
      expect(owner.adoptions()).toEqual([])
      // One session for the old words, never restarted on them.
      expectOneActiveSession(owner, V3_INPUT_VERSION)
    },
  }
}

/**
 * The language-menu fixture on the current versions: a Bulgarian property
 * default and a Turkish review. Only the menu is checked; the v3 owner keeps
 * its default answer.
 */
export function languageMenuStory<A, D>(kit: StoryKit<A, D>): KitStory<A, D> {
  const detail = withCurrentReplyInputs(kit.base.detail, V3_INPUT_VERSION, {
    guestLanguage: 'tr-Latn-TR',
    propertyDefault: 'bg-Cyrl',
  })
  return {
    ...languageRegression(kit.decorators),
    args: kit.args(detail.item, detail, () => detail),
    play: async ({ canvasElement }) => {
      const canvas = await reviewedCanvas(canvasElement)
      await userEvent.click(
        await canvas.findByRole('button', {
          name: 'AI tone and language: Professional, Bulgarian',
        }),
      )
      await checkBulgarianLanguageMenu()
    },
  }
}

export async function checkBulgarianLanguageMenu() {
  const writeIn = await within(document.body).findByRole('group', { name: 'Write in' })
  const menu = within(writeIn)
  await expect(
    menu.getByRole('menuitem', { name: 'Bulgarian · property default' }),
  ).toHaveAttribute('aria-current', 'true')
  await expect(
    menu.getByRole('menuitem', { name: 'Turkish · review language' }),
  ).not.toHaveAttribute('aria-current')
  await userEvent.keyboard('{Escape}')
  await expectMenuClosed()
}

/**
 * LEGACY v2 path, kept on an explicit v2 fixture until the D contraction: a
 * detail with no reply input fence still drafts through the old `done` result
 * and its `provenanceToken`. After the AI draft is adopted, the detected
 * language becomes the review language.
 */
export function legacyV2BulgarianStory<A, D>(kit: StoryKit<A, D>): KitStory<A, D> {
  const { item, detail } = kit.base
  return {
    ...languageRegression(kit.decorators),
    args: kit.args(item, {
      ...detail,
      reviewText: 'Много уютно място, а закуската по време на престоя беше чудесна.',
      propertyDefaultReplyLanguage: null,
      reviewReplyLanguage: null,
    }),
    beforeEach: () =>
      kit.stream.scriptReplySuggestionStreamV2(() =>
        kit.stream.draftStreamResponseV2([
          { sequence: 1, step: 'reading' },
          {
            sequence: 2,
            step: 'done',
            result: {
              status: 'ready',
              profileVersion: REPLY_DRAFTING_V2_VERSIONS.profile,
              replyText:
                'Благодарим Ви за отзива. Радваме се, че престоят Ви е бил приятен.',
              provenanceToken: 'storybook-provenance-token',
              expiresAtEpochMillis: Date.now() + 60_000,
              baseReplyStateRevision: 0,
              concreteLanguageTag: 'bg-Cyrl',
            },
          },
        ]),
      ),
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const body = within(document.body)
      const aiButton = canvas.getByRole('button', { name: /draft with ai/i })

      await expect(aiButton).toBeEnabled()
      await userEvent.click(aiButton)
      // Generating only previews the suggestion — adopting it is a deliberate
      // second step, so the detected review language reaches the composer once
      // "Use draft" is pressed.
      await expect(canvas.findByText('Personalized AI suggestion')).resolves.toBeVisible()
      await userEvent.click(canvas.getByRole('button', { name: /use draft/i }))
      // Nothing else to regenerate in (no property default), so the tag is a
      // fact, not a menu.
      await waitFor(() => expect(aiDraftTag(canvasElement)).toBeVisible())
      await userEvent.click(canvas.getByRole('button', { name: /^AI tone and language/ }))
      const writeIn = await body.findByRole('group', { name: 'Write in' })
      await expect(
        within(writeIn).getByRole('menuitem', { name: 'Bulgarian · review language' }),
      ).toHaveAttribute('aria-current', 'true')
      await userEvent.keyboard('{Escape}')
    },
  }
}

// The browser stub for the stream endpoint, through the real v3 channel: its
// default control answer, a refused command, the v2 default, and each
// malformed answer the channel must refuse. Mounted on the v2 pane, so no v3
// session runs beside them.
export function stubControlStory<A, D>(kit: StoryKit<A, D>): KitStory<A, D> {
  return {
    decorators: kit.decorators,
    args: kit.args(kit.base.item, kit.base.detail),
    play: () => playStubControl(kit.stream),
  }
}

export function stubMalformedStory<A, D>(kit: StoryKit<A, D>): KitStory<A, D> {
  return { ...stubControlStory(kit), play: () => playStubMalformed(kit.stream) }
}
