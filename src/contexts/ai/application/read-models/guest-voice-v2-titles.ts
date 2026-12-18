// Issue titles. The weekly check-in and every ranking keep the original titles below
// (the Watch list breaks ties by title, so a display change made first could change a
// Monday decision). Interactive reads relabel only after sorting and selecting, through
// `interactiveIssueLabels`, `interactiveConcernLabels` and `interactiveCauseRows`: one
// transformation shared by the page, every collapsed group and each detail.
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import {
  REVIEW_TOPIC_LABELS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import {
  GUEST_VOICE_OTHER_DETAILS_LABEL,
  GUEST_VOICE_REASON_LABELS,
  automaticIssueName,
  causeLabel,
  distinguishLabels,
  normalizedCause,
  sentenceCase,
  type GuestVoiceDisplayLabel,
  type LabelEntry,
} from '../../guest-voice/guest-voice-labels.contracts'
import {
  senseOf,
  type GuestVoiceIssueGroup,
  type GuestVoiceMention,
  type Sense,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import { issueSenseKey, type IssueTally } from './guest-voice-v2-tally'
import { causeCounts } from './guest-voice-v2-causes'

/** Capitalize the first character of a thing or cause, preserving the rest. */
export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The manager's name, else the thing alone, else the topic. */
export function issueTitle(group: GuestVoiceIssueGroup): string {
  if (group.displayName?.trim()) return group.displayName
  return group.canonicalThing
    ? capitalized(group.canonicalThing)
    : REVIEW_TOPIC_LABELS_V3[group.topic]
}

export function issueDisplayTitle(
  group: GuestVoiceIssueGroup,
  tally: IssueTally,
): string {
  if (group.displayName?.trim()) return group.displayName
  const name = issueTitle(group)
  const cause = causeCounts(tally).at(0)?.cause
  return cause ? `${name} — ${cause}` : name
}

/** Answers use fixed area phrases in the UI words module; never joined issue labels. */
export function issueAnswerName(group: GuestVoiceIssueGroup, _tally: IssueTally): string {
  return REVIEW_TOPIC_LABELS_V3[group.topic]
}

/** Manager names stay verbatim. Automatic duplicates get topic, then stable id context. */
export function issueTitles(
  tallies: readonly IssueTally[],
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>,
): ReadonlyMap<string, string> {
  const entries = tallies.flatMap((tally) => {
    const group = groups.get(tally.groupId)
    return group ? [{ tally, group, title: issueDisplayTitle(group, tally) }] : []
  })
  const duplicates = new Map<string, number>()
  for (const e of entries) duplicates.set(e.title, (duplicates.get(e.title) ?? 0) + 1)
  const titled = entries.map((e) => ({
    ...e,
    title:
      !e.group.displayName?.trim() && (duplicates.get(e.title) ?? 0) > 1
        ? `${e.title} (${REVIEW_TOPIC_LABELS_V3[e.group.topic]})`
        : e.title,
  }))
  const counts = new Map<string, number>()
  for (const e of titled) counts.set(e.title, (counts.get(e.title) ?? 0) + 1)
  const suffixCounts = new Map<string, number>()
  for (const e of titled) {
    const key = `${e.title}:${e.group.id.replaceAll('-', '').slice(-8)}`
    suffixCounts.set(key, (suffixCounts.get(key) ?? 0) + 1)
  }
  return new Map(
    titled.map((e) => [
      e.group.id,
      !e.group.displayName?.trim() && (counts.get(e.title) ?? 0) > 1
        ? `${e.title} · ${(suffixCounts.get(`${e.title}:${e.group.id.replaceAll('-', '').slice(-8)}`) ?? 0) > 1 ? e.group.id : e.group.id.replaceAll('-', '').slice(-8)}`
        : e.title,
    ]),
  )
}

/** An effective cause row can name the thing even before issue grouping is available. */
export function mentionCauseTitle(
  mention: GuestVoiceMention,
  group: GuestVoiceIssueGroup | undefined,
): string {
  if (group?.displayName?.trim()) return group.displayName
  const thing = group?.canonicalThing ?? mention.thing
  const name = thing ? capitalized(thing) : REVIEW_TOPIC_LABELS_V3[mention.topic]
  const cause = mention.cause?.trim().toLowerCase()
  return cause ? `${name} — ${cause}` : name
}

/** The labels of one issue in one sense on an interactive read. */
export type InteractiveIssueLabel = Readonly<{
  /** The headline: may end in a cause every counted review gives. */
  title: GuestVoiceDisplayLabel
  /** The issue alone, never a cause: for linked issues and detail rows. */
  name: GuestVoiceDisplayLabel
}>

type Labelled = Readonly<{ tally: IssueTally; group: GuestVoiceIssueGroup }>

function managerName(group: GuestVoiceIssueGroup): string | null {
  return group.displayName?.trim() ? group.displayName : null
}

function issueMentions(
  review: IssueTally['reviews'][number],
  tally: IssueTally,
): readonly GuestVoiceMention[] {
  return review.mentions.filter(
    (m) => m.issueGroupId === tally.groupId && senseOf(m.polarity) === tally.sense,
  )
}

/** A tabled cause that every counted review gives for this issue and sense, if any. */
export function unanimousCause(tally: IssueTally, topic: ReviewTopicV3): string | null {
  const everyone = causeCounts(tally).find(
    ({ cause, reviewCount }) =>
      reviewCount === tally.reviews.length &&
      causeLabel(topic, tally.sense, cause) !== null,
  )
  return everyone === undefined ? null : causeLabel(topic, tally.sense, everyone.cause)
}

function labelEntry(group: GuestVoiceIssueGroup, automatic: string): LabelEntry {
  const manager = managerName(group)
  return {
    key: group.id,
    order: group.id,
    text: manager ?? automatic,
    topic: group.topic,
    source: manager === null ? 'automatic' : 'manager',
  }
}

/**
 * Titles and names for every issue of one read, told apart within each sense. Pass
 * every tally of the selected period, hidden and collapsed issues included, so the page
 * and any detail build the same mapping. Keyed by `issueSenseKey`.
 */
export function interactiveIssueLabels(
  tallies: Iterable<IssueTally>,
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>,
): ReadonlyMap<string, InteractiveIssueLabel> {
  const labelled: Labelled[] = []
  for (const tally of tallies) {
    const group = groups.get(tally.groupId)
    if (group !== undefined) labelled.push({ tally, group })
  }
  return new Map(
    (['complaint', 'praise'] as const satisfies readonly Sense[]).flatMap((sense) => {
      const ofSense = labelled.filter(({ tally }) => tally.sense === sense)
      const names = distinguishLabels(
        ofSense.map(({ group }) =>
          labelEntry(group, automaticIssueName(group.topic, group.canonicalThing)),
        ),
      )
      const titles = distinguishLabels(
        ofSense.map(({ tally, group }) => {
          const name = automaticIssueName(group.topic, group.canonicalThing)
          const cause = unanimousCause(tally, group.topic)
          return labelEntry(group, cause === null ? name : `${name} — ${cause}`)
        }),
      )
      return ofSense.flatMap(({ group }) => {
        const title = titles.get(group.id)
        const name = names.get(group.id)
        return title && name ? [[issueSenseKey(group.id, sense), { title, name }]] : []
      })
    }),
  )
}

/** The fields of a serious-concern group its title depends on. */
export type ConcernLabelInput = Readonly<{
  key: string
  issueId: string | null
  urgentReason: ReviewUrgentReasonV3
  topic: ReviewTopicV3 | null
}>

/**
 * Serious-concern titles: the fixed reason, told apart across every group of the read,
 * the collapsed ones included. Never a cause. Keyed by the group's `key`.
 */
export function interactiveConcernLabels(
  concerns: readonly ConcernLabelInput[],
): ReadonlyMap<string, string> {
  const labels = distinguishLabels(
    concerns.map((c) => ({
      key: c.key,
      order: c.issueId ?? '',
      text: GUEST_VOICE_REASON_LABELS[c.urgentReason],
      topic: c.topic,
      source: 'automatic',
    })),
  )
  return new Map(concerns.map((c) => [c.key, labels.get(c.key)?.text ?? '']))
}

export type InteractiveCauseRow = Readonly<{ label: string; reviewCount: number }>

/**
 * What the reviews of one issue and sense say was wrong or right, each review once per
 * row. Tabled causes keep the cause-count order; every other non-empty cause joins one
 * "Other details" row counting the reviews that give any, placed by that count and last
 * on a tie. Never a headline.
 */
export function interactiveCauseRows(
  tally: IssueTally,
  topic: ReviewTopicV3,
  limit = Number.POSITIVE_INFINITY,
): readonly InteractiveCauseRow[] {
  const named = causeCounts(tally).flatMap(({ cause, reviewCount }) => {
    const label = causeLabel(topic, tally.sense, cause)
    return label === null ? [] : [{ label: sentenceCase(label), reviewCount }]
  })
  const otherCount = tally.reviews.filter((review) =>
    issueMentions(review, tally).some((m) => {
      const cause = normalizedCause(m.cause)
      return cause !== '' && causeLabel(topic, tally.sense, cause) === null
    }),
  ).length
  if (otherCount === 0) return named.slice(0, limit)
  const at = named.findIndex((row) => row.reviewCount < otherCount)
  const other = { label: GUEST_VOICE_OTHER_DETAILS_LABEL, reviewCount: otherCount }
  const rows =
    at < 0 ? [...named, other] : [...named.slice(0, at), other, ...named.slice(at)]
  return rows.slice(0, limit)
}
