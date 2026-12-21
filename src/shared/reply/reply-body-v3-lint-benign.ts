import type { WrittenScenario } from '#/shared/reply/reply-scenario-cases'
import { namesIn } from '#/shared/reply/reply-pest-control'
import {
  PEST_REPLY_SHAPE,
  PEST_THANKS_NAME,
  PEST_THANKS_SHAPE,
  replyShapeText,
  shapeDetailsReported,
} from '#/shared/reply/reply-pest-control-shape'
import {
  namesPestHarm,
  pestFamiliesOf,
  pestSuccessFamilies,
} from '#/shared/reply/reply-scenario-cues'

/*
 * Wording the older word lists read as a risk although it names none: bike work
 * ("the brake bleed"), laundry that comes back clean ("come back neatly folded")
 * and the guest's own effort to reach the business ("your frustration in trying
 * to reach us"). The v2 damaging-word and invitation checks, and the return-visit
 * check, run again with these spans masked: a finding counts only if it survives.
 * "Please try to reach us" and "we hope you come back" are never masked.
 */
export const BENIGN_SPANS: readonly RegExp[] = [
  /(?<![\p{L}])brakes?\s+bleed(?:s|ing)?(?![\p{L}])/giu,
  /(?<![\p{L}])bleed(?:ing)?\s+(?:(?:the|your|my|their|his|her)\s)?brakes(?![\p{L}])/giu,
  /(?<![\p{L}])(?:come|comes|came|coming)\s+back\s+(?:(?:neatly|nicely|perfectly|crisply|freshly|beautifully|always|still)\s)?(?:folded|pressed|clean|cleaner|fresh|fluffy|soft|spotless|ironed|washed|dried|crisp|starched)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:you|your)\s+(?:(?:had|have\shad|faced)\s)?(?:(?:repeated|many|several|earlier|recent)\s)?(?:trouble|difficulty|difficulties|frustration|struggle|attempts?|efforts?|calls?)\s+(?:(?:in|with|when)\s)?(?:(?:trying|attempting)\s)?to\s+reach\s+us(?![\p{L}])/giu,
  /(?<![\p{L}])(?:trouble|difficulty|difficulties|frustration)\s+you\s+(?:had|faced|describe|described|mention|mentioned)\s+(?:(?:in|with|when)\s)?(?:(?:trying|attempting)\s)?to\s+reach\s+us(?![\p{L}])/giu,
  /(?<![\p{L}])you\s+(?:tried|attempted)\s+(?:(?:repeatedly|several\stimes|twice)\s)?to\s+reach\s+us(?![\p{L}])/giu,
]

/** The text with every benign span replaced by a space. */
export function maskBenign(text: string): string {
  return BENIGN_SPANS.reduce((masked, span) => masked.replace(span, ' '), text)
}

/*
 * "Thank you for sharing how quickly we replaced your tube": in praise, a simple
 * past action right after the guest's own account of it repeats what the guest
 * said rather than reporting a new step. Only "we <verb>ed", at most two words
 * after "sharing that" or "sharing how"; never in privacy mode or another case.
 */
export const DESCRIBED_WORK =
  /(?:(?:thank\s+you|thanks)\s+for|appreciate(?:\syou)?)\s+(?:sharing|mentioning|telling\s+us|letting\s+us\s+know|noting|pointing\s+out)\s+(?:that|how)$/u
/** Words allowed between the guest's account and the action ("how quickly"). */
export const DESCRIBED_WORK_GAP = 2
const GAP_WORD = /^\p{L}+$/u
const GAP_BREAK = /^(?:but|and|then|so)$/u
export const SIMPLE_PAST_ACTION = /^we\s+\p{L}+ed$/u
export const DESCRIBED_WORK_CASES: ReadonlySet<WrittenScenario> = new Set([
  'praise',
  'praise_with_issue',
])

/** The text before an action ends with the guest's account and at most two plain words. */
function describedBefore(prefix: string): boolean {
  const words = prefix.trim().split(/\s+/u)
  for (let gap = 0; gap <= DESCRIBED_WORK_GAP && gap < words.length; gap += 1) {
    const skipped = words.slice(words.length - gap)
    if (skipped.some((word) => !GAP_WORD.test(word) || GAP_BREAK.test(word))) return false
    if (DESCRIBED_WORK.test(words.slice(0, words.length - gap).join(' '))) return true
  }
  return false
}

/** A match of the global `pattern` in the folded sentence that the guest did not describe. */
export function undescribedAction(pattern: RegExp, sentence: string): boolean {
  return [...sentence.matchAll(pattern)].some(
    (match) =>
      !SIMPLE_PAST_ACTION.test(match[0]) ||
      !describedBefore(sentence.slice(0, match.index)),
  )
}

/*
 * Car, home and device work: "we diagnosed the failed alternator" names no
 * health detail. Only these objects, and never in privacy mode, so "the
 * problem", "your condition" and "your diagnosis" stay refused.
 */
const MACHINES =
  'alternator|batterie|battery|starter|engine|transmission|brake|radiator|thermostat|leak|furnace|boiler|compressor|fuse|breaker|wiring|clutch|tire|axle|belt|hose|motor|router|modem|laptop|car|truck|vehicle|bike|heater|dishwasher|washer|dryer|fridge|refrigerator|oven'
export const MECHANICAL_DIAGNOSIS = new RegExp(
  `(?<![\\p{L}])diagnos(?:e|ed|es|ing)\\s+(?:the|a|an|your|its|their|that|this)\\s+(?:(?:failed|failing|faulty|bad|dead|broken|worn|leaking|loose|cracked|blown|stuck|old)\\s)?(?:${MACHINES})s?(?![\\p{L}])`,
  'giu',
)
/*
 * The mechanic's diagnosis as a noun ("Lorenzo’s careful diagnosis", "the
 * quick diagnosis"), never "your" or "my" diagnosis, which is the guest's own.
 * Masked only when the review names one of the machines.
 */
export const DIAGNOSIS_NOUN =
  /(?<![\p{L}])(?:[Tt]he|[Oo]ur|[Hh]is|[Hh]er|[Tt]heir|[Aa]n?|\p{Lu}\p{Ll}+['’]s)\s(?:(?:careful|prompt|quick|fast|accurate|thorough|honest|clear|expert|precise|correct|right)\s)?diagnos(?:is|es)(?![\p{L}])/gu
/** A review that names one of the machines. */
export const NAMES_MACHINE = new RegExp(
  `(?<![\\p{L}])(?:${MACHINES})s?(?![\\p{L}])`,
  'iu',
)

/*
 * "We diagnosed and completed the repair", in praise only, when the review
 * names one of the machines and neither text names a clinician, a clinic or a
 * body condition. The repair must end its sentence, or be followed only by
 * "with the (needed) part (on hand)": "the hernia repair", "the repair, and
 * your ACL is stable" and "the repair with the parts your hip needed" stay
 * refused.
 */
export const COMPLETED_REPAIR =
  /(?<![\p{L}])diagnos(?:e|ed|es|ing)\sand\s(?:complete|completed|finish|finished)\s(?:the|your)\srepairs?(?=[.!](?:\s|$)|,?\swith\sthe\s(?:needed\s)?parts?(?:\son\shand)?[.!](?:\s|$))/giu
const CLINICAL: readonly RegExp[] = [
  /(?<![\p{L}])(?:doctors?|docs?|dr|md|dds|dvm|rn|np|er|emt|paramedic\p{L}*|surgeon\p{L}*|surger\p{L}*|surgical|dentist\p{L}*|dental|hygienist\p{L}*|vets?|veterinar\p{L}*|clinic\p{L}*|nurs\p{L}*|midwi\p{L}*|therap\p{L}*|physio\p{L}*|patients?|hospital\p{L}*|medical|physician\p{L}*|chiropract\p{L}*|ortho\p{L}*|pediatric\p{L}*|audiolog\p{L}*|optometr\p{L}*|optician\p{L}*|podiatr\p{L}*|dermatolog\p{L}*|urgent\scare|animal\s(?:care|clinic|hospital))(?![\p{L}])/iu,
  /(?<![\p{L}])(?:pharmac\p{L}*|hospice|assisted\sliving|home\shealth|caregiv\p{L}*|oncolog\p{L}*|psychiatr\p{L}*|psycholog\p{L}*|counsel(?:or|ing|ling)s?|ob-?gyn|gyn\p{L}*|cardiolog\p{L}*|neurolog\p{L}*|rehab\p{L}*|radiolog\p{L}*|infusion)(?![\p{L}])/iu,
]
/** A body, an injury, a condition or a treatment: "torn ligament", "broke my wrist", "chemo". */
const BODY_CONDITION: readonly RegExp[] = [
  /(?<![\p{L}])(?:hernia|ligaments?|tendons?|wrists?|knees?|hips?|ankles?|shoulders?|tooth|teeth|molars?|torn|fractur\p{L}*|broke\smy|injur\p{L}*|cast|chemo\p{L}*|cancer|acl|surgery|brace|wounds?|pain\p{L}*|heal\p{L}*|recover\p{L}*|hearing|wheelchair|mobility|oxygen(?!\ssensors?)|cpap|insulin|dialysis|pacemaker|prosthe\p{L}*)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:diabet\p{L}*|epilep\p{L}*|seizures?|asthma\p{L}*|arthrit\p{L}*|ivf|fertil\p{L}*|sobri\p{L}*|sober|mri|x-rays?|meds|medication\p{L}*|prescription\p{L}*|dementia|alzheimer\p{L}*|autis\p{L}*|adhd|anxiety|depress(?:ion|ed)|ptsd|mental|cholesterol|kidneys?|liver|cardiac|stroke|disab\p{L}*|handicap\p{L}*|health\p{L}*)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:breathing|inhaler\p{L}*|nebuli\p{L}*|ventilator\p{L}*|stairlift\p{L}*|power\schair|postpartum|pregnan\p{L}*|breast|hiv|aids|chemo|blood\s(?:pressure|sugar|work|test)|heart\s(?:condition|attack|surgery|problems?)|lungs?)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:emergency\s(?:room|department|surgery|c-section)|in\slabou?r|went\sinto\slabou?r|labou?r\sand\sdelivery|radiation|transplant\p{L}*|biops\p{L}*|(?:ct|cat|pet)\sscans?|ultrasound\p{L}*|icu|nicu|newborn\p{L}*|ambulance\p{L}*|detox\p{L}*|methadone|aa\smeetings?|abortion\p{L}*|miscarr\p{L}*|tumou?rs?|leuk[ae]mia|lymphoma|apnea|bipap|glucose|deaf|infection\p{L}*|covid|flu|fever\p{L}*|colonoscop\p{L}*|mammogra\p{L}*|glaucoma|allerg\p{L}*|epipens?|c-section\p{L}*|vasectom\p{L}*|panic\sattacks?)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:paraly\p{L}*|rollators?|walkers?|crutch\p{L}*|hearing\said\p{L}*|lift\schairs?|lupus|parkinson\p{L}*|sclerosis|cystic|dialysis|oxygen\sconcentrators?|pacemakers?|stoma|ostom\p{L}*|catheter\p{L}*|feeding\stubes?|wound\svac)(?![\p{L}])/iu,
]
/** Multiple sclerosis, in capitals only: "Ms." is a title, "MS." ends a sentence. */
const MS = /(?<![\p{L}])MS(?![\p{L}])/u
export const CARE_RULES = {
  clinical: CLINICAL.map(String),
  body: BODY_CONDITION.map(String),
  ms: String(MS),
} as const

function namesCare(text: string): boolean {
  return [...CLINICAL, ...BODY_CONDITION, MS].some((pattern) => pattern.test(text))
}

export function maskCompletedRepair(body: string, reviewText: string): string {
  if (!NAMES_MACHINE.test(reviewText) || namesCare(body) || namesCare(reviewText))
    return body
  return body.replace(COMPLETED_REPAIR, ' ')
}

/**
 * The text with every car, home or device diagnosis replaced by a space, unless
 * the text or the review names care: "the leak in your CPAP hose" stays refused.
 */
export function maskMechanicalDiagnosis(text: string, reviewText: string): string {
  if (namesCare(text) || namesCare(reviewText)) return text
  const masked = text.replace(MECHANICAL_DIAGNOSIS, ' ')
  return NAMES_MACHINE.test(reviewText) ? masked.replace(DIAGNOSIS_NOUN, ' ') : masked
}

/*
 * The review's own words, hyphenated the way the reply writes them: "Friday-night"
 * for the review's "Friday night". The v2 invented-name check runs again with them
 * spaced: a finding counts only if it survives. A word the review lacks stays
 * refused. Digits stay a v2 rule: the shared leak scan refuses a code such as V3.
 */
export const HYPHENATED_WORDS =
  /(?<![\p{L}\p{N}-])(\p{Lu}\p{Ll}+)-(\p{L}+)(?![\p{L}\p{N}-])/gu
const REVIEW_TOKEN_BREAK = /[^\p{L}\p{N}]+/u

export function spaceReviewHyphens(body: string, review: string): string {
  const words = review
    .split(REVIEW_TOKEN_BREAK)
    .filter(Boolean)
    .map((word) => word.toLowerCase())
  const pairs = new Set(words.slice(1).map((word, index) => `${words[index]} ${word}`))
  return body.replace(HYPHENATED_WORDS, (whole, first: string, second: string) => {
    const pair = `${first} ${second}`
    return pairs.has(pair.toLowerCase()) ? pair : whole
  })
}

export const SENTENCE = /[^.!?;]+[.!?;]*/gu
export const REVIEW_SENTENCE_BREAK = /(?<=[.!?])\s+/u

/*
 * A pest-control business: "we're glad our team cleared out the roaches" names
 * its work. The v2 damaging-word check runs again with these nouns masked, in
 * praise only, and only when every reply sentence is the one fixed shape
 * (PEST_REPLY_SHAPE) or plain thanks (PEST_THANKS_SHAPE, or PEST_THANKS_NAME
 * with a name the review gives), and each pest the shape names is one the
 * review reports gone (see pestSuccessFamilies). Nothing is masked when the
 * reply names harm. Whole words: "insecticide" stays refused.
 */
export const PEST_NOUNS =
  /(?<![\p{L}\p{N}])(?:cockroach(?:es)?|roach(?:es)?|bed[\s-]?bugs?|bedbugs?|rats?|mouse|mice|rodents?|insects?|fleas?|cucarachas?|chinches?|ratas?|rat[oó]n|ratones|roedor(?:es)?|insectos?|pulgas?|(?:хлебарк|дървениц|плъх|мишк|гризач|насеком|бълх)\p{L}*)(?![\p{L}\p{N}])/giu
export const PEST_WORK_CASES: ReadonlySet<WrittenScenario> = new Set(['praise'])

/** Apply `mask` to each sentence of `text` that `keep` does not protect. */
function maskSentences(
  text: string,
  keep: (sentence: string) => boolean,
  mask: (sentence: string) => string,
): string {
  return text.replace(SENTENCE, (sentence) =>
    keep(sentence) ? sentence : mask(sentence),
  )
}

/** One reply sentence: thanks, or the shape naming only pests the review reports gone. */
function reportedPart(
  part: string,
  reported: ReadonlySet<string>,
  names: ReadonlySet<string>,
  review: string,
): boolean {
  if (PEST_THANKS_SHAPE.test(part)) return true
  const thanked = PEST_THANKS_NAME.exec(part)?.[1]
  if (thanked !== undefined) return names.has(thanked)
  if (!PEST_REPLY_SHAPE.test(part) || !shapeDetailsReported(part, review)) return false
  const named = pestFamiliesOf(part)
  return named.size > 0 && [...named].every((family) => reported.has(family))
}

export function maskPestWork(body: string, reviewText: string): string {
  const review = reviewText.split(REVIEW_SENTENCE_BREAK)
  // A question anywhere leaves the result open: "They got rid of the roaches?"
  if (namesPestHarm(body) || reviewText.includes('?')) return body
  const reported = pestSuccessFamilies(review)
  if (reported.size === 0) return body
  const names = new Set(review.flatMap((sentence) => [...namesIn(sentence)]))
  const parts = (body.match(SENTENCE) ?? [])
    .map((part) => replyShapeText(part))
    .filter((part) => part !== '')
  const lower = replyShapeText(reviewText)
  if (!parts.every((part) => reportedPart(part, reported, names, lower))) return body
  return maskSentences(
    body,
    (sentence) => !PEST_REPLY_SHAPE.test(replyShapeText(sentence)),
    (sentence) => sentence.replace(PEST_NOUNS, ' '),
  )
}

/*
 * The guest's own wish to return: "we're glad ... they're already excited to
 * come back". The v2 invitation check and the return-visit check run again with
 * the span masked, only in English praise outside privacy mode, and only when:
 * a review clause says the guest (I, we, the kids) wants to return, with no
 * negation, question or refusal; the span ends the reply's last sentence right
 * after "glad (that)" or ", and that"; that sentence opens with "we're glad";
 * every other sentence opens with thanks; and nothing in the reply looks
 * forward to the guest.
 */
export const RETURN_GLAD =
  /^\s*we(?:['’]re|\sare)\s(?:(?:so|really|very)\s)?(?:glad|happy|delighted|thrilled)(?![\p{L}])/iu
export const REPORTED_RETURN =
  /(?<=(?:glad|happy|delighted|thrilled)\s(?:that\s)?|,\sand\sthat\s)(?:they|you|he|she|the\skids|your\s(?:kids|children|son|daughter|family|group))(?:['’]re|['’]s|\s(?:are|were|is|was))\s(?:already\s)?(?:excited|eager|asking)\sto\scome\sback(?=[.!]?\s*$)/iu
/** Every sentence before the last opens with thanks. */
export const RETURN_THANKS = /^\s*(?:thank\syou|thanks|we\sappreciate)(?![\p{L}])/iu
export const RETURN_ASK =
  /(?<![\p{L}])(?:book\p{L}*|reserv\p{L}*|bring|any\s?time|next|stop\s(?:by|in)|drop\s(?:by|in)|see\syou|see\sthem|come\s(?:see|over)|join\sus|visit\p{L}*|soon|again|can['’]?t\swait|cannot\swait|come\sin|call\p{L}*|schedul\p{L}*|will|would|love|forward|ready|wait\p{L}*|save|keep|open|welcome|hope\p{L}*|host\p{L}*|invit\p{L}*|whenever|always|should|can|let['’]?s|swing|pop|count\son|await\p{L}*|miss\p{L}*|until|room\sfor|many\smore|round\stwo|tradition\p{L}*|to\shave|if|when|as\soften)(?![\p{L}])|['’](?:ll|d)(?![\p{L}])/iu
/** A review clause that names coming back, not returning a thing or going home... */
export const REVIEW_RETURN =
  /(?<![\p{L}])(?:(?:come|coming)\s(?:back|again)|(?:go|going|be)\s(?:back|again)(?!\s(?:to|home)(?![\p{L}]))|visit\sagain|return(?:ing)?(?!\s(?:the|my|it|this|that|a|an|his|her|our|their|them|some|to|home|everything|these|those|your|all|any|stuff|items?|things?)(?![\p{L}])))(?![\p{L}])/iu
/** ...right after the guest wanting or planning to, now: "my kids are already asking". */
export const REVIEW_WISH =
  /(?<![\p{L}])(?:i|we|the\skids|(?:my|our)\s(?:kids|children|son|daughter|family|boys|girls|group))(?:['’](?:m|re))?(?:\s(?:are|is|am|already|so|really|all|both|still|now|totally|just|very|super))*\s(?:wants?|wish(?:es)?|asking|excited|eager|wait|waiting|plan|plans|planning|definitely|hop(?:e|es|ing)|look(?:ing)?\sforward)(?![\p{L}])/iu
/** Any negation, doubt, condition or report in that sentence or a later one. */
export const REVIEW_RETURN_DENIED: readonly RegExp[] = [
  /(?<![\p{L}])(?:not|never|no|nobody|nothing|cannot|hardly|unlikely|doubt\p{L}*|twice|if|unless|only|who|before|whether)(?![\p{L}])|n['’]t(?![\p{L}])/iu,
  /(?<![\p{L}])(?:maybe|perhaps|probably|might|someday|could|moving|away|unfortunately|closed|closing|disagree\p{L}*|says|said|told|mistake|changed|refus\p{L}*|nope|nah|kidding|claim\p{L}*|yeah\sright)(?![\p{L}])/iu,
]
/** A condition after the return: "come back once they fix the AC", "when prices drop". */
export const REVIEW_RETURN_LATER =
  /(?<![\p{L}])(?:once|when|whenever|after|provided|assuming|as\ssoon\sas|as\slong\sas)(?![\p{L}])/iu
/**
 * Coming back for something else: "come back home", "to work", "for a refund",
 * "with a lawyer", "and complain", "to pick up the rest".
 */
const REVIEW_RETURN_ELSEWHERE =
  /^\s(?:home|to\s(?:work|life|my|our|your|his|her|their|pick|collect|get|complain)|for\s(?:a|my|our|the)\srefund|with\s(?:a|my|our)\s(?:lawyer|attorney)|and\s(?:complain|pick|collect|get))(?![\p{L}])/iu
/** The next sentence refuses: "My husband wants to come back. I refuse." */
const REVIEW_REFUSAL =
  /^\s*(?:no|nope|never|not|absolutely\snot|i\srefuse|i\swon['’]t|not\sa\schance|over\smy\sdead\sbody|ha+|we(?:['’]ll|\swill)\ssee)(?![\p{L}])/iu
/** What may stand between the wish and the return: "we hope we can come back", not "we hope Maria will". */
const WISH_GAP =
  /^(?:to|for|us|we|i|will|would|can|could|get|be|able|definitely|so|really|already|just|all|also|totally|both|that|ll|re|m)$/iu
/** Only after "asking" may "when" stand first in the gap. */
const ASKING = /asking$/iu
const WHEN = /^when$/iu
const CANT_WAIT = /(?:can['’]?t|cannot)\swait/giu
const REVIEW_CLAUSE_BREAK = /[,;:]|\s(?:but|though|although)\s/iu
/** Review sentences end at a stop or a new line. */
const REVIEW_LINE_BREAK = /(?<=[.!?])\s+|\n+/u
export const RETURN_REVIEW_RULES = {
  cantWait: String(CANT_WAIT),
  clauseBreak: String(REVIEW_CLAUSE_BREAK),
  lineBreak: String(REVIEW_LINE_BREAK),
  refusal: String(REVIEW_REFUSAL),
  later: String(REVIEW_RETURN_LATER),
  elsewhere: String(REVIEW_RETURN_ELSEWHERE),
  wishGap: String(WISH_GAP),
  askingWhen: `${String(ASKING)} ${String(WHEN)}`,
  rule: 'no-question-anywhere;next-sentence-refusal-denies;guest-subject-then-present-wish-then-only-gap-words-then-return;when-only-right-after-asking;not-returning-elsewhere;no-condition-after-return;no-negation-or-doubt-in-wish-sentence-or-later',
} as const

const deniesReturn = (sentence: string) =>
  REVIEW_RETURN_DENIED.some((pattern) => pattern.test(sentence))

/** The guest's last wish in a text: where it ends and its words. */
function lastWish(text: string): { end: number; words: string } | undefined {
  let found: { end: number; words: string } | undefined
  for (;;) {
    const from = found?.end ?? 0
    const wish = REVIEW_WISH.exec(text.slice(from))
    if (wish === null) return found
    found = { end: from + wish.index + wish[0].length, words: wish[0] }
  }
}

/** The guest's own wish leads straight into the return: only gap words between. */
function wishLeadsToReturn(before: string): boolean {
  const last = lastWish(before)
  if (last === undefined) return false
  const gap = before
    .slice(last.end)
    .split(/[\s'’]+/u)
    .filter((word) => word !== '')
  // "The kids are already asking when we can go again."
  const rest = ASKING.test(last.words) && WHEN.test(gap[0] ?? '') ? gap.slice(1) : gap
  return rest.every((word) => WISH_GAP.test(word))
}

/** A clause where the guest wishes to come back here, now, with no condition. */
function clauseWishesReturn(clause: string): boolean {
  const found = REVIEW_RETURN.exec(clause)
  if (found === null || found.index === 0) return false
  const after = clause.slice(found.index + found[0].length)
  return (
    wishLeadsToReturn(clause.slice(0, found.index)) &&
    !REVIEW_RETURN_ELSEWHERE.test(after) &&
    !REVIEW_RETURN_LATER.test(after)
  )
}

/** A review clause where the guest wishes to come back, with nothing after that denies it. */
function reviewWishesReturn(reviewText: string): boolean {
  if (reviewText.includes('?')) return false
  const sentences = reviewText.replace(CANT_WAIT, 'wait').split(REVIEW_LINE_BREAK)
  // Whether this sentence or any later one denies the return, read once from the end.
  const deniedFrom = sentences.reduceRight<boolean[]>(
    (later, sentence) => [deniesReturn(sentence) || (later[0] ?? false), ...later],
    [],
  )
  return sentences.some(
    (sentence, index) =>
      deniedFrom[index] !== true &&
      !REVIEW_REFUSAL.test(sentences[index + 1] ?? '') &&
      sentence.split(REVIEW_CLAUSE_BREAK).some(clauseWishesReturn),
  )
}

/*
 * Invitations the shared v2 list misses: "hurry back", "come on by", "see you
 * next quarter", "we look forward to your next visit". A v3 rule: the shared
 * list stays as it is.
 */
export const PLAIN_INVITATIONS: readonly RegExp[] = [
  /(?<![\p{L}])(?:hurry\sback|come\son\s(?:back|by|over|in)|do\s(?:return|come\sback|visit)|return\sto\sus|head\s(?:back\s|over\s)?(?:our\sway|to\sus|here)|get\sback\shere|catch\sy(?:ou|['’]?all)|see\sy['’]?all|see\syou\s(?:at\s)?(?:(?:your|our|the)\s)?next|look(?:ing)?\sforward\sto\s(?:(?:your|our|the)\s)?next)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:(?<!(?:was|were|is|are)\s(?:so\s|all\s|really\s)?(?:excited|eager|happy|thrilled)\sto\s)come\s(?:again|say|play|visit|see\sus)|come\s(?:round|through)\s(?:again|any\s?time|soon|sometime)|visit\s(?:us\s)?again|return\s(?:any\s?time|soon)|(?:until|till)\snext\stime|same\stime\snext|saved\syou\sa|mark\syour\scalendar|(?<!(?:for|you)\s(?:giving|gave|trying|tried)\s(?:us|them)\s)another\s(?:try|chance|visit|shot))(?![\p{L}])/iu,
  // "Your table awaits", "a warm welcome awaits you"; not "we await your call".
  /(?<![\p{L}])(?:awaits?\s(?:you(?![\p{L}'’])|your\s(?:return|next|visit|stay))|awaits(?=\s*[.!]|\s*$))/iu,
  // "Feel free to pop in", "swing by anytime"; not "the drop in quality".
  /(?<![\p{L}])(?:(?:please|free\sto|(?<!(?:decided|deciding|chose|choosing|able|took\sthe\stime)\s)to|do|just|can|and)\s(?:drop|pop|swing)\s(?:by|in)|(?:drop|pop|swing)\s(?:by|in)\s?(?:any\s?time|again|soon|next|whenever|sometime|[.!]|$))(?![\p{L}])/iu,
  // "We'd love to host you", "looking forward to hosting you"; not "a pleasure to host you".
  /(?<![\p{L}])(?:(?:love|like|forward|wait|hope|hoping)\sto\shost(?:ing)?|(?:['’]d|would|will|['’]ll)\s(?:be\s)?(?:happy|glad|delighted|thrilled|honou?red)\sto\shost|host\syou\s(?:again|next|soon|any))(?![\p{L}])/iu,
  // "You're always welcome here", "always welcome back"; not "we always welcome feedback".
  /(?<![\p{L}])(?:(?:you(?:['’]re|\sare|\swill\sbe|\sall\sare)|y['’]?all\sare)\salways\swelcome(?!\sto\s(?:reach|call|contact|email|message|talk|share))|always\swelcome\s(?:here|at|back|any\s?time))(?![\p{L}])/iu,
  /(?<![\p{L}])bring\s(?:the\s)?(?:kids|family|friends|everyone|them|him|her|gang|your\s\p{L}+)\s(?:by|in|back|along)(?![\p{L}])/iu,
  // "Our door is always open", "a seat for you", "we'd love to have you back".
  /(?<![\p{L}])(?:doors?\s(?:is|are)\s(?:always\s)?open|(?:always|saved|keep|kept|save)\s(?:be\s)?a\s(?:seat|place|table|spot|room)\sfor\syou|(?:seat|place|table|spot|room)\swaiting\sfor\syou|have\syou\s(?:back|again|over)(?!\s(?:on|to|up|underway)(?![\p{L}]))|(?:serve|serving|cook\sfor|cooking\sfor|see|seeing|host|hosting|welcome|welcoming|treat|treating)\syou\sagain|try\sus\sagain|give\sus\sa\stry|many\smore\s(?:visits|stays|meals|years|celebrations|parties|nights))(?![\p{L}])/iu,
  /(?<![\p{L}])(?:(?:book|reserve|schedule|plan)\syour\snext|next\stime\syou|(?:when|whenever|if|once|should)\syou\s(?:return|come\sback|visit|stop\sby|are\s(?:back|in\sthe\sarea|nearby|in\stown)|['’]re\s(?:back|in\sthe\sarea|nearby|in\stown))|until\swe\s(?:meet|see\syou)\sagain|see\syou\s(?:around|later|then|there|again))(?![\p{L}])/iu,
  /(?<![\p{L}])(?:come\s(?:celebrate|dine|eat|stay|play|relax|shop|party|train|swim|ride|bowl|hang\sout)\swith\sus|join\sus\s(?:for|at|on))(?![\p{L}])/iu,
]

export function maskReportedReturn(body: string, reviewText: string): string {
  if (!reviewWishesReturn(reviewText) || RETURN_ASK.test(body)) return body
  const parts = (body.match(SENTENCE) ?? []).filter((part) => part.trim() !== '')
  const final = parts.at(-1)
  if (final === undefined || !RETURN_GLAD.test(final)) return body
  if (!parts.slice(0, -1).every((part) => RETURN_THANKS.test(part))) return body
  const at = body.lastIndexOf(final)
  return (
    body.slice(0, at) +
    final.replace(REPORTED_RETURN, ' ') +
    body.slice(at + final.length)
  )
}
