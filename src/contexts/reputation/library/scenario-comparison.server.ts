import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type ScenarioTopic,
  type WrittenScenario,
} from '#/shared/reply/reply-scenario-cases'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import {
  scenarioFieldSchema,
  sampleRating,
  SCENARIO_LANGUAGE_LABEL,
  scopeKey,
  type ScenarioState,
  type ScenarioField,
} from '#/shared/reply-library/scenario-settings'
import {
  resolveScenarioVoice,
  type ResolvedScenarioVoice,
  type ScenarioInput,
} from '#/shared/reply-library/scenario-voice'
import {
  scenarioParts,
  renderScenarioReply,
  type ScenarioParts,
} from '#/shared/reply-library/scenario-reply'
import {
  manualExample,
  type ManualExample,
} from '#/shared/reply-library/scenario-examples'
import { affectedScenarios } from './scenario-affected.server'
import { LOCAL_REPLY_CATALOGUE } from '#/shared/reply-library/local-reply-catalogue'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import type {
  ScenarioComparison,
  ScenarioImpact,
  ScenarioFacts,
  ScenarioIllustration,
  EffectiveScenarioChoice,
} from './scenario-voice.contracts'

type Use = {
  scenario: WrittenScenario | null
  topic: ScenarioTopic | null
  rating: number
  languageTag: string
  groupOnly: boolean
}
type Surface = { voice: ResolvedReplyVoice; propertyName: string }
type Frame = Surface & { resolved: ResolvedScenarioVoice; reviewerDisplayName: string }
type Field = ScenarioImpact['fields'][number]
const RATINGS = [1, 2, 3, 4, 5] as const
const SAMPLE_NAME = 'Maya'

// Enumerate all descendants including the group still in force behind a
// split. Star ceilings matter even when the words identify the case.
function* uses(before: ScenarioState, after: ScenarioState): Generator<Use> {
  for (const languageTag of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
    for (const rating of RATINGS) {
      for (const scenario of WRITTEN_SCENARIOS) {
        for (const topic of [null, ...SCENARIO_TOPICS]) {
          yield { scenario, topic, rating, languageTag, groupOnly: false }
        }
      }
      const base = { scenario: null, topic: null, rating, languageTag, groupOnly: false }
      yield base
      if (
        rating < 3
          ? before.splitLow || after.splitLow
          : rating > 3 && (before.splitHigh || after.splitHigh)
      )
        yield { ...base, groupOnly: true }
    }
  }
}

function displayed(
  resolved: ResolvedScenarioVoice,
  parts: ScenarioParts,
): Record<ScenarioField, string | null> {
  const { style } = resolved
  return {
    mode: resolved.mode,
    register: style.register,
    opening: style.opening,
    order: style.order,
    detail: style.detail,
    length: style.length.min + '–' + style.length.max + ' words',
    variety: style.variety ? 'Vary openings' : 'Standard openings',
    useFirstName: resolved.useFirstName ? 'Use a safe name' : 'Leave names out',
    namePlacement: resolved.namePlacement,
    emojiMode: resolved.emojiMode,
    greeting: parts.greeting,
    signature: parts.signature,
    contact: parts.contact,
    closing: parts.closing,
  }
}

/** Managers receive rendered uses only. No directory IDs, unused forms or entry revisions. */
export function effectiveScenarioChoices(
  state: ScenarioState,
  voice: ResolvedReplyVoice,
  propertyName: string,
): EffectiveScenarioChoice[] {
  const result: EffectiveScenarioChoice[] = []
  for (const use of uses(state, state)) {
    if (use.groupOnly) continue
    if (
      use.topic &&
      !state.rows.some(
        (row) =>
          row.scenario === use.scenario &&
          row.topic === use.topic &&
          (row.language === 'all' || row.language === use.languageTag),
      )
    )
      continue
    const resolved = resolveScenarioVoice({ ...use, state, voice })
    if (resolved.status !== 'ready') continue
    const { scope, rating, mode, style } = resolved
    const parts = scenarioParts({
      resolved,
      voice,
      propertyName,
      reviewerDisplayName: null,
    })
    const namePlacement =
      !voice.privacyMode.value &&
      resolved.useFirstName &&
      (resolved.namePlacement === 'in_sentence' || parts.greeting !== null)
        ? resolved.namePlacement
        : null
    result.push({ scope, rating, mode, style, parts, namePlacement })
  }
  return result
}
function referenceChanged(
  field: ScenarioField,
  a: ResolvedScenarioVoice,
  b: ResolvedScenarioVoice,
) {
  if (field === 'contact') return a.contactId !== b.contactId
  if (field === 'signature') return a.signerId !== b.signerId
  if (field === 'greeting') return a.greeting !== b.greeting
  if (field === 'closing') return a.closing !== b.closing
  return false
}
function changesAtUse(
  a: Frame,
  b: Frame,
  groupOnly: boolean,
  example: ManualExample,
  edited: ReturnType<typeof affectedScenarios>,
): ScenarioImpact | null {
  const before = a.resolved
  const after = b.resolved
  const regrouped = before.scope.scenario !== after.scope.scenario
  const fields: Field[] = []
  if (regrouped)
    fields.push({
      field: 'split',
      before: before.scope.scenario,
      after: after.scope.scenario,
      beforeSource: scopeKey(before.scope),
      afterSource: scopeKey(after.scope),
    })
  const old = displayed(before, manualExample(a).parts ?? scenarioParts(a))
  const next = displayed(after, example.parts ?? scenarioParts(b))
  for (const field of scenarioFieldSchema.options) {
    const beforeSource = before.sources[field]
    const afterSource = after.sources[field]
    if (
      !regrouped &&
      old[field] === next[field] &&
      beforeSource === afterSource &&
      !edited.revised(field, afterSource) &&
      !referenceChanged(field, before, after)
    )
      continue
    fields.push({
      field,
      before: old[field],
      after: next[field],
      beforeSource,
      afterSource,
    })
  }
  return fields.length
    ? { scope: after.scope, rating: after.rating, retainedGroup: groupOnly, fields }
    : null
}
function lostPhrase(
  input: Omit<ScenarioInput, 'state'>,
  before: ScenarioState,
  after: ScenarioState,
  surface: Surface,
) {
  if (input.scenario === null || input.topic) return false
  const phrases = LOCAL_REPLY_CATALOGUE.phrases.filter((p) => p.case === input.scenario)
  if (!phrases.length) return false
  const frame = (state: ScenarioState) =>
    resolveScenarioVoice({ ...input, state, guestWords: 1 })
  const previous = frame(before),
    next = frame(after)
  if (previous.status !== 'ready' || next.status !== 'ready') return false
  for (const item of phrases) {
    const phrase = item.forms[previous.languageGroup]?.[0]
    if (!phrase) continue
    const canUse = (resolved: ResolvedScenarioVoice) =>
      renderScenarioReply({
        ...surface,
        resolved,
        reviewerDisplayName: null,
        route: 'phrase',
        illustration: true,
        phrase,
      }).status === 'ready'
    if (canUse(previous) && !canUse(next)) return true
  }
  return false
}

type ComparisonInput = {
  before: ScenarioState
  after: ScenarioState
  changed: boolean
  facts: ScenarioFacts
  voice: ResolvedReplyVoice
}
type ComparisonResult =
  | { status: 'ready'; comparison: ScenarioComparison }
  | { status: 'invalid'; message: string }

function exampleKey(frame: Frame) {
  const { resolved } = frame
  return scopeKey(resolved.scope) + '/' + resolved.rating
}

/** A split with no child changes only how the settings are grouped. An existing
 * language gap cannot prevent that, or changes to a different case. */
function newRatingRule(
  impact: ScenarioImpact,
  edited: ReturnType<typeof affectedScenarios>,
) {
  return impact.fields.some(
    (f) =>
      f.field !== 'split' &&
      (f.before !== f.after ||
        f.beforeSource !== f.afterSource ||
        edited.revised(f.field, f.afterSource)),
  )
}

function ratingGap(frame: Frame) {
  const { resolved, voice, propertyName } = frame
  const { rating, languageGroup } = resolved
  const label =
    rating +
    ' ' +
    (rating === 1 ? 'star' : 'stars') +
    ' in ' +
    SCENARIO_LANGUAGE_LABEL[languageGroup]
  // Illustrations can include draft copy. Confirmation always needs an
  // approved answer even for an anonymous guest, with every required part.
  const input = { resolved, voice, propertyName, reviewerDisplayName: null }
  const parts = scenarioParts(input)
  if (resolved.closing && !parts.closing)
    return 'No approved closing for ' + label + '. Leave the closing out.'
  if (resolved.contact && !parts.contact)
    return (
      'No approved contact invitation for ' +
      label +
      '. Leave contact out or choose a supported language.'
    )
  const result = renderScenarioReply({ ...input, route: 'rating' })
  if (result.status !== 'ready')
    return (
      'No approved reply for ' +
      label +
      '. Check the opening, tone and length, or choose another language.'
    )
  return null
}

function orderedExamples(examples: ScenarioIllustration[], facts: ScenarioFacts) {
  const language = facts.languageTag
    ? parseCanonicalReplyLanguageTag(facts.languageTag)?.templateGroup
    : undefined
  // Start with the same case and star shown in the editor. Keep every other
  // affected language, star and subject visible on expansion.
  const rank = ({ scope, rating }: ScenarioIllustration) =>
    (scope.language === language ? 0 : 4) +
    (scope.topic === 'base' ? 0 : 2) +
    (rating === sampleRating(scope.scenario) ? 0 : 1)
  return examples.sort((a, b) => rank(a) - rank(b))
}

/** An explicit reference must work without the illustrative copy. */
function unavailableParts(proposed: Frame): string | null {
  const { resolved } = proposed
  const parts = scenarioParts({ ...proposed, illustration: false })
  if (resolved.contactId && !parts.contact)
    return `No approved contact invitation for this situation in ${SCENARIO_LANGUAGE_LABEL[resolved.languageGroup]}. Leave contact out or choose a supported language.`
  if (resolved.signerId && !parts.signature)
    return 'Check the public wording of the chosen signature.'
  return null
}

function comparedExample(
  proposed: Frame,
  example: ReturnType<typeof manualExample>,
  shortPhraseLost: boolean,
): ScenarioIllustration {
  return {
    ...(example.previewOnly ? { previewOnly: true as const } : {}),
    scope: proposed.resolved.scope,
    rating: proposed.resolved.rating,
    guest: example.guest,
    reply: example.exact ? example.reply : null,
    message: example.message,
    shortPhraseLost,
  }
}

export function compareScenarioVoices({
  before,
  after,
  voice,
  facts,
  changed,
}: ComparisonInput): ComparisonResult {
  const impacts: ScenarioImpact[] = []
  const examples = new Map<string, ScenarioIllustration>()
  const surface = { voice, propertyName: facts.propertyName, illustration: true }
  const edited = affectedScenarios(before, after)
  for (const use of uses(before, after)) {
    if (!edited.includes(use)) continue
    const input = { ...use, voice }
    const a = resolveScenarioVoice({ ...input, state: before })
    const b = resolveScenarioVoice({ ...input, state: after })
    if (b.status !== 'ready') return { status: 'invalid', message: b.reason }
    if (a.status !== 'ready') return { status: 'invalid', message: a.reason }
    const reviewerDisplayName = use.languageTag === 'bg-Cyrl' ? 'Мая' : SAMPLE_NAME
    const proposed = { ...surface, reviewerDisplayName, resolved: b }
    const example = manualExample(proposed)
    const impact = changesAtUse(
      { ...proposed, resolved: a },
      proposed,
      use.groupOnly,
      example,
      edited,
    )
    if (!impact) continue
    impacts.push(impact)
    const problem =
      unavailableParts(proposed) ??
      (use.scenario === null && newRatingRule(impact, edited)
        ? ratingGap(proposed)
        : null)
    if (problem) return { status: 'invalid', message: problem }
    const key = exampleKey(proposed)
    if (examples.has(key)) continue
    examples.set(
      key,
      comparedExample(proposed, example, lostPhrase(input, before, after, surface)),
    )
  }
  impacts.push(...edited.masked(impacts))
  return {
    status: 'ready',
    comparison: {
      impacts,
      examples: orderedExamples([...examples.values()], facts),
      changed,
      facts,
    },
  }
}
