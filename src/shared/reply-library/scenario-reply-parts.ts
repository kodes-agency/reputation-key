import type { WrittenScenario } from '../reply/reply-scenario-cases'
import { replyCommentProblem } from '../google-provider-control/reply-comment'
import { ratingOuterPhrases } from './local-replies'
import { expandReplyBody, type ReplyRotationChoices } from './render-reply'
import { checkReplyText } from './reply-checks'
import { BUILTIN_REPLY_VOICE, type ResolvedReplyVoice } from './reply-voice'
import { firstNameForGreeting } from './reviewer-first-name'
import {
  contactForm,
  isWrittenScenario,
  scenarioOptions,
  type SignerForm,
} from './scenario-settings'
import {
  GUEST_PRAISE,
  RETURN_INVITATIONS,
  publicSignerText,
  safeSignOff,
  unsafePartContent,
} from './scenario-part-policy'
import { writtenScenarioBand, type ResolvedScenarioVoice } from './scenario-voice'

export type ScenarioRenderInput = {
  illustration?: boolean
  resolved: ResolvedScenarioVoice
  voice: ResolvedReplyVoice
  propertyName: string
  reviewerDisplayName: string | null
  choices?: Partial<ReplyRotationChoices>
}

export type ScenarioParts = {
  greeting: string | null
  contact: string | null
  closing: string | null
  signature: string | null
  emoji: string | null
}

const ISSUE_CASES: ReadonlySet<WrittenScenario> = new Set<WrittenScenario>([
  'serious',
  'money',
  'complaint',
  'mixed',
])
const UNSAFE_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}{}]/u
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️)+$/u
// A return invitation or celebration, in any of the three reply languages.
const RETURN_OR_CELEBRATION = [
  ...RETURN_INVITATIONS,
  ...GUEST_PRAISE,
  /\b(?:again|return|see you|welcome you|welcome back)\b/iu,
  /\b(?:de nuevo|nuevamente|pr[oó]xim[ao]|volver|regres\w*|recibirle|verle)\b/iu,
  /(?:отново|следващ|пак|посрещнем)/iu,
  /!/u,
  /\p{Extended_Pictographic}/u,
]

function pick(values: readonly string[], index: number | undefined): string | null {
  if (values.length === 0) return null
  const integer = Number.isFinite(index) ? Math.trunc(index ?? 0) : 0
  return values[((integer % values.length) + values.length) % values.length] ?? null
}

function fill(template: string, variables: Readonly<Record<string, string>>): string {
  return template.replaceAll(/\{([a-z_]+)\}/gu, (token, name: string) =>
    Object.hasOwn(variables, name) ? variables[name]! : token,
  )
}

/** One public line that passed every reply check, or null when any part of it is unsafe. */
function checkedLine(text: string, input: ScenarioRenderInput): string | null {
  const line = text.trim()
  if (line.length === 0 || UNSAFE_CHARACTER.test(line)) return null
  if (replyCommentProblem(line) !== null) return null
  const { blocks } = checkReplyText({
    text: line,
    kind: 'final_reply',
    languageGroup: input.resolved.languageGroup,
    privacyMode: input.voice.privacyMode.value,
    emojiAllowed: false,
  })
  return blocks.length === 0 ? line : null
}

function quiet(
  line: string | null,
  resolved: ResolvedScenarioVoice,
  role: 'prose' | 'identity' = 'prose',
): string | null {
  if (line === null || resolved.allowCelebration) return line
  // A name such as Jean Back or Next Door Cafe is not an invitation.
  if (role === 'prose' && /\b(?:back|next)\b/iu.test(line)) return null
  return RETURN_OR_CELEBRATION.some((pattern) => pattern.test(line)) ? null : line
}

function checkedOptions(
  candidates: readonly string[],
  check: (text: string) => string | null,
): readonly string[] {
  const safe = candidates.map(check).filter((line): line is string => line !== null)
  return [...new Set(safe)]
}

/** A first name the reply may show, or null under privacy, a nameless case or an unsafe name. */
function safeFirstName(input: ScenarioRenderInput): string | null {
  const { resolved, voice } = input
  if (!resolved.useFirstName || voice.privacyMode.value) return null
  if (!scenarioOptions(resolved.scope.scenario).allowName) return null
  return firstNameForGreeting(input.reviewerDisplayName, resolved.languageGroup)
}

/** A first name for a reviewed named line in the body, under every condition B sets. */
export function inSentenceName(input: ScenarioRenderInput): string | null {
  const { resolved } = input
  if (resolved.namePlacement !== 'in_sentence') return null
  if (!resolved.positive || !resolved.allowCelebration) return null
  return safeFirstName(input)
}

function greetingPart(input: ScenarioRenderInput): string | null {
  const { resolved } = input
  if (resolved.greeting === null) return null
  const locale = input.voice.localized[resolved.languageGroup].greeting
  const name = resolved.namePlacement === 'greeting' ? safeFirstName(input) : null
  const named =
    name === null
      ? null
      : { hi: locale.positive, hello: locale.negative, dear: locale.formal }[
          resolved.greeting
        ]
  const greeting =
    named === null ? null : checkedLine(fill(named, { first_name: name! }), input)
  return quiet(greeting ?? checkedLine(locale.fallback, input), resolved)
}

/** A confirmed email address or phone number, never free text from a review. */
export function safeContact(value: string | null): string | null {
  const parsed = contactForm.safeParse(value)
  return parsed.success ? parsed.data : null
}

function contactOptions(input: ScenarioRenderInput): readonly string[] {
  const { resolved, voice } = input
  const contact = safeContact(resolved.contact)
  if (contact === null) return []
  const scenario = resolved.scope.scenario
  const invitations = voice.localized[resolved.languageGroup].contactSentences
  // The writer already offers to investigate. In the built-in set the
  // third invitation is self-contained and asks only for contact. Choose
  // it before committing the frame. Never rewrite a saved invitation.
  const issueInvitations =
    invitations.source === 'builtin' ? invitations.value.slice(2, 3) : invitations.value
  const sentences =
    isWrittenScenario(scenario) && ISSUE_CASES.has(scenario)
      ? issueInvitations
      : ratingOuterPhrases(resolved.languageGroup, resolved.rating, input.illustration)
          .invitations
  return checkedOptions(sentences, (sentence) =>
    sentence.split('{contact}').length === 2 &&
    !unsafePartContent(sentence) &&
    quiet(sentence, resolved)
      ? checkedLine(fill(sentence, { contact }), input)
      : null,
  )
}

function neutralClosings(input: ScenarioRenderInput): readonly string[] {
  // Reviewed built-in wording that names no visit, cause or return.
  const closings = BUILTIN_REPLY_VOICE.localized[input.resolved.languageGroup].closings
  return [closings.negative[0], closings.threeStar[2]].filter(
    (text): text is string => text !== undefined,
  )
}

function closingCandidates(input: ScenarioRenderInput): readonly string[] {
  const { resolved } = input
  const scenario = resolved.scope.scenario
  if (resolved.closing === null) return []
  if (!isWrittenScenario(scenario))
    return ratingOuterPhrases(resolved.languageGroup, resolved.rating, input.illustration)
      .closings
  const closings = input.voice.localized[resolved.languageGroup].closings
  const celebrating = scenario === 'praise' && resolved.allowCelebration
  if (resolved.closing === 'neutral') return neutralClosings(input)
  if (resolved.closing === 'return')
    return celebrating
      ? BUILTIN_REPLY_VOICE.localized[resolved.languageGroup].closings.positiveText
      : []
  if (celebrating) return closings.positiveText.value
  // Only a deliberately saved closing for this band; the built-in rotation stays out.
  const legacy = closings[writtenScenarioBand(scenario)]
  return legacy.source === 'builtin' ? [] : legacy.value
}

function closingOptions(input: ScenarioRenderInput): readonly string[] {
  const { resolved, voice } = input
  return checkedOptions(closingCandidates(input), (closing) => {
    const expanded = expandReplyBody({
      body: closing,
      languageGroup: resolved.languageGroup,
      voice,
    })
    return unsafePartContent(expanded)
      ? null
      : quiet(checkedLine(expanded, input), resolved)
  })
}

function emojiOptions(input: ScenarioRenderInput): readonly string[] {
  const { resolved, voice } = input
  if (
    resolved.emojiMode !== 'positive' ||
    !resolved.positive ||
    !resolved.allowCelebration
  )
    return []
  const safe = voice.emojiSet.value
    .map((emoji) => emoji.trim())
    .filter((emoji) => emoji.length <= 16 && EMOJI_ONLY.test(emoji))
  return [...new Set(safe)]
}

function signatory(value: string | undefined): string | null {
  const text = value?.trim() ?? ''
  return text.length > 0 && text.length <= 120 && publicSignerText(text) ? text : null
}

export function formSigner(form: SignerForm): string | null {
  const values = [form.name, form.title, form.team]
  const checked = values.map(signatory)
  // One unsafe element hides the whole signer: a partial name could mislead.
  if (checked.some((text, index) => text === null && values[index] !== undefined))
    return null
  const line = checked.filter((text): text is string => text !== null).join(', ')
  return line.length > 0 ? line : null
}

function signerLine(input: ScenarioRenderInput): string | null {
  const { resolved, voice } = input
  if (resolved.signer === null) return null
  if (resolved.signer !== 'team') {
    const name = formSigner(resolved.signer)
    return name ? quiet(checkedLine(name, input), resolved, 'identity') : null
  }
  const business = checkedLine(
    voice.businessNameShort.value?.trim() || input.propertyName,
    input,
  )
  if (business === null || unsafePartContent(business)) return null
  const signer = voice.localized[resolved.languageGroup].signer
  const template = resolved.positive ? signer.positive : signer.negativeFallback
  if (quiet(template, resolved) === null) return null
  return quiet(
    checkedLine(fill(template, { business_name: business }), input),
    resolved,
    'identity',
  )
}

const CASUAL_SIGN_OFFS = new Set([
  'Поздрави,',
  'Сърдечни поздрави,',
  'Un saludo afectuoso,',
])

function signOffOptions(input: ScenarioRenderInput): readonly string[] {
  const { resolved, voice } = input
  const selected =
    voice.localized[resolved.languageGroup].signOffWords[
      resolved.positive ? 'positive' : 'negative'
    ]
  const reviewed =
    BUILTIN_REPLY_VOICE.localized[resolved.languageGroup].signOffWords[
      resolved.positive ? 'positive' : 'negative'
    ]
  return checkedOptions(selected.value, (word) => {
    if (
      selected.source === 'builtin' &&
      resolved.style.register === 'formal' &&
      CASUAL_SIGN_OFFS.has(word.trim())
    )
      return null
    if (!isWrittenScenario(resolved.scope.scenario) && !reviewed.includes(word.trim()))
      return null
    return safeSignOff(word.trim()) ? quiet(checkedLine(word, input), resolved) : null
  })
}

/** Checked and deduplicated before reserving an index or rotating published use. */
export function scenarioPartOptions(input: ScenarioRenderInput) {
  const signer = signerLine(input)
  return {
    contactSentence: contactOptions(input),
    closing: closingOptions(input),
    signer,
    signOff: signer === null ? [] : signOffOptions(input),
    emoji: emojiOptions(input),
  }
}

export function buildScenarioParts(input: ScenarioRenderInput): ScenarioParts {
  const options = scenarioPartOptions(input)
  const signOff = pick(options.signOff, input.choices?.signOff)
  const { signer } = options
  return {
    greeting: greetingPart(input),
    contact: pick(options.contactSentence, input.choices?.contactSentence),
    closing: pick(options.closing, input.choices?.closing),
    signature: signer === null || signOff === null ? signer : `${signOff}\n${signer}`,
    emoji: pick(options.emoji, input.choices?.emoji),
  }
}
