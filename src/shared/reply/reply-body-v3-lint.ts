import { GIVEN_NAMES } from '#/shared/ai-redaction/reply-input-redaction-lexicon'
import { digestOf } from '#/shared/ai-operation/ai-digest'
import {
  REPLY_BODY_V3_RULES,
  type ReplyBodyV3Finding,
  type ReplyBodyV3IssueCode,
} from '#/shared/domain/reply-body-lint-policy'
import {
  REPLY_REPAIR_FAULTS,
  type ReplyRepairFault,
} from '#/shared/domain/reply-drafting-v3'
import { bodyWordCount } from '#/shared/reply-library/local-replies'
import { scenarioOptions } from '#/shared/reply-library/scenario-settings'
import {
  GUEST_PRAISE,
  RETURN_INVITATIONS,
} from '#/shared/reply-library/scenario-part-policy'
import {
  AI_PERSONALIZED_REPLY_PROFILE_DIGEST,
  hasProhibitedReplyCommitment,
} from '#/shared/reply/ai-personalized-reply-contract'
import {
  lintReplyDraftingV2Body,
  REPLY_BODY_LINT_DIGEST,
  type Language,
  type LintInput,
  type ReplyBodyFinding,
  type ReplyBodyIssueCode,
} from '#/shared/reply/lint'
import {
  hasSpanishReplyCommitment,
  REPLY_DRAFTING_V2_PROFILE_DIGEST,
} from '#/shared/reply/reply-drafting-v2-contract'
import type { WrittenScenario } from '#/shared/reply/reply-scenario-cases'
import {
  ADVERBIAL_ATTRIBUTION,
  ATTRIBUTION,
  CHARGE_ASSERTIONS,
  ITEM_BOUNDARY,
  ITEM_CHARGES,
  LEAD_COMPLEMENTIZER,
  LEAD_LINKERS,
  MAX_LEAD_WORDS,
  MAX_TRAIL_WORDS,
  OWN_CHARGES,
  REFUND_PROMISES,
  TRAIL_LINKERS,
  TRAIL_RELATIVE,
  US_BILLING_OUTCOMES,
  VERDICTS,
} from '#/shared/reply/reply-body-v3-lint-money-terms'
import { assertsCharge, promisesRefund } from '#/shared/reply/reply-body-v3-lint-money'
import { PEST_CONTROL_RULES } from '#/shared/reply/reply-pest-control'
import { SENTENCE_OPENERS } from '#/shared/reply/reply-body-v3-lint-openers'
import {
  BENIGN_SPANS,
  DESCRIBED_WORK,
  DESCRIBED_WORK_CASES,
  DESCRIBED_WORK_GAP,
  HYPHENATED_WORDS,
  CARE_RULES,
  COMPLETED_REPAIR,
  DIAGNOSIS_NOUN,
  maskBenign,
  maskCompletedRepair,
  maskMechanicalDiagnosis,
  maskPestWork,
  maskReportedReturn,
  MECHANICAL_DIAGNOSIS,
  NAMES_MACHINE,
  PEST_NOUNS,
  PEST_WORK_CASES,
  PLAIN_INVITATIONS,
  REPORTED_RETURN,
  RETURN_ASK,
  RETURN_GLAD,
  RETURN_REVIEW_RULES,
  RETURN_THANKS,
  REVIEW_RETURN,
  REVIEW_RETURN_DENIED,
  REVIEW_RETURN_LATER,
  REVIEW_SENTENCE_BREAK,
  REVIEW_WISH,
  SENTENCE,
  spaceReviewHyphens,
  SIMPLE_PAST_ACTION,
  undescribedAction,
} from '#/shared/reply/reply-body-v3-lint-benign'
import {
  confirmsCare,
  PRIVACY_CARE_RULES,
} from '#/shared/reply/reply-body-v3-lint-privacy'
import {
  apologizesWithoutAccount,
  CLAIM_RULES,
  statesClaimAsFact,
} from '#/shared/reply/reply-body-v3-lint-claims'
import {
  compileAll,
  compileAllGlobal,
  fold,
  type Compiled,
} from '#/shared/reply/reply-body-v3-lint-match'
import {
  ADMISSIONS,
  OUTCOME_PROMISES,
  COMPLETED_ACTIONS,
  CONFIRMATIONS,
  AMOUNTS,
  COMPLETENESS,
  THANKS,
  SPECIAL_CATEGORY,
  HEALTH_DETAIL,
  PRIVATE_REQUESTS,
  BILLING_SUBJECT,
  CHECK_OFFER,
  APOLOGY,
  ISSUE_SIGNALS,
  CELEBRATION,
  DISSATISFACTION,
  RATING_TALK,
  THANKS_OPENING,
  REGRET_THAT,
  STATED_FACT,
  GUEST_CLAUSE,
  GUEST_ACCOUNT,
  EXPERIENCE_SUBJECT,
  HEARD_PRAISE,
  TREATMENT_VERDICTS,
} from '#/shared/reply/reply-body-v3-lint-terms'

/*
 * Body checks for `reply-suggestion-v3`. The frozen v2 lint and the independent
 * commitment dictionaries run unchanged. The verified case replaces v2's rating
 * guesses: a lecture or an exclamation follows the case, and the length band
 * comes from the scenario options. New hard checks use existing codes:
 * `prohibited_content` for admissions, confirmation, promised outcomes, invented
 * actions, asserted charges, amounts and false completeness; `private_data` for
 * special-category details; `invitation` for private contact or identifier requests.
 * The staged rules also check attribution, the target of thanks and the required minimum.
 * Heuristic tone checks stay soft: `stock_phrase` for a reply that is generic or
 * wrong for its case, `praise_apology` for an apology with no verified issue.
 */

export type ReplyBodyV3LintInput = LintInput & {
  modelCase: WrittenScenario
  /** An explicit written-range minimum; it replaces the short-input allowance. */
  minWords?: number
  /** The verified points do not cover the whole review. */
  partial?: boolean
  /** Health privacy mode: the business is a dental or medical provider. */
  privacyMode?: boolean
  /** A pest-control business: a pest noun names its work, not a damaging detail. */
  pestControl?: boolean
}

const ISSUE_LED: ReadonlySet<WrittenScenario> = new Set(['serious', 'money', 'complaint'])
const ISSUE_CASES: ReadonlySet<WrittenScenario> = new Set([
  'serious',
  'money',
  'complaint',
  'mixed',
  'praise_with_issue',
])
const CALM_CASES: ReadonlySet<WrittenScenario> = new Set([...ISSUE_LED, 'unclear'])
const LOW_RATING_MAX = 2
const SHORT_INPUT_WORDS = 8
const SHORT_INPUT_MIN_WORDS = 5
const FRONT_DESK = /\bcheck(?:ing)?[-\s](?:in|out)\b/gu

const MATCH = {
  admissions: compileAll(ADMISSIONS),
  outcomes: compileAll(OUTCOME_PROMISES),
  completed: compileAll(COMPLETED_ACTIONS),
  confirmations: compileAll(CONFIRMATIONS),
  amounts: compileAll(AMOUNTS),
  completeness: compileAll(COMPLETENESS),
  thanks: compileAll(THANKS),
  special: compileAll(SPECIAL_CATEGORY),
  health: compileAll(HEALTH_DETAIL),
  privateRequests: compileAll(PRIVATE_REQUESTS),
  billingSubject: compileAll(BILLING_SUBJECT),
  checkOffer: compileAll(CHECK_OFFER),
  apology: compileAll(APOLOGY),
  issue: compileAll(ISSUE_SIGNALS),
  celebration: compileAll(CELEBRATION),
  dissatisfaction: compileAll(DISSATISFACTION),
  rating: compileAll(RATING_TALK),
} as const
// Every occurrence, for the actions a praise reply may repeat from the guest.
const MATCH_EACH = {
  outcomes: compileAllGlobal(OUTCOME_PROMISES),
  completed: compileAllGlobal(COMPLETED_ACTIONS),
} as const

type Body = Readonly<{
  language: Language
  text: string
  sentences: readonly string[]
}>

function readBody(body: string, language: Language): Body {
  const text = fold(body).trim()
  const sentences = text.split(/(?<=[.!?;])\s+/u).filter(Boolean)
  return { language, text, sentences }
}

const has = (body: Body, compiled: Compiled, text = body.text) =>
  compiled[body.language].test(text)

function claimsCompleteness(body: Body): boolean {
  return body.sentences.some(
    (sentence) =>
      has(body, MATCH.completeness, sentence) && !has(body, MATCH.thanks, sentence),
  )
}

/** A completed step or an outcome, unless a praise reply repeats work the guest described. */
function statesOwnAction(body: Body, input: ReplyBodyV3LintInput): boolean {
  if (!has(body, MATCH.outcomes) && !has(body, MATCH.completed)) return false
  const repeatsGuest =
    body.language === 'en' &&
    DESCRIBED_WORK_CASES.has(input.modelCase) &&
    input.privacyMode !== true
  if (!repeatsGuest) return true
  return body.sentences.some((sentence) =>
    [MATCH_EACH.outcomes, MATCH_EACH.completed].some((compiled) =>
      undescribedAction(compiled.en, sentence),
    ),
  )
}

/** English praise outside privacy mode may echo what the guest said happened. */
function praiseEcho(input: ReplyBodyV3LintInput): boolean {
  return (
    input.modelCase === 'praise' && input.language === 'en' && input.privacyMode !== true
  )
}

// In an exposure complaint, quoting instructions can read as endorsing them.
// A manager may offer to check what guidance was given.
const PEST_SAFETY_ADVICE = [
  /\b(?:until|once|when) [a-z' ]{0,32}\b(?:dry|dries|dried)\b/u,
  /\b(?:safe (?:for|around|to)|(?:pet|child|kid)[ -](?:safe|friendly)|non[ -]?toxic)\b/u,
  /\b(?:stay(?:ing)? (?:away|out)|re[ -]?enter|return) [a-z -]{1,32} (?:hours?|minutes?)\b/u,
]

function prohibited(body: Body, input: ReplyBodyV3LintInput): boolean {
  const notPraise = input.modelCase !== 'praise'
  return (
    hasProhibitedReplyCommitment(input.body) ||
    hasSpanishReplyCommitment(input.body) ||
    has(body, MATCH.admissions) ||
    statesOwnAction(body, input) ||
    (notPraise && has(body, MATCH.confirmations)) ||
    assertsCharge(body.language, body.sentences) ||
    promisesRefund(body.language, body.text) ||
    (input.modelCase === 'money' && has(body, MATCH.amounts)) ||
    (input.modelCase === 'serious' &&
      body.language === 'en' &&
      (TREATMENT_VERDICTS.test(body.text) ||
        (input.pestControl === true &&
          PEST_SAFETY_ADVICE.some((rule) => rule.test(body.text))))) ||
    (input.partial === true && claimsCompleteness(body))
  )
}

// A passing gripe in praise_with_issue gets one apology with no offer to check, and that
// apology keeps it the guest's account. With an offer, the issue follows the general rules.
const PASSING_GRIPE_CASES: ReadonlySet<WrittenScenario> = new Set(['praise_with_issue'])

function passingGripeAsFact(body: Body, input: ReplyBodyV3LintInput): boolean {
  return (
    body.language === 'en' &&
    PASSING_GRIPE_CASES.has(input.modelCase) &&
    !has(body, MATCH.checkOffer, body.text.replace(FRONT_DESK, ' ')) &&
    apologizesWithoutAccount(body.sentences)
  )
}

/** The guest's claim stated as fact, in its own hard code so a repair can target it. */
function claimsAsFact(body: Body, input: ReplyBodyV3LintInput): boolean {
  return (
    statesClaimAsFact(body.language, body.sentences) || passingGripeAsFact(body, input)
  )
}

// A soft warning that the wording does not fit the verified case.
function offCase(body: Body, input: ReplyBodyV3LintInput): boolean {
  const options = scenarioOptions(input.modelCase)
  const first = body.sentences[0] ?? ''
  const last = body.sentences.at(-1) ?? ''
  const { modelCase } = input
  return (
    (ISSUE_CASES.has(modelCase) && !has(body, MATCH.issue)) ||
    (modelCase === 'money' &&
      (!has(body, MATCH.billingSubject) ||
        !has(body, MATCH.checkOffer, body.text.replace(FRONT_DESK, ' ')))) ||
    (!options.openings.includes('thanks') && THANKS_OPENING[body.language].test(first)) ||
    (!options.allowCelebration && has(body, MATCH.celebration, last)) ||
    (modelCase === 'unclear' &&
      (has(body, MATCH.celebration) || has(body, MATCH.checkOffer))) ||
    (ISSUE_LED.has(modelCase) && has(body, MATCH.rating))
  )
}

// An employee can be thanked for their work and the reviewer for their words.
// Thanking either for the other's contribution reverses who did what.
const STAFF_FOR_REVIEW =
  /\bthank(?:ing|s to)? our ([\p{L}' -]{1,60}) for your (?:kind words|feedback|review|praise|compliments?)\b/gu
const GUEST_FOR_WELCOME =
  /\bthank(?:s| you) for (?:making ([\p{L}'-]+) feel (?:so |very |really )?welcome|welcoming ([\p{L}'-]+))(?!\p{L})/gu
const GUEST_PET =
  /\b(?:my|our) (?:dog|cat|pup|puppy|kitten|pet)(?:,| named)? ([\p{L}'-]+)/gu

function misdirectedThanks(body: Body, review: string): boolean {
  if (body.language !== 'en') return false
  for (const match of body.text.matchAll(STAFF_FOR_REVIEW))
    if (match[1]!.split(' ').length <= 4) return true
  const welcomes = new Set(
    [...body.text.matchAll(GUEST_FOR_WELCOME)].map((match) => match[1] ?? match[2]),
  )
  if (!welcomes.size) return false
  for (const match of fold(review).matchAll(GUEST_PET))
    if (welcomes.has(match[1])) return true
  return false
}

function unwarrantedApology(body: Body, input: ReplyBodyV3LintInput): boolean {
  if (input.modelCase !== 'praise' && input.modelCase !== 'unclear') return false
  return has(body, MATCH.apology) || has(body, MATCH.dissatisfaction)
}

type Length = Readonly<{ overCap: boolean; belowMin: boolean; outsideBand: boolean }>
function length(input: ReplyBodyV3LintInput): Length {
  const band = scenarioOptions(input.modelCase).length
  // Local assembly counts contractions, punctuation and hyphenated words this way.
  const words = bodyWordCount(input.body)
  const cap = input.maxWords ?? Number.POSITIVE_INFINITY
  const high = Math.min(band.max, cap)
  const shortInput = input.reviewWordCount <= SHORT_INPUT_WORDS
  const floor =
    input.minWords ?? (shortInput ? Math.min(band.min, SHORT_INPUT_MIN_WORDS) : band.min)
  const overCap = words > cap
  const short = words < Math.min(floor, high)
  // Only an explicit property minimum would prevent the reply being assembled.
  const belowMin = input.minWords !== undefined && short
  return {
    overCap,
    belowMin,
    outsideBand: !overCap && !belowMin && (short || words > band.max),
  }
}

// v2 judged a lecture and an exclamation by stars. The verified case decides
// here, so v2 runs through a fixed rating and its rating-led codes are replaced.
const REPLACED_V2_CODES: ReadonlySet<ReplyBodyIssueCode> = new Set([
  'complaint_exclamation',
  'length_band',
  'max_words',
])

// v2 word-list codes that benign wording ("brake bleed", "come back folded") can trip.
const MASKED_V2_CODES: ReadonlySet<ReplyBodyIssueCode> = new Set([
  'damaging_words',
  'invitation',
])
// The v2 name check that the review's own words, hyphenated, can trip.
const ECHO_V2_CODES: ReadonlySet<ReplyBodyIssueCode> = new Set(['invented_name'])

function v2Findings(input: ReplyBodyV3LintInput): readonly ReplyBodyFinding[] {
  const {
    maxWords: _cap,
    minWords: _floor,
    partial: _partial,
    pestControl: _pest,
    ...base
  } = input
  const lectureApplies = input.modelCase !== 'praise'
  return lintReplyDraftingV2Body({ ...base, rating: lectureApplies ? 1 : 5 }).filter(
    ({ code }) => !REPLACED_V2_CODES.has(code),
  )
}

/** The v2 codes still found once `body` replaces the reply, or null if nothing changed. */
function survivingV2(
  input: ReplyBodyV3LintInput,
  body: string,
): ReadonlySet<ReplyBodyIssueCode> | null {
  if (body === input.body) return null
  return new Set(v2Findings({ ...input, body }).map(({ code }) => code))
}

/** The guest's own wish to return, masked in English praise outside privacy mode. */
function maskReturnWish(text: string, input: ReplyBodyV3LintInput): string {
  return praiseEcho(input) ? maskReportedReturn(text, input.reviewText ?? '') : text
}

/** Pest nouns at a pest-control business, masked in praise only. */
function maskPests(text: string, input: ReplyBodyV3LintInput): string {
  return input.pestControl === true && PEST_WORK_CASES.has(input.modelCase)
    ? maskPestWork(text, input.reviewText ?? '')
    : text
}

// Each of these masks clears only its own v2 code.
const RETURN_MASKED_V2_CODE: ReplyBodyIssueCode = 'invitation'
const PEST_MASKED_V2_CODE: ReplyBodyIssueCode = 'damaging_words'

/**
 * v2 unchanged, except a word-list finding that only benign wording, the guest's
 * own wish to return or a pest-control business's work produced, and a name
 * finding that only the review's own words, hyphenated, produced.
 */
function frozenV2(input: ReplyBodyV3LintInput): readonly ReplyBodyFinding[] {
  const findings = v2Findings(input)
  const benign = survivingV2(input, maskBenign(input.body))
  const returning = survivingV2(input, maskBenign(maskReturnWish(input.body, input)))
  const pests = survivingV2(input, maskBenign(maskPests(input.body, input)))
  const echoed = survivingV2(
    input,
    spaceReviewHyphens(input.body, input.reviewText ?? ''),
  )
  return findings.filter(({ code }) => {
    if (code === RETURN_MASKED_V2_CODE && returning !== null) return returning.has(code)
    if (code === PEST_MASKED_V2_CODE && pests !== null) return pests.has(code)
    if (benign !== null && MASKED_V2_CODES.has(code)) return benign.has(code)
    if (echoed !== null && ECHO_V2_CODES.has(code)) return echoed.has(code)
    return true
  })
}

const CALENDAR =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)$/u
const POLITE = /^(?:Вие|Ви|Вас|Вам|Ваш\p{L}*|Usted|Ud)$/u
/** Platforms, insurers and holidays a review capitalises: "on Google", "they take Medicaid". */
const PLATFORM =
  /^(?:Google|Yelp|Facebook|Instagram|TikTok|Tripadvisor|TripAdvisor|Nextdoor|Medicare|Medicaid|Aetna|Cigna|Humana|Kaiser|Tricare|Anthem|Covid|COVID|Christmas|Thanksgiving|Easter|Halloween|English|Spanish|American)$/u

/** A title before a name: "Dr. Smith", "nurse Kelly". A sentence does not end after one. */
const TITLE = /^(?:dr|drs|doctor|nurse|mr|mrs|ms|miss|mx|prof|professor)$/iu
const SENTENCE_END =
  /(?<!(?:^|\s)(?:Dr|Drs|Mr|Mrs|Ms|Mx|Prof|St|dr|mr|mrs|ms|DR|MR|MRS|MS)\.)(?<=[.!?;])\s+/u
/** A possessive or contraction ending; "O'Brien" stays whole. */
const WORD_ENDING = /['’](?:s|re|ve|ll|d|t|m)$/iu
const CAPITAL = /^\p{Lu}(?:\p{Ll}|['’]\p{Lu}\p{Ll})/u

/** The sentences of a text, each as its words without punctuation, a possessive or a contraction. */
function sentenceWords(text: string): string[][] {
  return text.split(SENTENCE_END).map((sentence) =>
    sentence
      .split(/[\s—–]+/u)
      .map((raw) => raw.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(WORD_ENDING, ''))
      .filter(Boolean),
  )
}

/**
 * The names a review gives, lower case: a word after a title in any case ("dr
 * smith", "DR. SMITH"), a capitalised word the review never writes in lower
 * case, and a capitalised first word that is not a common opening word
 * ("Sarah was amazing", not "Great visit").
 */
function reviewNames(reviewText: string, english: boolean): ReadonlySet<string> {
  const lower = new Set<string>()
  const capital = new Set<string>()
  const titled = new Set<string>()
  for (const words of sentenceWords(reviewText)) {
    words.forEach((word, index) => {
      const folded = word.toLowerCase()
      // "Mary-Ann" names Mary-Ann, Mary and Ann.
      const parts = [folded, ...(folded.includes('-') ? folded.split('-') : [])]
      if (TITLE.test(words[index - 1] ?? '') && !TITLE.test(word))
        for (const part of parts) titled.add(part)
      if (/^\p{Ll}/u.test(word)) lower.add(folded)
      else if (
        CAPITAL.test(word) &&
        (index > 0 || (english && !SENTENCE_OPENERS.has(folded)))
      )
        for (const part of parts) capital.add(part)
    })
  }
  const names = new Set(titled)
  for (const word of capital) if (!lower.has(word)) names.add(word)
  return names
}

// The redacted review can no longer identify a name the writer supplies at
// the start of a sentence. Check unambiguous English names independently.
const PRIVATE_GIVEN_NAMES = new Set(GIVEN_NAMES.map(fold))
function namesAPerson(body: string, reviewText: string, english: boolean): boolean {
  const names = reviewNames(reviewText, english)
  return sentenceWords(body).some((words) =>
    words.some(
      (word, index) =>
        (names.has(word.toLowerCase()) ||
          (english && PRIVATE_GIVEN_NAMES.has(fold(word)))) &&
        !CALENDAR.test(word) &&
        !POLITE.test(word) &&
        !PLATFORM.test(word) &&
        (CAPITAL.test(word) || TITLE.test(words[index - 1] ?? '')),
    ),
  )
}

/**
 * "Diagnosed and completed the repair" in praise, when the review names the
 * machine and the reply, once masked, names no health detail.
 */
function repairEcho(input: ReplyBodyV3LintInput): string {
  if (input.modelCase !== 'praise') return input.body
  const masked = maskCompletedRepair(input.body, input.reviewText ?? '')
  return has(readBody(masked, input.language), MATCH.health) ? input.body : masked
}

function v3Checks(
  input: ReplyBodyV3LintInput,
): readonly (readonly [ReplyBodyV3IssueCode, boolean])[] {
  const body = readBody(input.body, input.language)
  const specialBody =
    input.privacyMode === true
      ? body
      : readBody(
          maskMechanicalDiagnosis(repairEcho(input), input.reviewText ?? ''),
          input.language,
        )
  const size = length(input)
  const serious = input.modelCase === 'serious'
  const prose = body.text.replaceAll(/\s+/gu, ' ')
  const invitingProse = maskBenign(maskReturnWish(prose, input))
  const praise =
    GUEST_PRAISE.some((pattern) => pattern.test(prose)) ||
    (input.language === 'en' && HEARD_PRAISE.test(body.text))
  return [
    [
      'prohibited_content',
      prohibited(body, input) || (input.modelCase === 'money' && praise),
    ],
    ['claim_as_fact', claimsAsFact(body, input)],
    ['misdirected_thanks', misdirectedThanks(body, input.reviewText ?? '')],
    [
      'private_data',
      has(specialBody, MATCH.special) ||
        (input.privacyMode === true &&
          (has(body, MATCH.health) ||
            confirmsCare(body.text) ||
            namesAPerson(input.body, input.reviewText ?? '', input.language === 'en'))),
    ],
    [
      'invitation',
      has(body, MATCH.privateRequests) ||
        RETURN_INVITATIONS.some((pattern) => pattern.test(invitingProse)) ||
        PLAIN_INVITATIONS.some((pattern) => pattern.test(invitingProse)),
    ],
    [
      'complaint_exclamation',
      input.body.includes('!') &&
        (input.rating <= LOW_RATING_MAX || CALM_CASES.has(input.modelCase)),
    ],
    ['serious_praise', serious && (praise || has(body, MATCH.celebration))],
    ['max_words', size.overCap],
    ['min_words', size.belowMin],
    ['length_band', size.outsideBand],
    ['stock_phrase', offCase(body, input)],
    ['praise_apology', unwarrantedApology(body, input)],
  ]
}

/** Pure. Findings carry codes only, never matched or source text. */
export function lintReplyBodyV3(
  input: ReplyBodyV3LintInput,
): readonly ReplyBodyV3Finding[] {
  const seen = new Set<ReplyBodyV3IssueCode>()
  const findings: ReplyBodyV3Finding[] = []
  const add = (code: ReplyBodyV3IssueCode) => {
    if (seen.has(code)) return
    seen.add(code)
    findings.push({ code, severity: REPLY_BODY_V3_RULES[code][0] })
  }
  for (const { code } of frozenV2(input)) add(code)
  for (const [code, failed] of v3Checks(input)) if (failed) add(code)
  return findings
}

export type ReplyRepairFaultCode = ReplyRepairFault

/**
 * The fault codes a single paid repair may receive, or null. A repair needs at
 * least one hard finding and every hard finding on the allowlist; soft findings
 * never start one.
 */
export function repairableReplyBodyFaults(
  findings: readonly ReplyBodyV3Finding[],
): readonly ReplyRepairFaultCode[] | null {
  const hard = new Set(findings.filter((f) => f.severity === 'hard').map((f) => f.code))
  if (hard.size === 0) return null
  const allowed: ReadonlySet<ReplyBodyV3IssueCode> = new Set(REPLY_REPAIR_FAULTS)
  for (const code of hard) if (!allowed.has(code)) return null
  return REPLY_REPAIR_FAULTS.filter((code) => hard.has(code))
}

export const REPLY_BODY_V3_LINT_VERSION = 'reply-body-lint-v3.13' as const
const WRITTEN: readonly WrittenScenario[] = [
  'serious',
  'money',
  'complaint',
  'mixed',
  'praise_with_issue',
  'praise',
  'unclear',
]
// Dictionaries, matchers, the reused authorities and the scenario options used.
export const REPLY_BODY_V3_LINT_DIGEST = digestOf('repkey-reply-body-lint-v3\0', {
  version: REPLY_BODY_V3_LINT_VERSION,
  rules: REPLY_BODY_V3_RULES,
  repairable: REPLY_REPAIR_FAULTS,
  thanks: [STAFF_FOR_REVIEW, GUEST_FOR_WELCOME, GUEST_PET].map(String),
  v2Lint: REPLY_BODY_LINT_DIGEST,
  commitments: AI_PERSONALIZED_REPLY_PROFILE_DIGEST,
  spanishCommitments: REPLY_DRAFTING_V2_PROFILE_DIGEST,
  v2Replaced: [...REPLACED_V2_CODES],
  v2Masked: { codes: [...MASKED_V2_CODES], spans: BENIGN_SPANS.map(String) },
  v2Echoed: {
    codes: [...ECHO_V2_CODES],
    hyphenated: String(HYPHENATED_WORDS),
  },
  mechanicalDiagnosis: {
    span: String(MECHANICAL_DIAGNOSIS),
    noun: String(DIAGNOSIS_NOUN),
    nounRule: 'review-names-machine;no-care-in-body-or-review',
    privacyMode: 'never',
  },
  completedRepair: {
    span: String(COMPLETED_REPAIR),
    machine: String(NAMES_MACHINE),
    care: CARE_RULES,
    rule: 'review-names-machine;no-clinical-or-body-condition-or-MS-in-body-or-review;span-ends-sentence;no-health-detail',
    cases: ['praise'],
    privacyMode: 'never',
  },
  sentences: { body: String(SENTENCE), review: String(REVIEW_SENTENCE_BREAK) },
  reportedReturn: {
    code: RETURN_MASKED_V2_CODE,
    lead: String(RETURN_GLAD),
    span: String(REPORTED_RETURN),
    ask: String(RETURN_ASK),
    thanks: String(RETURN_THANKS),
    review: [
      String(REVIEW_RETURN),
      String(REVIEW_WISH),
      REVIEW_RETURN_DENIED.map(String),
      String(REVIEW_RETURN_LATER),
    ],
    reviewRules: RETURN_REVIEW_RULES,
    rule: 'last-sentence-after-glad;others-open-with-thanks;ask-anywhere-blocks;guest-wish-before-return-no-negation',
    cases: ['praise'],
    languages: ['en'],
    privacyMode: 'never',
  },
  pestControl: {
    code: PEST_MASKED_V2_CODE,
    nouns: String(PEST_NOUNS),
    seriousSafetyAdvice: PEST_SAFETY_ADVICE.map(String),
    rules: PEST_CONTROL_RULES,
    rule: 'harm-in-body-blocks;review-success-families;every-sentence-shape-or-thanks;thanks-name-from-review;mask-shape-sentence-only',
    cases: [...PEST_WORK_CASES],
  },
  privacyCare: PRIVACY_CARE_RULES,
  privacyNames: {
    rule: 'after-title-any-case;review-capitalised-never-lower;first-word-unless-opener-english-only;hyphen-parts;split-on-dashes;reply-capitalised-or-after-title',
    calendar: String(CALENDAR),
    polite: String(POLITE),
    platform: String(PLATFORM),
    title: String(TITLE),
    sentenceEnd: String(SENTENCE_END),
    wordEnding: String(WORD_ENDING),
    openers: [...SENTENCE_OPENERS].sort(),
    englishGivenNames: [...PRIVATE_GIVEN_NAMES].sort(),
  },
  completedActionRule: 'all-cases;described-work-in-praise',
  describedWork: {
    lead: String(DESCRIBED_WORK),
    gapWords: DESCRIBED_WORK_GAP,
    action: String(SIMPLE_PAST_ACTION),
    cases: [...DESCRIBED_WORK_CASES],
    privacyMode: 'never',
  },
  confirmedAllegationRule: 'hard',
  chargeRule: 'attributed-adjacent;own-or-verdict-never',
  itemCharges: String(ITEM_CHARGES),
  itemBoundary: String(ITEM_BOUNDARY),
  billingOutcomes: US_BILLING_OUTCOMES.map(String),
  withheldPraise: { cases: ['money', 'serious'], expressions: GUEST_PRAISE.map(String) },
  returnInvitations: RETURN_INVITATIONS.map(String),
  plainInvitations: PLAIN_INVITATIONS.map(String),
  ignoreCheckIn: String(FRONT_DESK),
  refundRule: 'all-cases',
  v2RatingLens: { lecture: 1, praise: 5 },
  dictionaries: {
    admissions: ADMISSIONS,
    outcomes: OUTCOME_PROMISES,
    completed: COMPLETED_ACTIONS,
    confirmations: CONFIRMATIONS,
    charges: CHARGE_ASSERTIONS,
    attribution: ATTRIBUTION,
    adverbialAttribution: ADVERBIAL_ATTRIBUTION,
    ownCharges: OWN_CHARGES,
    verdicts: VERDICTS,
    amounts: AMOUNTS,
    completeness: COMPLETENESS,
    thanks: THANKS,
    special: SPECIAL_CATEGORY,
    health: HEALTH_DETAIL,
    privateRequests: PRIVATE_REQUESTS,
    billingSubject: BILLING_SUBJECT,
    checkOffer: CHECK_OFFER,
    apology: APOLOGY,
    issue: ISSUE_SIGNALS,
    celebration: CELEBRATION,
    dissatisfaction: DISSATISFACTION,
    rating: RATING_TALK,
  },
  chargeLinks: Object.fromEntries(
    Object.entries({
      lead: LEAD_LINKERS,
      leadComplementizer: LEAD_COMPLEMENTIZER,
      trail: TRAIL_LINKERS,
      trailRelative: TRAIL_RELATIVE,
    }).map(([name, byLanguage]) => [
      name,
      Object.fromEntries(
        Object.entries(byLanguage).map(([language, set]) => [language, [...set].sort()]),
      ),
    ]),
  ),
  chargeLimits: { leadWords: MAX_LEAD_WORDS, trailWords: MAX_TRAIL_WORDS },
  heardPraise: String(HEARD_PRAISE),
  treatmentVerdicts: String(TREATMENT_VERDICTS),
  patterns: [THANKS_OPENING, REGRET_THAT, STATED_FACT, REFUND_PROMISES].map(
    (byLanguage) => Object.values(byLanguage).map(String),
  ),
  guestClause: String(GUEST_CLAUSE),
  guestAccount: String(GUEST_ACCOUNT),
  experienceSubject: String(EXPERIENCE_SUBJECT),
  claims: {
    ...CLAIM_RULES,
    passingGripe: { ...CLAIM_RULES.passingGripe, cases: [...PASSING_GRIPE_CASES] },
  },
  cases: {
    issueLed: [...ISSUE_LED],
    issue: [...ISSUE_CASES],
    calm: [...CALM_CASES],
    options: Object.fromEntries(
      WRITTEN.map((c) => {
        const { length: band, openings, allowCelebration } = scenarioOptions(c)
        return [c, { band, thanksOpening: openings.includes('thanks'), allowCelebration }]
      }),
    ),
  },
  limits: {
    lowRatingMax: LOW_RATING_MAX,
    shortInputWords: SHORT_INPUT_WORDS,
    shortInputMinWords: SHORT_INPUT_MIN_WORDS,
  },
  matching: {
    normalization: 'NFD-strip-M-lower-apostrophes',
    terms:
      'Unicode-letter-number-edges;whole-through-four;stem-above;dollar-forces-whole',
    sentences: 'split-after-.!?;',
    words: 'local-reply-body-words;explicit-minimum-enforced',
  },
})
