import { z } from 'zod/v4'
import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type ScenarioTopic,
  type WrittenScenario,
} from '../reply/reply-scenario-cases'
import { bodyWordCount } from './local-replies'
import type { ResolvedReplyVoice } from './reply-voice'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  type BuiltinReplyVoiceLanguageGroup,
} from './reply-voice-language-groups'
import bgCatalogue from './scenario-examples-v1.bg-Cyrl.json'
import enCatalogue from './scenario-examples-v1.en-Latn.json'
import esCatalogue from './scenario-examples-v1.es-Latn.json'
import { renderScenarioReply, type ScenarioParts } from './scenario-reply'
import { isWrittenScenario, type BodyStyle } from './scenario-settings'
import bgTopics from './scenario-topic-examples-v1.bg-Cyrl.json'
import enTopics from './scenario-topic-examples-v1.en-Latn.json'
import esTopics from './scenario-topic-examples-v1.es-Latn.json'
import type { ResolvedScenarioVoice } from './scenario-voice'

/**
 * Manual examples for Settings and setup. Each written situation has invented
 * guest reviews in each reply language, with bodies tagged by the writing choices they
 * illustrate. Nothing here reads a real review or calls a model. The wording is
 * provisional until the owner reviews it.
 */
export const SCENARIO_EXAMPLES_VERSION = 'scenario-examples-v1'
export const RATING_REVIEW_NOTE =
  'This rating wording is awaiting review. It can only be used as an example.'

/**
 * One illustration. `exact` means `reply` is the complete local reply and `body` matches
 * every resolved writing choice. Otherwise `reply` is null, `message` says why, and
 * `body` is either null or a reviewed reference of a different length.
 */
export type ManualExample = {
  parts?: ScenarioParts
  previewOnly?: true
  id: string
  guest: string
  reply: string | null
  body: string | null
  message: string | null
  exact: boolean
}

export type ExampleBody = Readonly<{
  id: string
  register: BodyStyle['register']
  opening: BodyStyle['opening']
  detail: BodyStyle['detail']
  order: BodyStyle['order']
  text: string
  words: number
}>

export type ExampleGuest = Readonly<{
  id: string
  scenario: WrittenScenario
  topic: ScenarioTopic | 'base'
  slot: 1 | 2
  name: string
  text: string
  bodies: readonly ExampleBody[]
}>

export type ExampleLanguage = Readonly<{
  ratingName: string
  ratings: readonly string[]
  guests: readonly ExampleGuest[]
}>

const text = z.string().trim().min(1).max(600)
const bodySchema = z.strictObject({
  id: z.string().regex(/^[a-z]{2}-[a-z_-]{1,60}-[12][a-z]$/u),
  style: z.tuple([
    z.enum(['formal', 'neutral', 'conversational']),
    z.enum(['regret', 'thanks', 'acknowledgement', 'neutral']),
    z.enum(['specific', 'brief']),
    z.enum(['issue_first', 'praise_first', 'none']),
  ]),
  text,
})
const guestSchema = z.strictObject({
  id: z.string().regex(/^[a-z]{2}-[a-z_-]{1,60}-[12]$/u),
  case: z.enum(WRITTEN_SCENARIOS),
  topic: z.enum(['base', ...SCENARIO_TOPICS]),
  slot: z.union([z.literal(1), z.literal(2)]),
  name: z.string().trim().min(1).max(40),
  text,
  bodies: z.array(bodySchema).min(1),
})
const languageSchema = z.strictObject({
  language: z.enum(BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS),
  ratingName: z.string().trim().min(1).max(40),
  ratings: z.tuple([text, text, text, text, text]),
  guests: z.array(guestSchema).min(1),
})

// In the topic set only the register varies within one guest review. These tags
// describe the actual v1 copy. Changing a product default must never relabel it.
const topicStyles = {
  serious: ['acknowledgement', 'brief', 'issue_first'],
  money: ['regret', 'specific', 'issue_first'],
  complaint: ['regret', 'specific', 'issue_first'],
  mixed: ['acknowledgement', 'specific', 'issue_first'],
  praise_with_issue: ['acknowledgement', 'specific', 'praise_first'],
  praise: ['thanks', 'specific', 'none'],
  unclear: ['neutral', 'brief', 'none'],
} as const

const topicGuest = z.strictObject({
  case: guestSchema.shape.case,
  topic: z.enum(SCENARIO_TOPICS),
  slot: guestSchema.shape.slot,
  name: guestSchema.shape.name,
  text,
  formal: text,
  neutral: text,
  conversational: text.optional(),
})
const topicLanguage = z.strictObject({
  language: languageSchema.shape.language,
  guests: z.array(topicGuest).min(1),
})

function expandTopicGuest(
  group: BuiltinReplyVoiceLanguageGroup,
  guest: z.infer<typeof topicGuest>,
): z.infer<typeof guestSchema> {
  const { topic, slot, name, text, case: scenario } = guest
  const id = `${group.slice(0, 2)}-${scenario}-${topic}-${slot}`
  const registers = ['formal', 'neutral', 'conversational'] as const
  return {
    id,
    case: scenario,
    topic,
    slot,
    name,
    text,
    bodies: registers.flatMap((register): z.infer<typeof bodySchema>[] => {
      const body = guest[register]
      if (body === undefined) return []
      return [
        {
          id: id + register.charAt(0),
          style: [register, ...topicStyles[scenario]],
          text: body,
        },
      ]
    }),
  }
}

function loadLanguage(
  group: BuiltinReplyVoiceLanguageGroup,
  raw: unknown,
  rawTopics: unknown,
): ExampleLanguage {
  const parsed = languageSchema.parse(raw)
  const topics = topicLanguage.parse(rawTopics)
  if (parsed.language !== group || topics.language !== group)
    throw new Error(`The ${group} example file names another language.`)
  const guests = [
    ...parsed.guests,
    ...topics.guests.map((guest) => expandTopicGuest(group, guest)),
  ]
  return Object.freeze({
    ratingName: parsed.ratingName,
    ratings: Object.freeze([...parsed.ratings]),
    guests: Object.freeze(
      guests.map((guest) =>
        Object.freeze({
          id: guest.id,
          scenario: guest.case,
          topic: guest.topic,
          slot: guest.slot,
          name: guest.name,
          text: guest.text,
          bodies: Object.freeze(
            guest.bodies.map(({ id, style: [register, opening, detail, order], text }) =>
              Object.freeze({
                id,
                register,
                opening,
                detail,
                order: order === 'none' ? null : order,
                text,
                words: bodyWordCount(text),
              }),
            ),
          ),
        }),
      ),
    ),
  })
}

export const SCENARIO_EXAMPLE_CATALOGUE: Readonly<
  Record<BuiltinReplyVoiceLanguageGroup, ExampleLanguage>
> = Object.freeze({
  'en-Latn': loadLanguage('en-Latn', enCatalogue, enTopics),
  'es-Latn': loadLanguage('es-Latn', esCatalogue, esTopics),
  'bg-Cyrl': loadLanguage('bg-Cyrl', bgCatalogue, bgTopics),
})

export type ManualExampleInput = {
  resolved: ResolvedScenarioVoice
  voice: ResolvedReplyVoice
  propertyName: string
  second?: boolean
}

type Length = BodyStyle['length']

function gap(id: string, guest: string, message: string, body: string | null = null) {
  return { id, guest, reply: null, body, message, exact: false }
}

function wordsText(length: Length): string {
  return length.min === length.max
    ? `exactly ${length.min} words`
    : `${length.min} to ${length.max} words`
}

/** A renderer reason that reads as a sentence, or nothing when it is an internal code. */
function plainReason(reason: string): string {
  return /\s/u.test(reason) ? ` ${reason}` : ''
}

function sameChoices(body: ExampleBody, style: BodyStyle): boolean {
  return (
    body.register === style.register &&
    body.opening === style.opening &&
    body.detail === style.detail &&
    body.order === style.order
  )
}

function byDistance(
  bodies: readonly ExampleBody[],
  distance: (body: ExampleBody) => number,
): ExampleBody | null {
  const sorted = [...bodies].sort(
    (a, b) => distance(a) - distance(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  return sorted[0] ?? null
}

/** The body nearest the middle of the range, then the lowest id. */
function nearestMiddle(bodies: readonly ExampleBody[], length: Length) {
  const middle = (length.min + length.max) / 2
  const inside = bodies.filter(
    (body) => body.words >= length.min && body.words <= length.max,
  )
  return byDistance(inside, (body) => Math.abs(body.words - middle))
}

function nearestOutside(bodies: readonly ExampleBody[], length: Length) {
  return byDistance(bodies, (body) =>
    Math.max(length.min - body.words, body.words - length.max, 0),
  )
}

function findGuest(
  resolved: ResolvedScenarioVoice,
  scenario: WrittenScenario,
  slot: 1 | 2,
): ExampleGuest | ManualExample {
  const { languageGroup, scope } = resolved
  const guests = SCENARIO_EXAMPLE_CATALOGUE[languageGroup].guests.filter(
    (guest) => guest.scenario === scenario && guest.topic === scope.topic,
  )
  const key = `${languageGroup}-${scenario}-${scope.topic}`
  if (guests.length === 0)
    return gap(`${key}:topic`, '', 'No reviewed example covers this topic yet.')
  return (
    guests.find((guest) => guest.slot === slot) ??
    gap(`${key}:second`, '', 'There is no second reviewed example for this situation.')
  )
}

function writtenExample(
  input: ManualExampleInput,
  scenario: WrittenScenario,
): ManualExample {
  const { resolved } = input
  const guest = findGuest(resolved, scenario, input.second ? 2 : 1)
  if (!('bodies' in guest)) return guest
  const { length } = resolved.style
  const styled = guest.bodies.filter((body) => sameChoices(body, resolved.style))
  if (styled.length === 0)
    return gap(
      `${guest.id}:choices`,
      guest.text,
      'No reviewed example matches these writing choices yet.',
    )
  const chosen = nearestMiddle(styled, length)
  if (chosen === null) {
    const reference = nearestOutside(styled, length) ?? styled[0]!
    return gap(
      `${guest.id}:length`,
      guest.text,
      `No reviewed example at this length. The nearest reviewed example has ${reference.words} words, and these choices ask for ${wordsText(length)}.`,
      reference.text,
    )
  }
  const rendered = renderScenarioReply({
    illustration: true,
    resolved,
    voice: input.voice,
    propertyName: input.propertyName,
    reviewerDisplayName: guest.name,
    route: 'written',
    body: chosen.text,
  })
  if (rendered.status !== 'ready')
    return gap(
      `${chosen.id}:unavailable`,
      guest.text,
      `The complete reply cannot be shown with these choices.${plainReason(rendered.reason)}`,
      chosen.text,
    )
  return {
    id: chosen.id,
    parts: rendered.parts,
    guest: guest.text,
    reply: rendered.text,
    body: rendered.body,
    message: null,
    exact: true,
  }
}

const RATING_GAPS: Readonly<Record<string, string>> = {
  language_unavailable: 'No reviewed reply exists for this language yet.',
  rating_opening_unavailable: 'No reviewed reply uses this opening for a rating alone.',
  rating_style_unavailable: 'No reviewed reply fits these choices for a rating alone.',
}

function ratingExample(input: ManualExampleInput): ManualExample {
  const { resolved } = input
  const language = SCENARIO_EXAMPLE_CATALOGUE[resolved.languageGroup]
  const guest = language.ratings[resolved.rating - 1] ?? ''
  const render = (illustration: boolean, previousId?: string) =>
    renderScenarioReply({
      illustration,
      resolved,
      voice: input.voice,
      propertyName: input.propertyName,
      reviewerDisplayName: language.ratingName,
      route: 'rating',
      ...(previousId === undefined ? {} : { previousId }),
    })
  // Keep the approved pool ahead of provisional alternatives, including a
  // named one-liner. Only use proposed wording to illustrate a coverage gap.
  const approved = render(false)
  const previewOnly =
    approved.status !== 'ready' ||
    (resolved.contact !== null && !approved.parts.contact) ||
    (resolved.closing !== null && !approved.parts.closing)
  const first = previewOnly ? render(true) : approved
  // The second example stays within the same pool as the first.
  const rendered =
    input.second && first.status === 'ready' && first.wordingId !== null
      ? render(previewOnly, first.wordingId)
      : first
  const key = `rating-${resolved.languageGroup}-${resolved.rating}`
  if (rendered.status !== 'ready')
    return gap(
      `${key}:unavailable`,
      guest,
      RATING_GAPS[rendered.reason] ??
        `No reviewed reply fits a rating alone with these choices.${plainReason(rendered.reason)}`,
    )
  return {
    id: `${key}-${rendered.wordingId ?? 'body'}`,
    ...(previewOnly ? { previewOnly: true as const } : {}),
    parts: rendered.parts,
    guest,
    reply: rendered.text,
    body: rendered.body,
    message: null,
    exact: true,
  }
}

/**
 * The manual example for one resolved set of instructions. It depends on the resolved
 * choices alone, so two modes with the same instructions always share an example.
 */
export function manualExample(input: ManualExampleInput): ManualExample {
  const scenario = input.resolved.scope.scenario
  return isWrittenScenario(scenario)
    ? writtenExample(input, scenario)
    : ratingExample(input)
}
