import { z } from 'zod/v4'
import { AI_CLOSED_PLACEHOLDERS } from '../ai-redaction/ai-structured-marker-detectors'
import {
  findScenarioCues,
  findTopicCues,
  barsPestWork,
  possibleHarm,
  type ScenarioCue,
} from './reply-scenario-cues'
import { possiblePestExposure, priorPestWork } from './reply-pest-control-shape'

import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type ScenarioTopic,
  type WrittenScenario,
} from './reply-scenario-cases'
export {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  splitStar,
  starGroup,
  type ReplyScenario,
  type ScenarioTopic,
  type StarGroup,
  type SplitStar,
  type WrittenScenario,
} from './reply-scenario-cases'

const POINT_KINDS = ['serious', 'dispute', 'problem', 'praise'] as const
type PointKind = (typeof POINT_KINDS)[number]

/** Guest sentence numbers from `review-sentences-v1`, counted from one. */
const MAX_SENTENCE_NUMBER = 10_000
const MAX_FLAG_REFS = 16
const MAX_SECONDARY_POINTS = 3
const MAX_AVOID_SPANS = 8
const MIN_SPAN_CODE_POINTS = 2
const MAX_SPAN_CODE_POINTS = 40

function strictlyIncreasing(values: readonly number[]): boolean {
  return values.every(
    (value, index) => index === 0 || value > (values[index - 1] ?? value),
  )
}

const sentenceRef = z.number().int().min(1).max(MAX_SENTENCE_NUMBER)

function refList(min: number, max: number) {
  return z.array(sentenceRef).min(min).max(max).refine(strictlyIncreasing, {
    message: 'Sentence numbers must be unique and in increasing order.',
  })
}

const scenarioPointSchema = z
  .object({
    kind: z.enum(POINT_KINDS),
    topic: z.enum(SCENARIO_TOPICS).nullable(),
    refs: refList(1, 2),
  })
  .strict()

/** Offsets count Unicode code points within the numbered sentence; end is exclusive. */
const avoidSpanSchema = z
  .object({
    sentence: sentenceRef,
    start: z.number().int().min(0),
    end: z.number().int().min(1),
  })
  .strict()
  .refine(
    (span) =>
      span.end - span.start >= MIN_SPAN_CODE_POINTS &&
      span.end - span.start <= MAX_SPAN_CODE_POINTS,
    { message: 'An avoided span must cover 2 to 40 characters.' },
  )

/** The classifier's strict answer. Field order is the provider's output order. */
export const replyScenarioDecisionSchema = z
  .object({
    case: z.enum(WRITTEN_SCENARIOS),
    primary: refList(1, 2),
    primaryTopic: z.enum(SCENARIO_TOPICS).nullable(),
    secondary: z.array(scenarioPointSchema).max(MAX_SECONDARY_POINTS),
    pointCoverage: z.enum(['complete', 'over_capacity', 'unaligned', 'both']),
    seriousRefs: refList(0, MAX_FLAG_REFS),
    disputeRefs: refList(0, MAX_FLAG_REFS),
    problemRefs: refList(0, MAX_FLAG_REFS),
    praiseRefs: refList(0, MAX_FLAG_REFS),
    uncertainty: z.enum(['clear', 'ordinary_ambiguity', 'sensitive_ambiguity']),
    avoidSpans: z.array(avoidSpanSchema).max(MAX_AVOID_SPANS),
  })
  .strict()

export type ReplyScenarioDecision = z.infer<typeof replyScenarioDecisionSchema>

/**
 * Why a draft cannot be prepared automatically. Every reason leads to manual
 * writing. None carries guest text.
 */
export type ReplyScenarioManualReason =
  | 'urgent_conflict'
  | 'invalid_decision'
  | 'invalid_source'
  | 'override_not_allowed'
  | 'unusable_reference'
  | 'invalid_avoid_span'
  | 'sensitive_ambiguity'
  | 'inconsistent_decision'
  | 'incomplete_coverage'
  | 'cue_conflict'
  | 'unsupported_override'

export type ReplyScenarioVerification =
  | Readonly<{
      status: 'verified'
      case: WrittenScenario
      topic: ScenarioTopic | null
      decision: ReplyScenarioDecision
    }>
  | Readonly<{ status: 'manual'; reason: ReplyScenarioManualReason }>

export type ReplyScenarioSentence = Readonly<{ n: number; text: string }>

export type VerifyReplyScenarioInput = Readonly<{
  decision: unknown
  /** The same numbered, redacted guest sentences the classifier read. */
  sentences: readonly ReplyScenarioSentence[]
  /** A current Urgent finding contradicts this review's low-risk handling. */
  urgentConflict?: boolean
  /** A manager's one-time choice of a different case. */
  override?: WrittenScenario
  /**
   * The business removes pests: a pest the guest reports beside the work done
   * on it is that work, not a safety cue, unless the review names harm anywhere
   * or the sentence says the business brought the pest. Absent means pests stay
   * serious.
   */
  pestControl?: boolean
}>

type Manual = Readonly<{ status: 'manual'; reason: ReplyScenarioManualReason }>

function manual(reason: ReplyScenarioManualReason): Manual {
  return { status: 'manual', reason }
}

/** A sensitive case can never be moved to a lower one. */
const LOCKED_SCENARIOS: ReadonlySet<WrittenScenario> = new Set(['serious', 'money'])

const PRIMARY_KIND: Readonly<Record<WrittenScenario, PointKind | null>> = {
  serious: 'serious',
  money: 'dispute',
  complaint: 'problem',
  mixed: 'problem',
  praise_with_issue: 'problem',
  praise: 'praise',
  unclear: null,
}

// ─── Source and evidence ────────────────────────────────────────────────────

function placeholderPattern(): RegExp {
  const escaped = AI_CLOSED_PLACEHOLDERS.map((p) =>
    p.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'),
  ).join('|')
  // Built from the fixed redaction placeholder list, never from input.
  // eslint-disable-next-line security/detect-non-literal-regexp
  return new RegExp(escaped, 'gu')
}

/** Code point ranges [start, end) of redaction placeholders in a sentence. */
function maskedRanges(text: string): readonly Readonly<{ start: number; end: number }>[] {
  return [...text.matchAll(placeholderPattern())].map((match) => {
    const start = Array.from(text.slice(0, match.index)).length
    return { start, end: start + Array.from(match[0]).length }
  })
}

function isUsable(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text.replace(placeholderPattern(), ''))
}

function sentenceMap(
  sentences: readonly ReplyScenarioSentence[],
): ReadonlyMap<number, string> | null {
  if (!Array.isArray(sentences) || sentences.length === 0) return null
  const numbers = sentences.map((sentence) => sentence.n)
  const valid =
    numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_SENTENCE_NUMBER) &&
    strictlyIncreasing(numbers) &&
    sentences.every((sentence) => typeof sentence.text === 'string')
  return valid ? new Map(sentences.map((sentence) => [sentence.n, sentence.text])) : null
}

function allRefs(decision: ReplyScenarioDecision): readonly number[] {
  return [
    ...decision.primary,
    ...decision.secondary.flatMap((point) => point.refs),
    ...decision.seriousRefs,
    ...decision.disputeRefs,
    ...decision.problemRefs,
    ...decision.praiseRefs,
    ...decision.avoidSpans.map((span) => span.sentence),
  ]
}

type AvoidSpan = ReplyScenarioDecision['avoidSpans'][number]

const WORD_POINT = /[\p{L}\p{N}\p{M}]/u
const SPAN_SLIP = [-1, 0, 1] as const
const SPACE = /^\s$/u

function wordPoint(point: string | undefined): boolean {
  return point !== undefined && WORD_POINT.test(point)
}

/** A classifier may copy these coordinates. They never authorize a returned span. */
export function replyWordBounds(text: string): [number, number][] {
  // Markers are ASCII. Keep their width but never offer them as evidence.
  const unmasked = text.replace(placeholderPattern(), (mask) => ' '.repeat(mask.length))
  const bounds: [number, number][] = []
  let start: number | null = null
  let offset = 0
  for (const point of unmasked) {
    if (wordPoint(point)) {
      start ??= offset
    } else if (start !== null) {
      bounds.push([start, offset])
      start = null
    }
    offset++
  }
  if (start !== null) bounds.push([start, offset])
  return bounds
}

/**
 * True when the span covers whole words, with no space at either edge. A tight
 * span also starts and ends on a letter or digit, so a stray full stop can
 * never make two repairs fit.
 */
function wholeWords(
  points: readonly string[],
  range: Readonly<{ start: number; end: number }>,
  tight: boolean,
): boolean {
  const { start, end } = range
  const size = end - start
  if (start < 0 || end > points.length) return false
  if (size < MIN_SPAN_CODE_POINTS || size > MAX_SPAN_CODE_POINTS) return false
  const covered = points.slice(start, end).join('')
  if (covered.trim() !== covered || !/[\p{L}\p{N}]/u.test(covered)) return false
  const first = points[start]
  const last = points[end - 1]
  if (tight && !(wordPoint(first) && wordPoint(last))) return false
  return (
    !(wordPoint(first) && wordPoint(points[start - 1])) &&
    !(wordPoint(last) && wordPoint(points[end]))
  )
}

/**
 * Classifiers miscount offsets by one (" bed bug" for "bed bugs"). A span that
 * misses whole words by at most one character at each edge moves onto them
 * when exactly one such move fits; a span that starts on a word but stops
 * inside its last word takes the rest of that word. Any other span that cuts
 * a word, or ends past its sentence, is refused: its words could not be kept
 * out of a reply. So is a span with a space at both edges: it is as often a
 * longer shift that lands on spaces (" old rolled his " for "rolled his
 * ankle") as a slip of one.
 */
function settledSpan(points: readonly string[], span: AvoidSpan): AvoidSpan | null {
  if (span.end > points.length) return null
  if (wholeWords(points, span, false)) return span
  if (SPACE.test(points[span.start] ?? '') && SPACE.test(points[span.end - 1] ?? ''))
    return null
  const fits = SPAN_SLIP.flatMap((a) =>
    SPAN_SLIP.map((b) => ({ start: span.start + a, end: span.end + b })),
  ).filter((range) => wholeWords(points, range, true))
  if (fits.length === 1) return { ...span, ...fits[0]! }
  let end = span.end
  while (end < points.length && wordPoint(points[end - 1]) && wordPoint(points[end]))
    end += 1
  return end > span.end && wholeWords(points, { start: span.start, end }, false)
    ? { ...span, end }
    : null
}

function settledSpans(
  decision: ReplyScenarioDecision,
  source: ReadonlyMap<number, string>,
): readonly AvoidSpan[] | null {
  const settled: AvoidSpan[] = []
  for (const span of decision.avoidSpans) {
    const text = source.get(span.sentence) ?? ''
    const fixed = settledSpan(Array.from(text), span)
    if (fixed === null) return null
    const overlaps = (range: Readonly<{ start: number; end: number }>) =>
      range.start < fixed.end && fixed.start < range.end
    const earlier = settled.filter((other) => other.sentence === span.sentence)
    if (maskedRanges(text).some(overlaps) || earlier.some(overlaps)) return null
    settled.push(fixed)
  }
  return settled
}

// ─── Meaning ────────────────────────────────────────────────────────────────

function flagsOf(decision: ReplyScenarioDecision, kind: PointKind): readonly number[] {
  switch (kind) {
    case 'serious':
      return decision.seriousRefs
    case 'dispute':
      return decision.disputeRefs
    case 'problem':
      return decision.problemRefs
    case 'praise':
      return decision.praiseRefs
  }
}

function within(refs: readonly number[], list: readonly number[]): boolean {
  return refs.every((ref) => list.includes(ref))
}

/** Each case needs its own flags, primary evidence and no higher-priority flag. */
function caseFits(decision: ReplyScenarioDecision, scenario: WrittenScenario): boolean {
  const { primary, seriousRefs, disputeRefs, problemRefs, praiseRefs } = decision
  const ordinary = seriousRefs.length === 0 && disputeRefs.length === 0
  if (scenario === 'unclear') {
    return (
      decision.uncertainty === 'ordinary_ambiguity' &&
      ordinary &&
      problemRefs.length === 0 &&
      praiseRefs.length === 0
    )
  }
  if (decision.uncertainty !== 'clear') return false
  if (scenario === 'serious')
    return seriousRefs.length > 0 && within(primary, seriousRefs)
  if (seriousRefs.length > 0) return false
  if (scenario === 'money') return disputeRefs.length > 0 && within(primary, disputeRefs)
  if (disputeRefs.length > 0) return false
  if (scenario === 'praise')
    return (
      problemRefs.length === 0 && praiseRefs.length > 0 && within(primary, praiseRefs)
    )
  return (
    problemRefs.length > 0 &&
    within(primary, problemRefs) &&
    (scenario === 'complaint' || praiseRefs.length > 0)
  )
}

function pointKey(
  kind: PointKind | null,
  topic: ScenarioTopic | null,
  refs: readonly number[],
): string {
  return `${kind ?? 'none'}|${topic ?? 'base'}|${refs.join(',')}`
}

/** Secondary points cite their own flag list and repeat neither each other nor the primary. */
function pointsFit(decision: ReplyScenarioDecision, scenario: WrittenScenario): boolean {
  const seen = new Set([
    pointKey(PRIMARY_KIND[scenario], decision.primaryTopic, decision.primary),
  ])
  return decision.secondary.every((point) => {
    const key = pointKey(point.kind, point.topic, point.refs)
    if (seen.has(key) || !within(point.refs, flagsOf(decision, point.kind))) return false
    seen.add(key)
    return true
  })
}

function refsOfKind(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
  kind: PointKind,
): readonly number[] {
  const own = decision.secondary
    .filter((point) => point.kind === kind)
    .flatMap((p) => p.refs)
  return PRIMARY_KIND[scenario] === kind ? [...decision.primary, ...own] : own
}

/** Every flagged sentence of the kind is part of a retained point of that kind. */
function kindCovered(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
  kind: PointKind,
): boolean {
  const cited = refsOfKind(decision, scenario, kind)
  const alsoSerious = kind === 'dispute' ? refsOfKind(decision, scenario, 'serious') : []
  return flagsOf(decision, kind).every(
    (ref) => cited.includes(ref) || alsoSerious.includes(ref),
  )
}

function coverageProblem(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
): ReplyScenarioManualReason | null {
  const coverage = decision.pointCoverage
  const full = decision.secondary.length === MAX_SECONDARY_POINTS
  if ((coverage === 'over_capacity' || coverage === 'both') && !full) {
    return 'inconsistent_decision'
  }
  if (coverage === 'complete') {
    return POINT_KINDS.every((kind) => kindCovered(decision, scenario, kind))
      ? null
      : 'inconsistent_decision'
  }
  // Never truncate a sensitive flag, and never turn partial coverage into praise alone.
  const sensitiveKept =
    kindCovered(decision, scenario, 'serious') &&
    kindCovered(decision, scenario, 'dispute')
  return sensitiveKept && scenario !== 'praise' ? null : 'incomplete_coverage'
}

/** A denial or a report about another business cannot be this property's only evidence. */
function unsupported(cues: readonly ScenarioCue[], kind: ScenarioCue['kind']): boolean {
  const own = cues.filter((cue) => cue.kind === kind)
  return own.length > 0 && own.every((cue) => cue.status === 'negated' || cue.attributed)
}

function earlierPestWork(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
  source: ReadonlyMap<number, string>,
  pestControl: boolean,
  reviewRisk: boolean,
) {
  const eligible =
    pestControl &&
    !reviewRisk &&
    decision.case === 'praise' &&
    scenario === 'praise' &&
    decision.uncertainty === 'clear' &&
    decision.pointCoverage === 'complete'
  return eligible ? priorPestWork(source, decision.primary) : undefined
}

function sentenceCuesFit(
  cues: readonly ScenarioCue[],
  scenario: WrittenScenario,
  serious: boolean,
  disputed: boolean,
) {
  if (
    (serious && unsupported(cues, 'serious')) ||
    (disputed && unsupported(cues, 'dispute'))
  ) {
    return false
  }
  for (const cue of cues) {
    const flagged = cue.kind === 'serious' ? serious : serious || disputed
    // A cue the guest denies, says was fixed, reports about another place,
    // or an injury they came in with, cannot conflict with the case.
    if (
      cue.status === 'negated' ||
      cue.status === 'resolved' ||
      cue.elsewhere ||
      cue.priorCondition ||
      flagged
    ) {
      continue
    }
    if (cue.status === 'active') return false
    const handled =
      scenario === 'serious' || (cue.kind === 'dispute' && scenario === 'money')
    if (!handled) return false
  }
  return true
}

/**
 * An explicit, undenied safety or payment cue anywhere in the review must be
 * flagged, and an open-meaning one only passes when the case already handles
 * it. A cue the guest denies can never be the flag's evidence.
 */
function cuesFit(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
  source: ReadonlyMap<number, string>,
  pestControl: boolean,
): boolean {
  const sentences = [...source.values()]
  const reviewRisk = sentences.some(possibleHarm)
  const plainWork = pestControl && !sentences.some(barsPestWork)
  const prior = earlierPestWork(decision, scenario, source, pestControl, reviewRisk)
  for (const [n, text] of source) {
    if (pestControl && scenario !== 'serious' && possiblePestExposure(text)) return false
    const next = source.get(n + 1)
    const cues = findScenarioCues(text, {
      reviewRisk,
      pestControl: plainWork || prior === n,
      priorPest: prior === n,
      ...(next === undefined ? {} : { next }),
    })
    if (
      !sentenceCuesFit(
        cues,
        scenario,
        decision.seriousRefs.includes(n),
        decision.disputeRefs.includes(n),
      )
    )
      return false
  }
  return true
}

/**
 * The case, including any sensitivity, has already been checked. An unclear
 * opinion may still have an explicit subject. Narrow the settings only when
 * the primary evidence names one subject and no equal point competes with it.
 * This cannot change the case or authorise public details of a serious report.
 */
function verifiedTopic(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
  source: ReadonlyMap<number, string>,
): ScenarioTopic | null {
  const topic = decision.primaryTopic
  if (topic === null || decision.pointCoverage !== 'complete') return null
  const named = new Set(
    decision.primary.flatMap((n) => [...findTopicCues(source.get(n) ?? '')]),
  )
  if (named.size !== 1 || !named.has(topic)) return null
  const kind = PRIMARY_KIND[scenario]
  const tied = decision.secondary.some(
    (point) => point.kind === kind && point.topic !== topic,
  )
  return tied ? null : topic
}

function checkScenario(
  decision: ReplyScenarioDecision,
  scenario: WrittenScenario,
  source: ReadonlyMap<number, string>,
  pestControl: boolean,
): ReplyScenarioVerification {
  if (!caseFits(decision, scenario) || !pointsFit(decision, scenario)) {
    return manual('inconsistent_decision')
  }
  const coverage = coverageProblem(decision, scenario)
  if (coverage !== null) return manual(coverage)
  if (!cuesFit(decision, scenario, source, pestControl)) return manual('cue_conflict')
  return {
    status: 'verified',
    case: scenario,
    topic: verifiedTopic(decision, scenario, source),
    decision,
  }
}

/**
 * Accepts a classifier answer only when it is well formed, cites usable guest
 * sentences, agrees with its own flags and with explicit cues in the full
 * review, and keeps every sensitive point. A manager's override must pass the
 * same checks and can never move a serious concern or contested payment.
 */
export function verifyReplyScenario(
  input: VerifyReplyScenarioInput,
): ReplyScenarioVerification {
  if (input.urgentConflict === true) return manual('urgent_conflict')
  const parsed = replyScenarioDecisionSchema.safeParse(input.decision)
  if (!parsed.success) return manual('invalid_decision')
  const source = sentenceMap(input.sentences)
  if (source === null) return manual('invalid_source')
  if (!allRefs(parsed.data).every((ref) => isUsable(source.get(ref) ?? ''))) {
    return manual('unusable_reference')
  }
  const avoidSpans = settledSpans(parsed.data, source)
  if (avoidSpans === null) return manual('invalid_avoid_span')
  const decision: ReplyScenarioDecision = { ...parsed.data, avoidSpans: [...avoidSpans] }
  if (decision.uncertainty === 'sensitive_ambiguity') return manual('sensitive_ambiguity')

  const pestControl = input.pestControl === true
  const checked = checkScenario(decision, decision.case, source, pestControl)
  const override = input.override
  if (
    checked.status === 'manual' ||
    override === undefined ||
    override === decision.case
  ) {
    return checked
  }
  if (LOCKED_SCENARIOS.has(decision.case)) return manual('override_not_allowed')
  const overridden = checkScenario(decision, override, source, pestControl)
  return overridden.status === 'verified' ? overridden : manual('unsupported_override')
}
