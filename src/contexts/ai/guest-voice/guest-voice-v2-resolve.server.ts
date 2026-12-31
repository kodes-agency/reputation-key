// Turning a plan of current members into the direct links one reader may open. The AI
// context opens no Inbox item and reads no review, so the two answers it needs come from
// outside, through readers the delivery layer binds to the reader and the Property: which
// Inbox Items open these reviews for this reader now, and whether each review is still the
// source that was counted. No review text is read on this path, and a sample never
// establishes a total: losing a link changes no count.
//
// Both calls happen after the facts lock is released. A drawer samples one
// batch. The full Inbox link checks every source before and after the page read.
import type { MAX_CURRENT_SOURCE_MEMBER_CANDIDATES } from '#/contexts/reputation/public-api'
import { aiError } from '../domain/errors'
import type { GuestVoiceExample } from './contracts'
import type { StarValue } from './guest-voice-v2-facts.contracts'
import {
  NO_EXAMPLES,
  shownExamples,
  type ExampleCandidate,
  type ExamplePlan,
  type ExampleSource,
  type ResolvedExamples,
} from '../application/read-models/guest-voice-v2-evidence'

/**
 * Members one resolution may ask about: the most Review's current-source check (and the
 * Inbox's navigation lookup) answer at once. Typed against Review's own limit.
 */
export const GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT: typeof MAX_CURRENT_SOURCE_MEMBER_CANDIDATES = 100

/** The version of one review the plan expects to still be current. */
export type ExpectedSource = Readonly<{
  reviewId: string
  sourceRevision: number
  analysisSequence: number
  localDate: string
  rating: StarValue
}>

/** Review's answer: the requested reviews still exactly as expected, or why none is proved. */
export type ExampleSourceCheck =
  | Readonly<{ status: 'checked'; members: ReadonlySet<string> }>
  | Readonly<{ status: 'invalid_request' | 'read_failed' }>

export type ExampleReaders = Readonly<{
  /**
   * One Inbox lookup for at most the lookup limit of review IDs: the Inbox Item this
   * reader may open now for each, absent where there is none or it may not. An Inbox
   * refusal answers an empty map; a failure throws.
   */
  inboxItemIds(reviewIds: readonly string[]): Promise<ReadonlyMap<string, string>>
  /**
   * One text-free Review check of the expected sources. The delivery layer binds the
   * organisation and Property of the authenticated reader.
   */
  currentSourceMembers(
    request: Readonly<{
      sourceEpoch: number
      timezone: string
      candidates: readonly ExpectedSource[]
    }>,
  ): Promise<ExampleSourceCheck>
}>

/** Each review once, its first place kept: the former picks stay ahead of the rest. */
function distinct(candidates: readonly ExampleCandidate[]): readonly ExampleCandidate[] {
  const seen = new Set<string>()
  return candidates.filter((candidate) => {
    if (seen.has(candidate.reviewId)) return false
    seen.add(candidate.reviewId)
    return true
  })
}

export function expectedSource(candidate: ExpectedSource): ExpectedSource {
  return {
    reviewId: candidate.reviewId,
    sourceRevision: candidate.sourceRevision,
    analysisSequence: candidate.analysisSequence,
    localDate: candidate.localDate,
    rating: candidate.rating,
  }
}

type Openable = Readonly<{ candidate: ExampleCandidate; inboxItemId: string }>

/** The requested members the Inbox answered for, each with one item no other member has. */
function openableMembers(
  requested: readonly ExampleCandidate[],
  items: ReadonlyMap<string, string>,
): readonly Openable[] {
  const usedItems = new Set<string>()
  const openable: Openable[] = []
  for (const candidate of requested) {
    const inboxItemId = items.get(candidate.reviewId)
    if (typeof inboxItemId !== 'string' || inboxItemId === '') continue
    if (usedItems.has(inboxItemId)) continue
    usedItems.add(inboxItemId)
    openable.push({ candidate, inboxItemId })
  }
  return openable
}

export function sourceUnavailable() {
  return aiError('source_unavailable', 'Matching reviews could not be verified')
}

/** A full finding must be proved before handing any page to the Inbox. */
export async function confirmedReviewIds(
  plan: ExamplePlan,
  source: ExampleSource,
  readers: ExampleReaders,
): Promise<readonly string[] | null> {
  const members = distinct(plan.candidates)
  if (members.length === 0) return null
  const items = new Set<string>()
  const size = GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT
  for (let first = 0; first < members.length; first += size) {
    const batch = members.slice(first, first + size)
    const ids = await readers.inboxItemIds(batch.map((member) => member.reviewId))
    const openable = openableMembers(batch, ids)
    if (openable.length !== batch.length) return null
    for (const { inboxItemId } of openable) items.add(inboxItemId)
  }
  if (
    items.size !== members.length ||
    !(await sourcesStillCurrent(plan, source, readers))
  )
    return null
  return members.map((member) => member.reviewId)
}

export async function sourcesStillCurrent(
  plan: ExamplePlan,
  source: ExampleSource,
  readers: ExampleReaders,
): Promise<boolean> {
  const size = GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT
  for (let first = 0; first < plan.candidates.length; first += size) {
    const batch = plan.candidates.slice(first, first + size)
    const checked = await readers.currentSourceMembers({
      ...source,
      candidates: batch.map(expectedSource),
    })
    // Only a completed read can establish that the finding changed.
    if (checked.status !== 'checked') throw sourceUnavailable()
    if (batch.some((member) => !checked.members.has(member.reviewId))) return false
  }
  return true
}

/**
 * The links of one plan: the first three members, in the plan's order, that the reader
 * may open and that are still the source counted, shown in display order. The former
 * picks are first in the plan, so they keep their places; a vacancy goes to the best
 * remaining member. Members past the lookup limit are not asked about.
 */
export async function resolveExamples(
  plan: ExamplePlan,
  source: ExampleSource,
  readers: ExampleReaders,
): Promise<ResolvedExamples> {
  const unique = distinct(plan.candidates)
  const requested = unique.slice(0, GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT)
  const uncheckedCount = unique.length - requested.length
  if (requested.length === 0) return NO_EXAMPLES
  const items = await readers.inboxItemIds(
    requested.map((candidate) => candidate.reviewId),
  )
  const openable = openableMembers(requested, items)
  const counts = {
    checkedCount: requested.length,
    deniedCount: requested.length - openable.length,
    uncheckedCount,
  }
  if (openable.length === 0)
    return { examples: [], sourceCheck: 'not_needed', movedCount: 0, ...counts }
  const check = await readers.currentSourceMembers({
    sourceEpoch: source.sourceEpoch,
    timezone: source.timezone,
    candidates: openable.map(({ candidate }) => expectedSource(candidate)),
  })
  // A source that could not be confirmed releases no day, no stars and no link.
  if (check.status !== 'checked')
    return { examples: [], sourceCheck: 'failed', movedCount: 0, ...counts }
  // Only a member both openable and still the counted source has a place; its link, day
  // and stars come together or not at all.
  const confirmed = openable.flatMap(({ candidate, inboxItemId }) =>
    check.members.has(candidate.reviewId) ? [{ ...candidate, inboxItemId }] : [],
  )
  const examples = shownExamples(confirmed).map((example): GuestVoiceExample => ({
    inboxItemId: example.inboxItemId,
    localDate: example.localDate,
    rating: example.rating,
  }))
  return {
    examples,
    sourceCheck: 'checked',
    movedCount: openable.length - confirmed.length,
    ...counts,
  }
}
