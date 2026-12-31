// The interactive Guest Voice answer (`coverage-v1`), checked the way every reader checks
// it: a strict schema for each page and detail variant, then the rules a schema cannot
// state. Counts balance and agree with the coverage; dates and targets agree with the key
// that asked; every label is a fixed or tabled one, or a manager's own name marked as
// such; a sentence uses template words around its own label; a reader who may not search
// gets no item id, search scope or Inbox link. Legacy text fields travel empty or the
// answer is refused. The server checks an answer last, before delivery; the browser checks
// it again before caching, hydrating or reusing it.
//
// The entry points live here with the reader helpers: a search refusal, the schedule and
// a detail's agreement with its page. The wire schema (`-schema`), the shared, page and
// detail rules (`-rules`, `-page-rules`, `-detail-rules`) and the sentence words
// (`guest-voice-sentences`) live beside it. Browser-safe and pure; loaded lazily, behind
// the cheap `isGuestVoiceQueryKey` prefix check.
import type { z } from 'zod/v4'
import type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import { hasPendingWork, permitsAllClear } from '../domain/guest-voice-coverage'
import {
  GUEST_VOICE_CONTRACT,
  isGuestVoiceQueryKey,
  type GuestVoiceCauseCount,
  type GuestVoiceChangedCard,
  type GuestVoiceCheckProblem,
  type GuestVoiceConcernDetail,
  type GuestVoiceConcernSummary,
  type GuestVoiceDetailExpectation,
  type GuestVoiceDetailResult,
  type GuestVoiceDisplayLabel,
  type GuestVoiceFullRead,
  type GuestVoiceInShortLine,
  type GuestVoiceIssueCard,
  type GuestVoiceIssueDetail,
  type GuestVoicePageExpectation,
  type GuestVoicePageRead,
  type GuestVoicePeriodPageRead,
  type GuestVoiceTopicDetail,
  type GuestVoiceTopicIssueRow,
  type GuestVoiceWatchCard,
  type IssueStatistics,
} from './contracts'
import { detailRefusal } from './guest-voice-interactive-detail-rules.contracts'
import { pageRefusal } from './guest-voice-interactive-page-rules.contracts'
import {
  malformed,
  sameValue,
  type Refusal,
} from './guest-voice-interactive-rules.contracts'
import {
  CARD_CAUSE_ROWS,
  guestVoiceDetailKeySchema,
  guestVoiceDetailSchema,
  guestVoicePageKeySchema,
  guestVoicePageSchema,
} from './guest-voice-interactive-schema.contracts'
import type { Sense } from './guest-voice-v2-facts.contracts'

// ─── Results ─────────────────────────────────────────────────────────────────────────
export type GuestVoiceCheck<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; problem: GuestVoiceCheckProblem }>

/** Thrown at the server boundary. Names the rule or schema position, never a value. */
export class GuestVoiceContractViolation extends Error {
  readonly problem: GuestVoiceCheckProblem
  readonly rule: string

  constructor(problem: GuestVoiceCheckProblem, rule: string) {
    super(`Guest Voice ${GUEST_VOICE_CONTRACT} answer refused: ${problem} (${rule})`)
    this.name = 'GuestVoiceContractViolation'
    this.problem = problem
    this.rule = rule
  }
}

type Inspected<T> = Readonly<{ ok: true; value: T }> | (Readonly<{ ok: false }> & Refusal)

function isMarked(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'contract' in value &&
    value.contract === GUEST_VOICE_CONTRACT
  )
}

/** The first schema issue as a content-free rule: its code and position. */
function schemaRule(error: z.ZodError): string {
  const issue = error.issues[0]
  return issue === undefined
    ? 'schema'
    : `${issue.code} at ${issue.path.map(String).join('.') || 'root'}`
}

function inspect<T>(
  value: unknown,
  schema: z.ZodType<T>,
  rules: (parsed: T) => Refusal | null,
): Inspected<T> {
  if (!isMarked(value)) return { ok: false, problem: 'unmarked', rule: 'contract' }
  const parsed = schema.safeParse(value)
  if (!parsed.success) return { ok: false, ...malformed(schemaRule(parsed.error)) }
  try {
    const refusal = rules(parsed.data)
    return refusal === null ? { ok: true, value: parsed.data } : { ok: false, ...refusal }
  } catch {
    // A rule that cannot read the answer refuses it.
    return { ok: false, ...malformed('unreadable') }
  }
}

function released<T>(inspected: Inspected<T>): GuestVoiceCheck<T> {
  return inspected.ok ? inspected : { ok: false, problem: inspected.problem }
}

function asserted<T>(inspected: Inspected<T>): T {
  if (inspected.ok) return inspected.value
  throw new GuestVoiceContractViolation(inspected.problem, inspected.rule)
}

// ─── Entry points ────────────────────────────────────────────────────────────────────
function inspectPage(
  value: unknown,
  expected: GuestVoicePageExpectation,
): Inspected<GuestVoicePageRead> {
  return inspect(value, guestVoicePageSchema, (read) => pageRefusal(read, expected))
}

function inspectDetail(
  value: unknown,
  expected: GuestVoiceDetailExpectation,
): Inspected<GuestVoiceDetailResult> {
  return inspect(value, guestVoiceDetailSchema, (read) => detailRefusal(read, expected))
}

/** A page answer for this Property and range, or why it is refused. Never throws. */
export function checkGuestVoicePage(
  value: unknown,
  expected: GuestVoicePageExpectation,
): GuestVoiceCheck<GuestVoicePageRead> {
  return released(inspectPage(value, expected))
}

/** A detail answer for these dates and this exact target, or why it is refused. */
export function checkGuestVoiceDetail(
  value: unknown,
  expected: GuestVoiceDetailExpectation,
): GuestVoiceCheck<GuestVoiceDetailResult> {
  return released(inspectDetail(value, expected))
}

/** The server's last step before delivery: the checked page, or a violation. */
export function assertGuestVoicePage(
  value: unknown,
  expected: GuestVoicePageExpectation,
): GuestVoicePageRead {
  return asserted(inspectPage(value, expected))
}

/** The server's last step before delivery: the checked detail, or a violation. */
export function assertGuestVoiceDetail(
  value: unknown,
  expected: GuestVoiceDetailExpectation,
): GuestVoiceDetailResult {
  return asserted(inspectDetail(value, expected))
}

/**
 * A cached, dehydrated or streamed Guest Voice entry, checked against its own key. Only
 * the `guestVoicePageKey` and `guestVoiceDetailKey` shapes hold an answer; any other key
 * under the feature is legacy and refused as a mismatch.
 */
export function checkGuestVoiceQueryEntry(
  queryKey: readonly unknown[],
  data: unknown,
): GuestVoiceCheck<GuestVoicePageRead | GuestVoiceDetailResult> {
  if (!isGuestVoiceQueryKey(queryKey)) return { ok: false, problem: 'mismatch' }
  const page = guestVoicePageKeySchema.safeParse(queryKey)
  if (page.success) {
    const [, , propertyId, , , , range, , dates] = page.data
    return checkGuestVoicePage(data, { propertyId, range, dates })
  }
  const detail = guestVoiceDetailKeySchema.safeParse(queryKey)
  if (!detail.success) return { ok: false, problem: 'mismatch' }
  const [, , propertyId, , , , , , , startLocalDate, endLocalDate, target] = detail.data
  if (startLocalDate > endLocalDate) return { ok: false, problem: 'mismatch' }
  return checkGuestVoiceDetail(data, { propertyId, startLocalDate, endLocalDate, target })
}

// ─── Search refusal ──────────────────────────────────────────────────────────────────
function pageWithoutSearch(page: GuestVoicePageRead): GuestVoicePageRead {
  const read = { ...page }
  if ('dailyConcern' in read) delete read.dailyConcern
  switch (read.status) {
    case 'disabled':
    case 'failed':
    case 'unknown_total':
      return read
    case 'ready':
      return {
        ...read,
        inboxSearch: 'denied',
        staffPraise:
          read.staffPraise === null ? null : { ...read.staffPraise, inboxHref: null },
      }
    default:
      return { ...read, inboxSearch: 'denied', latestReviewCount: 0, latestReviews: [] }
  }
}

type ReadyDetail = Extract<GuestVoiceDetailResult, { status: 'ready' }>

/** A drawer says the refusal at its top, a topic's too; evidence below it is refused. */
function detailWithoutSearch(read: ReadyDetail): ReadyDetail {
  const { reviewSet: _withdrawn, ...drawer } = read.drawer
  return {
    ...read,
    inboxSearch: 'denied',
    drawer:
      drawer.kind === 'topic' ? drawer : { ...drawer, evidence: { access: 'refused' } },
  }
}

/**
 * Keep authorised historical counts when the Inbox is withdrawn. An open-only
 * report discloses Inbox state, so withdraw it together with the brief's lead.
 */
export function withoutInboxSearch(read: GuestVoicePageRead): GuestVoicePageRead
export function withoutInboxSearch(read: GuestVoiceDetailResult): GuestVoiceDetailResult
export function withoutInboxSearch(
  read: GuestVoicePageRead | GuestVoiceDetailResult,
): GuestVoicePageRead | GuestVoiceDetailResult
export function withoutInboxSearch(
  read: GuestVoicePageRead | GuestVoiceDetailResult,
): GuestVoicePageRead | GuestVoiceDetailResult {
  if ('drawer' in read) {
    if (read.drawer.kind === 'concern' && read.drawer.target.openOnly)
      return { contract: read.contract, status: 'not_found', inboxSearch: 'denied' }
    return detailWithoutSearch(read)
  }
  if ('coverage' in read) return pageWithoutSearch(read)
  return read
}

/**
 * Whether a detail withdraws the reader's Inbox search: a refusal at its top, or a
 * drawer's refused evidence. On either, a reader drops every example and search action
 * of both views, before it compares the detail with the page. Nothing here grants one.
 */
export function guestVoiceDetailRefusesSearch(detail: GuestVoiceDetailResult): boolean {
  if (detail.inboxSearch === 'denied') return true
  return (
    detail.status === 'ready' &&
    detail.drawer.kind !== 'topic' &&
    detail.drawer.evidence.access === 'refused'
  )
}

// ─── Reader helpers ──────────────────────────────────────────────────────────────────
/** "Nothing serious" only with no report among a fully assessed selection. */
export function mayShowAllClear(read: GuestVoicePeriodPageRead): boolean {
  const reports = 'seriousConcerns' in read ? read.seriousConcerns : null
  return reports !== null && permitsAllClear(read.coverage.selected, reports.reviewCount)
}

/**
 * What a reader does after an answer: `poll` while selected work is owed, `starting`
 * while an authorised read waits for its head (a few rechecks, then a retry), `stop`
 * for every other answer.
 */
export type GuestVoiceSchedule = 'poll' | 'starting' | 'stop'

export function guestVoiceSchedule(
  read: GuestVoicePageRead | GuestVoiceDetailResult,
): GuestVoiceSchedule {
  const coverage =
    'coverage' in read ? read.coverage : 'drawer' in read ? read.drawer.coverage : null
  if (coverage !== null && hasPendingWork(coverage.selected)) return 'poll'
  // A gap outside the daily window can hide known pending work in the total.
  if (
    'dailyConcern' in read &&
    read.dailyConcern === 'checking' &&
    read.status !== 'preparing'
  )
    return 'poll'
  return read.status === 'preparing' ? 'starting' : 'stop'
}

// ─── Agreement with the page ─────────────────────────────────────────────────────────
// A detail agrees with the page read it was opened from when both print the same figure
// wherever they share one; a target no card shows is the server's to admit.

/** The cards a full page shows for one issue in one sense, grouped by what they print. */
type IssueCards = Readonly<{
  /** Fix first or Guests love: name, day, statistics and the leading cause rows. */
  ranked: readonly GuestVoiceIssueCard[]
  /** What changed: name, day and statistics. */
  changed: readonly GuestVoiceChangedCard[]
  /** Watch: name, day and a count of one or two. */
  watched: readonly GuestVoiceWatchCard[]
}>

function cardsOf(page: GuestVoiceFullRead, issueId: string, sense: Sense): IssueCards {
  const own = <T extends Readonly<{ issueId: string }>>(cards: readonly T[]) =>
    cards.filter((card) => card.issueId === issueId)
  const changed = own(page.whatChanged).filter((card) => card.polarity === sense)
  return sense === 'complaint'
    ? { ranked: own(page.fixFirst), changed, watched: own(page.watch) }
    : { ranked: own(page.guestsLove), changed, watched: [] }
}

/** A card prints the first rows of its issue's cause list; a detail prints them all. */
function leadsWith(
  shown: readonly GuestVoiceCauseCount[],
  all: readonly GuestVoiceCauseCount[],
): boolean {
  return sameValue(shown, all.slice(0, CARD_CAUSE_ROWS))
}

type CardHeading = Readonly<{
  topic: ReviewTopicV3
  title: GuestVoiceDisplayLabel
  lastMentionedLocalDate: string
}>

function sameHeading(card: CardHeading, drawer: GuestVoiceIssueDetail): boolean {
  return (
    card.topic === drawer.topic &&
    sameValue(card.title, drawer.title) &&
    card.lastMentionedLocalDate === drawer.lastMentionedLocalDate
  )
}

/**
 * Each report a drawer links, exactly as the page lists it (the page lists them all, each
 * key once). One keyed pass, however many groups the page holds.
 */
function linkedAgree(
  page: GuestVoiceFullRead,
  linked: readonly GuestVoiceConcernSummary[],
): boolean {
  if (linked.length === 0) return true
  const { items, additionalItems } = page.seriousConcerns
  const byKey = new Map([...items, ...additionalItems].map((group) => [group.key, group]))
  return linked.every((entry) => sameValue(byKey.get(entry.key), entry))
}

function issueAgrees(page: GuestVoiceFullRead, drawer: GuestVoiceIssueDetail): boolean {
  const { ranked, changed, watched } = cardsOf(page, drawer.issueId, drawer.sense)
  const sameStatistics = (card: Readonly<{ statistics: IssueStatistics }>) =>
    sameValue(card.statistics, drawer.statistics)
  return (
    ranked.every(
      (card) =>
        sameHeading(card, drawer) &&
        sameStatistics(card) &&
        leadsWith(card.causeRows, drawer.causeRows),
    ) &&
    changed.every((card) => sameHeading(card, drawer) && sameStatistics(card)) &&
    watched.every(
      (card) =>
        sameHeading(card, drawer) && card.reviewCount === drawer.statistics.reviewCount,
    ) &&
    linkedAgree(page, drawer.linkedConcerns)
  )
}

/** The sense an "In short" line speaks in: its section's, or its changed card's. */
function lineSense(page: GuestVoiceFullRead, line: GuestVoiceInShortLine): Sense | null {
  if (line.kind === 'fix_first') return 'complaint'
  if (line.kind === 'protect') return 'praise'
  return page.whatChanged.find((card) => card.issueId === line.issueId)?.polarity ?? null
}

/** A topic's issue row: the count, leading cause rows and name its issue's cards print. */
function rowAgrees(
  page: GuestVoiceFullRead,
  topic: ReviewTopicV3,
  row: GuestVoiceTopicIssueRow,
  sense: Sense,
): boolean {
  const { issueId } = row
  if (issueId === null) return true
  const { ranked, changed, watched } = cardsOf(page, issueId, sense)
  const counted = (card: Readonly<{ topic: ReviewTopicV3 }>, reviewCount: number) =>
    card.topic === topic && reviewCount === row.reviewCount
  return (
    ranked.every(
      (card) =>
        counted(card, card.statistics.reviewCount) &&
        leadsWith(card.causeRows, row.causeRows),
    ) &&
    changed.every((card) => counted(card, card.statistics.reviewCount)) &&
    watched.every((card) => counted(card, card.reviewCount)) &&
    page.inShort.every(
      (line) =>
        line.issueId !== issueId ||
        lineSense(page, line) !== sense ||
        sameValue(line.label, row.name),
    )
  )
}

function topicAgrees(page: GuestVoiceFullRead, drawer: GuestVoiceTopicDetail): boolean {
  const row = page.everyTopic.find((entry) => entry.topic === drawer.topic)
  return (
    row !== undefined &&
    sameValue(row.assessment, drawer.assessment) &&
    drawer.likedCauses.every((entry) => rowAgrees(page, drawer.topic, entry, 'praise')) &&
    drawer.dislikedCauses.every((entry) =>
      rowAgrees(page, drawer.topic, entry, 'complaint'),
    ) &&
    linkedAgree(page, drawer.linkedConcerns)
  )
}

/** A serious report as its group prints it on the page: every group is listed there. */
function concernAgrees(
  page: GuestVoicePeriodPageRead,
  drawer: GuestVoiceConcernDetail,
): boolean {
  const reports = 'seriousConcerns' in page ? page.seriousConcerns : null
  const group = reports
    ? [...reports.items, ...reports.additionalItems].find(
        (entry) =>
          entry.issueId === drawer.target.issueId &&
          entry.urgentReason === drawer.target.reason,
      )
    : undefined
  return (
    group !== undefined &&
    group.title === drawer.title &&
    group.topic === drawer.topic &&
    (drawer.target.openOnly
      ? drawer.reviewCount <= group.reviewCount &&
        drawer.lastReportedLocalDate <= group.lastReportedLocalDate
      : group.reviewCount === drawer.reviewCount &&
        group.lastReportedLocalDate === drawer.lastReportedLocalDate) &&
    sameValue(group.issueName, drawer.issueName)
  )
}

/**
 * Whether a ready detail tells the read the page shows: the same coverage, and every
 * figure both print the same wherever the page shows its target (names, days, counts,
 * statistics, a card's leading cause rows, an "In short" name and the serious reports a
 * drawer links). An issue no card shows is a direct bookmark the server admitted. Until
 * a detail agrees, a reader keeps its evidence hidden and repairs the page once.
 */
export function detailAgreesWithPage(
  page: GuestVoicePageRead,
  detail: GuestVoiceDetailResult,
): boolean {
  if (!('coverage' in page) || detail.status !== 'ready') return false
  const { drawer } = detail
  if (!sameValue(page.coverage, drawer.coverage)) return false
  if (drawer.kind === 'concern') return concernAgrees(page, drawer)
  // Issues and topics open only where a full page draws patterns.
  if (page.status !== 'ready') return false
  return drawer.kind === 'issue' ? issueAgrees(page, drawer) : topicAgrees(page, drawer)
}
