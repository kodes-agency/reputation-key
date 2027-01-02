import { z } from 'zod/v4'
import { replyCommentProblem } from '../google-provider-control/reply-comment'
import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type ReplyScenario,
  type StarGroup,
  type WrittenScenario,
} from '../reply/reply-scenario-cases'
import { checkReplyText } from './reply-checks'
import { publicSignerText } from './scenario-part-policy'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from './reply-voice-language-groups'

export const RATING_GROUPS = ['stars_1_2', 'stars_3', 'stars_4_5'] as const
export const SPLIT_STARS = ['star_1', 'star_2', 'star_4', 'star_5'] as const
export const SCENARIO_LANGUAGES = ['all', ...BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS] as const
export const SCENARIO_MODES = ['close_match', 'refine', 'new_style'] as const

// The review each situation is shown for. A written case keeps the rating where its
// usual wording applies. A rating group shows its lowest or highest star.
const SAMPLE_RATING: Readonly<Record<ReplyScenario, number>> = {
  serious: 1,
  money: 5,
  complaint: 2,
  mixed: 3,
  praise_with_issue: 4,
  praise: 5,
  unclear: 3,
  stars_1_2: 1,
  stars_3: 3,
  stars_4_5: 5,
  star_1: 1,
  star_2: 2,
  star_4: 4,
  star_5: 5,
}

export function sampleRating(scenario: ReplyScenario): number {
  return SAMPLE_RATING[scenario]
}

export const SCENARIO_LANGUAGE_LABEL: Readonly<
  Record<(typeof SCENARIO_LANGUAGES)[number], string>
> = {
  all: 'All languages',
  'en-Latn': 'English',
  'es-Latn': 'Spanish',
  'bg-Cyrl': 'Bulgarian',
}

export const scenarioScopeSchema = z
  .strictObject({
    scenario: z.enum([...WRITTEN_SCENARIOS, ...RATING_GROUPS, ...SPLIT_STARS]),
    language: z.enum(SCENARIO_LANGUAGES),
    topic: z.enum(['base', ...SCENARIO_TOPICS]).default('base'),
  })
  .refine(
    (scope) => scope.topic === 'base' || isWrittenScenario(scope.scenario),
    'Only written reviews can have a topic.',
  )
export type ScenarioScope = z.infer<typeof scenarioScopeSchema>
export function scopeKey(scope: ScenarioScope): string {
  return [scope.scenario, scope.language, scope.topic].join('/')
}
export function isWrittenScenario(value: ReplyScenario): value is WrittenScenario {
  return WRITTEN_SCENARIOS.some((item) => item === value)
}

export const localDetailIdSchema = z.string().regex(/^new-[a-zA-Z0-9_-]{1,60}$/u)
const detailIdSchema = z.union([z.uuid(), localDetailIdSchema])
const omitPart = z.strictObject({ action: z.literal('omit') })
function part<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion('action', [
    omitPart,
    z.strictObject({ action: z.literal('use'), value }),
  ])
}

export const scenarioSettingsSchema = z
  .strictObject({
    mode: z.enum(SCENARIO_MODES),
    register: z.enum(['formal', 'neutral', 'conversational']),
    detail: z.enum(['specific', 'brief']),
    opening: z.enum(['regret', 'thanks', 'acknowledgement', 'neutral']),
    order: z.enum(['issue_first', 'praise_first']),
    length: z
      .strictObject({ min: z.int().positive(), max: z.int().positive() })
      .refine(
        (length) => length.min <= length.max,
        'The minimum cannot exceed the maximum.',
      ),
    variety: z.boolean(),
    emojiMode: z.enum(['positive', 'off']),
    useFirstName: z.boolean(),
    namePlacement: z.enum(['greeting', 'in_sentence']),
    greeting: part(z.enum(['hi', 'hello', 'dear'])),
    contact: part(detailIdSchema),
    closing: part(z.enum(['neutral', 'return'])),
    signature: part(detailIdSchema),
  })
  .partial()
export type ScenarioSettings = z.infer<typeof scenarioSettingsSchema>
export const scenarioFieldSchema = scenarioSettingsSchema.keyof()
export type ScenarioField = keyof ScenarioSettings
export type BodyStyle = Required<
  Pick<ScenarioSettings, 'register' | 'detail' | 'opening' | 'length' | 'variety'>
> & { order: NonNullable<ScenarioSettings['order']> | null }
export type ScenarioMode = NonNullable<ScenarioSettings['mode']>

export type ScenarioOptions = {
  registers: readonly BodyStyle['register'][]
  details: readonly BodyStyle['detail'][]
  openings: readonly BodyStyle['opening'][]
  orders: readonly NonNullable<BodyStyle['order']>[]
  length: BodyStyle['length']
  positive: boolean
  contactIfSet: boolean
  allowName: boolean
  allowCelebration: boolean
}
const anyRegister = ['neutral', 'formal', 'conversational'] as const
const issueFirst = ['issue_first'] as const
const specific = ['specific', 'brief'] as const
const defaults = {
  registers: anyRegister,
  details: specific,
  openings: ['regret', 'acknowledgement'],
  orders: issueFirst,
  length: { min: 15, max: 40 },
  positive: false,
  contactIfSet: true,
  allowName: true,
  allowCelebration: false,
} as const
const rating = {
  ...defaults,
  details: ['brief'],
  orders: [],
  length: { min: 1, max: 20 },
} as const
// The first option is the product default. The editor, resolver and server all use this table.
const OPTIONS: Record<WrittenScenario | StarGroup, ScenarioOptions> = {
  serious: {
    ...defaults,
    registers: ['formal', 'neutral'],
    details: ['brief'],
    openings: ['acknowledgement', 'regret'],
    allowName: false,
  },
  money: { ...defaults, registers: ['formal', 'neutral', 'conversational'] },
  complaint: { ...defaults, length: { min: 20, max: 45 } },
  mixed: {
    ...defaults,
    openings: ['acknowledgement', 'regret', 'thanks'],
    orders: ['issue_first', 'praise_first'],
    length: { min: 15, max: 45 },
    contactIfSet: false,
  },
  praise_with_issue: {
    ...defaults,
    openings: ['acknowledgement', 'thanks', 'regret'],
    orders: ['praise_first', 'issue_first'],
    positive: true,
    contactIfSet: false,
  },
  praise: {
    ...defaults,
    openings: ['thanks', 'acknowledgement', 'neutral'],
    orders: [],
    positive: true,
    allowCelebration: true,
    contactIfSet: false,
  },
  unclear: {
    ...defaults,
    registers: ['neutral', 'formal'],
    details: ['brief'],
    openings: ['neutral', 'acknowledgement'],
    orders: [],
    length: { min: 5, max: 25 },
    allowName: false,
    contactIfSet: false,
  },
  stars_1_2: { ...rating, openings: ['acknowledgement', 'regret'] },
  stars_3: { ...rating, openings: ['acknowledgement', 'thanks'], contactIfSet: false },
  stars_4_5: {
    ...rating,
    openings: ['thanks', 'acknowledgement'],
    positive: true,
    allowCelebration: true,
    contactIfSet: false,
  },
}
export function scenarioOptions(scenario: ReplyScenario): ScenarioOptions {
  if (scenario === 'star_1' || scenario === 'star_2') return OPTIONS.stars_1_2
  if (scenario === 'star_4' || scenario === 'star_5') return OPTIONS.stars_4_5
  return OPTIONS[scenario]
}

export function incompatibleOrder(
  opening: BodyStyle['opening'],
  order: BodyStyle['order'],
): boolean {
  return (
    (opening === 'thanks' && order === 'issue_first') ||
    (opening === 'regret' && order === 'praise_first')
  )
}

type InvalidSetting = (field: ScenarioField | 'topic', message: string) => void

function checkStyleSettings(
  s: ScenarioSettings,
  options: ScenarioOptions,
  fail: InvalidSetting,
) {
  if (s.register && !options.registers.includes(s.register))
    fail('register', 'Choose a compatible register.')
  if (s.detail && !options.details.includes(s.detail))
    fail('detail', 'Choose a compatible level of detail.')
  if (s.opening && !options.openings.includes(s.opening))
    fail('opening', 'Choose a compatible opening.')
  if (s.order && !options.orders.includes(s.order))
    fail('order', 'Choose a compatible order.')
  if (s.order && s.opening && incompatibleOrder(s.opening, s.order))
    fail('order', 'The opening and order conflict.')
  if (
    s.length &&
    (s.length.min < options.length.min || s.length.max > options.length.max)
  )
    fail('length', 'Choose a length within the range for this situation.')
}

function checkReplyParts(
  s: ScenarioSettings,
  options: ScenarioOptions,
  scenario: ReplyScenario,
  fail: InvalidSetting,
) {
  if (!options.allowName && s.useFirstName)
    fail('useFirstName', 'Leave customer names out of this reply.')
  if (!options.allowCelebration) {
    if (s.emojiMode === 'positive') fail('emojiMode', 'Leave emoji out of this reply.')
    if (s.namePlacement === 'in_sentence')
      fail('namePlacement', 'An in-sentence name needs a positive reply.')
  }
  if (
    s.closing?.action === 'use' &&
    s.closing.value === 'return' &&
    scenario !== 'praise'
  )
    fail('closing', 'Only written praise can invite another visit.')
}

export const scenarioRowSchema = z
  .strictObject({ ...scenarioScopeSchema.shape, settings: scenarioSettingsSchema })
  .superRefine(({ scenario, topic, settings }, ctx) => {
    const options = scenarioOptions(scenario)
    const fail: InvalidSetting = (field, message) => {
      ctx.addIssue({
        code: 'custom',
        path: field === 'topic' ? [field] : ['settings', field],
        message,
      })
    }
    if (topic !== 'base' && !isWrittenScenario(scenario))
      fail('topic', 'Only written reviews can have a topic.')
    checkStyleSettings(settings, options, fail)
    checkReplyParts(settings, options, scenario, fail)
  })
export type ScenarioRow = z.infer<typeof scenarioRowSchema>

const publicLine = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine(
      (text) =>
        !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}{}]/u.test(text) &&
        replyCommentProblem(text) === null &&
        checkReplyText({
          text,
          kind: 'final_reply',
          languageGroup: 'en-Latn',
          privacyMode: false,
          emojiAllowed: false,
        }).blocks.length === 0,
      'Enter a single public line without links, placeholders or emoji.',
    )
const phone = z
  .string()
  .regex(/^\+?[\d(][\d ().-]*\d$/u)
  .refine((value) => {
    const digits = value.replaceAll(/\D/gu, '').length
    return digits >= 7 && digits <= 15
  })
export const contactForm = publicLine(200).pipe(z.union([z.email(), phone]))
const signatory = publicLine(120).refine(publicSignerText, 'Enter a name, team or title.')
const signerForm = z
  .strictObject({
    name: signatory.optional(),
    title: signatory.optional(),
    team: signatory.optional(),
  })
  .refine(
    (form) => !!(form.name || form.title || form.team),
    'Add a name, team or title.',
  )
export type SignerForm = z.infer<typeof signerForm>

function variants<T extends z.ZodType>(schema: T) {
  return z
    .partialRecord(z.enum(SCENARIO_LANGUAGES), schema)
    .refine((forms) => Object.keys(forms).length > 0, 'Confirm at least one language.')
}
const label = publicLine(80)
export const detailValuesSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('contact'), label, forms: variants(contactForm) }),
  z.strictObject({ kind: z.literal('signer'), label, forms: variants(signerForm) }),
])
export type DetailValues = z.infer<typeof detailValuesSchema>
export const voiceDetailSchema = z.discriminatedUnion('kind', [
  detailValuesSchema.options[0].extend({
    id: detailIdSchema,
    revision: z.int().positive(),
  }),
  detailValuesSchema.options[1].extend({
    id: detailIdSchema,
    revision: z.int().positive(),
  }),
])
export type VoiceDetail = z.infer<typeof voiceDetailSchema>

export type ScenarioState = Readonly<{
  splitLow: boolean
  splitHigh: boolean
  rows: readonly ScenarioRow[]
  details: readonly VoiceDetail[]
}>
export const EMPTY_SCENARIO_STATE: ScenarioState = {
  splitLow: false,
  splitHigh: false,
  rows: [],
  details: [],
}
