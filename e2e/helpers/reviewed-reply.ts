// The simulated manager's screen for direct reply commands in the workflows.
//
// A journey that drives the reply commands over RPC plays one browser client:
// the Inbox detail it read (`getInboxItemDetailFn`) and the acknowledgements
// its own commands returned. Nothing here ever fetches a newer pair or guest
// input inside a command. A command carries exactly the screen it is given:
//
//   readReviewedScreen  one deliberate read, taken BEFORE the action
//   acknowledge         advances the reply pair (and status) only; the guest
//                       input UUID stays the one the manager reviewed
//
// The profile is explicit and comes from the read. When the detail mounts no
// reviewed editor, reviewed publication is not active (pre-cutover) and the
// client is the compatible v2 one: legacy draft, and transitions naming the
// displayed or acknowledged `expectedReply`. When it mounts one, the client is
// v3: a versioned `text` draft and transitions that carry `expectedReply` and
// `expectedInputVersion`. A mounted editor without a usable guest input
// authorises nothing, so the read fails rather than guessing.

import type { Page } from '@playwright/test'
import { callServerFn, callServerFnExpectError, callServerFnGet } from './server-fn'
import type { ServerFnErrorBody } from './server-fn'

export type ReplyPair = Readonly<{ id: string; stateRevision: number }>

type ScreenBase = Readonly<{
  reviewId: string
  /** The pair shown, or the one the last own acknowledgement returned. */
  reply: ReplyPair | null
  /** The reply status that came with that pair, for assertions only. */
  status: string | null
}>

export type ReviewedScreen =
  | (ScreenBase & Readonly<{ profile: 'v2' }>)
  | (ScreenBase &
      Readonly<{
        profile: 'v3'
        propertyId: string
        /** The guest snippet's UUID in the read the manager reviewed. Never advanced. */
        inputVersion: string
        languageTag: string | null
      }>)

const DETAIL_FILE = 'src/contexts/reputation/server/inbox-item-queries.ts'
const DRAFT_FILE = 'src/contexts/reputation/server/reply-draft.ts'
const OPS_FILE = 'src/contexts/reputation/server/reply.ts'
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu

type Row = Readonly<Record<string, unknown>>
const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

function pairOf(row: Row, what: string): ReplyPair {
  const { id, stateRevision } = row
  if (typeof id !== 'string' || !UUID.test(id) || !isRevision(stateRevision)) {
    throw new Error(`${what} has no usable reply pair (id, positive revision)`)
  }
  return { id, stateRevision }
}

const samePair = (a: ReplyPair | null, b: ReplyPair | null): boolean =>
  a === null || b === null
    ? a === b
    : a.id === b.id && a.stateRevision === b.stateRevision

/** The RepKey reply the detail shows; a reply seen only on Google is none. */
function shownReply(detail: Row): Pick<ScreenBase, 'reply' | 'status'> {
  const reply = detail.reply
  if (!isRow(reply) || reply.kind === 'google_observation') {
    return { reply: null, status: null }
  }
  return {
    reply: pairOf(reply, 'the displayed reply'),
    status: typeof reply.status === 'string' ? reply.status : null,
  }
}

/** One simulated read of the Inbox detail, as the screen would present it. */
export function screenFromDetail(detail: unknown, reviewId: string): ReviewedScreen {
  if (!isRow(detail) || !isRow(detail.item)) throw new Error('the detail read is empty')
  if (detail.item.sourceType !== 'review' || detail.item.sourceId !== reviewId) {
    throw new Error('the detail read shows another review')
  }
  const shown = shownReply(detail)
  const editor = detail.replyEditor
  if (editor === undefined) return { profile: 'v2', reviewId, ...shown }
  if (!isRow(editor) || editor.status !== 'current') {
    throw new Error('no usable reviewed input: the screen cannot act')
  }
  const { replyInputVersion, propertyId, propertyDefault } = editor
  if (
    typeof replyInputVersion !== 'string' ||
    !UUID.test(replyInputVersion) ||
    detail.replyInputVersion !== replyInputVersion ||
    typeof propertyId !== 'string' ||
    editor.reviewId !== reviewId
  ) {
    throw new Error('the reviewed editor has no matching guest input')
  }
  const editorPair = isRow(editor.expectedReply)
    ? pairOf(editor.expectedReply, 'the reviewed editor')
    : null
  if (!samePair(editorPair, shown.reply)) {
    throw new Error('the reviewed editor and the displayed reply pair disagree')
  }
  return {
    profile: 'v3',
    reviewId,
    propertyId,
    inputVersion: replyInputVersion,
    languageTag: typeof propertyDefault === 'string' ? propertyDefault : null,
    ...shown,
  }
}

/**
 * Advance the reply pair from this client's own acknowledgement (a Reply, or
 * a v3 draft's `{ status: 'saved', reply }`). The guest input never moves.
 */
export function acknowledge(screen: ReviewedScreen, ack: unknown): ReviewedScreen {
  const row = isRow(ack) && ack.status === 'saved' && 'reply' in ack ? ack.reply : ack
  if (!isRow(row)) throw new Error('the acknowledgement has no reply pair')
  const pair = pairOf(row, 'the acknowledgement')
  if (row.reviewId !== screen.reviewId) {
    throw new Error('the acknowledgement names another review')
  }
  if (screen.reply?.id === pair.id && pair.stateRevision <= screen.reply.stateRevision) {
    throw new Error('the acknowledgement does not advance the reply')
  }
  return {
    ...screen,
    reply: pair,
    status: typeof row.status === 'string' ? row.status : null,
  }
}

/** Submit, approve and retry data: the held pair and, in v3, the reviewed input. */
export function reviewedCommand(screen: ReviewedScreen) {
  if (!screen.reply) throw new Error('no reply pair on this screen to act on')
  const base = { reviewId: screen.reviewId, expectedReply: screen.reply }
  return screen.profile === 'v3'
    ? { ...base, expectedInputVersion: screen.inputVersion }
    : base
}

/** A manual draft against the predecessor this screen shows. */
export function draftCommand(screen: ReviewedScreen, text: string) {
  return screen.profile === 'v3'
    ? {
        kind: 'text' as const,
        reviewId: screen.reviewId,
        propertyId: screen.propertyId,
        replyInputVersion: screen.inputVersion,
        expectedReply: screen.reply,
        text,
        replyLanguageTag: screen.languageTag,
      }
    : { reviewId: screen.reviewId, text, expectedReply: screen.reply }
}

/** A later read must still show what was submitted: same reply pair and guest input. */
export function expectStillReviewed(held: ReviewedScreen, seen: ReviewedScreen): void {
  if (held.profile !== seen.profile) {
    throw new Error(`the client profile changed (${held.profile} → ${seen.profile})`)
  }
  if (held.profile === 'v3' && seen.profile === 'v3') {
    if (held.inputVersion !== seen.inputVersion) {
      throw new Error('the displayed guest input differs from the submitted one')
    }
  }
  if (!samePair(held.reply, seen.reply)) {
    throw new Error('the displayed reply pair differs from the acknowledged one')
  }
}

// ── Browser calls ─────────────────────────────────────────────────────

export async function readReviewedScreen(
  page: Page,
  input: Readonly<{ inboxItemId: string; reviewId: string }>,
): Promise<ReviewedScreen> {
  const detail = await callServerFnGet<unknown>(page, {
    file: DETAIL_FILE,
    exportName: 'getInboxItemDetailFn',
    data: { inboxItemId: input.inboxItemId },
  })
  return screenFromDetail(detail, input.reviewId)
}

export async function saveReviewedDraft(
  page: Page,
  screen: ReviewedScreen,
  text: string,
): Promise<ReviewedScreen> {
  const ack = await callServerFn<unknown>(page, {
    file: DRAFT_FILE,
    exportName: 'draftReplyFn',
    data: draftCommand(screen, text),
  })
  return acknowledge(screen, ack)
}

const transition =
  (file: string, exportName: string) =>
  async (page: Page, screen: ReviewedScreen): Promise<ReviewedScreen> =>
    acknowledge(
      screen,
      await callServerFn<unknown>(page, {
        file,
        exportName,
        data: reviewedCommand(screen),
      }),
    )

export const submitReviewed = transition(DRAFT_FILE, 'submitReplyFn')
export const approveReviewed = transition(DRAFT_FILE, 'approveReplyFn')
export const retryReviewed = transition(OPS_FILE, 'retryPublishFn')

/** A retry the reviewed screen expects the server to refuse. */
export function refusedRetry(
  page: Page,
  screen: ReviewedScreen,
): Promise<ServerFnErrorBody> {
  return callServerFnExpectError(page, {
    file: OPS_FILE,
    exportName: 'retryPublishFn',
    data: reviewedCommand(screen),
  })
}

function requireStatus(screen: ReviewedScreen, status: string): ReviewedScreen {
  if (screen.status !== status) {
    throw new Error(`expected a ${status} reply, the screen shows ${screen.status}`)
  }
  return screen
}

/**
 * The manual path as one manager plays it: read the detail, draft on it,
 * submit the draft's acknowledged pair with that read's guest input, then, as
 * the approver, read the pending reply, check it still shows the submitted
 * pair and input, and Confirm & Publish with the submit acknowledgement. Every
 * read comes before the command it informs; no command reads.
 */
export async function draftSubmitAndApprove(
  page: Page,
  review: Readonly<{ inboxItemId: string; reviewId: string }>,
  text: string,
): Promise<ReviewedScreen> {
  const opened = await readReviewedScreen(page, review)
  if (opened.reply) throw new Error('the review already shows a reply')
  const drafted = await saveReviewedDraft(page, opened, text)
  const submitted = requireStatus(await submitReviewed(page, drafted), 'pending_approval')
  const pending = requireStatus(
    await readReviewedScreen(page, review),
    'pending_approval',
  )
  expectStillReviewed(submitted, pending)
  return requireStatus(await approveReviewed(page, submitted), 'approved')
}
