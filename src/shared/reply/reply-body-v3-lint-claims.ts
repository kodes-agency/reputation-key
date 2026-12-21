import type { Language } from '#/shared/reply/lint'
import {
  CAUSED_BY_US,
  DETAIL_LEAD,
  DETAIL_END,
  DETAIL_VERDICT,
  COMPARED_AFTER,
  COMMITTED,
  SAY_ACCOUNT,
  OWN_EXPECTATION,
  SHORT_DETAIL,
  REPORTED_QUOTE,
  ATTRIBUTION_END,
  QUESTIONED_ITEM,
  SOFT_HEAD,
  FOLLOWING_CLAUSE,
  CLAIM_WORD,
  FELT_ACCOUNT,
  JUDGED_PROBLEM,
  NAMES_US,
  NATURE_CAUSED,
  OFFER_FAILURE,
  OFFER_HOW,
  OFFER_RELATIVE,
  OURS,
  OUR_PLACE,
  OUTSIDE_PLACE,
  OUTSIDE_STAFF,
  OUTSIDE_WHO,
  PARTY_WHO,
  PRONOUN_SUBJECT,
  REGRET_JUDGED,
  RESTATED_VERB,
  STAFF_HEAD,
  STAFF_SUBJECT,
  VERDICT_INTENSIFIER,
} from '#/shared/reply/reply-body-v3-lint-claim-words'
import {
  EXPERIENCE_SUBJECT,
  GUEST_ACCOUNT,
  GUEST_CLAUSE,
  REGRET_THAT,
  STATED_FACT,
} from '#/shared/reply/reply-body-v3-lint-terms'

// English regret that opens a clause: "sorry", "we regret", "we apologize (that)", "our apologies".
const REGRET_LEAD = /(?:sorry|regret|apologi[sz]e|apologies)\s(?:that\s)?/gu
// A word after the regret that does not start a stated claim: "sorry to hear",
// "sorry about the wait", "sorry if", "sorry this wasn't the evening you hoped for".
const SOFT_LEAD =
  /^(?:to|for|about|if|whether|you|we|i|it|this|that|everything|anything|and|but|again|as|so)(?![\p{L}])/u
// Nobody acting, or the guest not being told, stated after regret.
const NOBODY =
  /(?<![\p{L}])(?:nobody|no\s+one)(?![\p{L}])|(?<![\p{L}])for\s+not\s+\p{L}+ing(?![\p{L}])/u
const CONDITIONAL = /(?:^|\s)(?:if|whether)\s*$/u
// "as you describe" before the claim keeps the whole clause the guest's account, and anywhere
// after a list it covers the whole list, unlike a trailing "you describe".
const AS_YOU =
  /(?<![\p{L}])as\s+you\s+(?:describe|described|mention|mentioned|say|said|note|noted|report|reported)(?![\p{L}])/u
const INSTEAD_OF = /(?<![\p{L}])instead\s+of(?![\p{L}])/u
// "Why that fee was added" accepts the claim. "Why that was frustrating"
// acknowledges the guest's reaction, so a demonstrative needs a billing noun.
const WHY_CLAIM =
  /(?<![\p{L}])why\s(?=(?:the|our|your|nobody|no\s+one|(?:this|that|these|those)\s(?:charges?|payments?|fees?|bills?|invoices?|deposits?|refunds?|transactions?))(?![\p{L}]))/u
// A bare subject longer than this is not the subject of the stated verb.
const MAX_SUBJECT_WORDS = 6
// "Sorry about the trouble reaching us", "getting through on the phone", "getting a clear answer"
// or "booking online" states the trouble as fact, unless the guest's account follows.
const CONTACT_TROUBLE =
  /^(?:about|for)\s+the\s+(?:trouble|difficult(?:y|ies)|problems?|issues?|struggles?)\s+(?:(?:in|with)\s)?(?:reaching|contacting|calling|booking|scheduling|getting\s+through|getting\s+(?:a\s)?hold\s+of|getting\s+in\s+touch|getting\s+(?:(?:a|an|any)\s)?(?:(?:clear|straight|real|proper|timely|quick)\s)?(?:answers?|responses?|repl(?:y|ies)|call\s+back|callbacks?|updates?|information|help))(?![\p{L}])/u
// Other ways a reply credits the guest's account: "the charge you noticed", "mentioned in your review".
const GUEST_REPORT =
  /(?<![\p{L}])(?:you\s+(?:noticed|saw|see|raise|raised|write|wrote|point\s+out|pointed\s+out|tell\s+us|told\s+us)|(?:mentioned|described|reported|raised|noted)\s+in\s+your|according\s+to\s+you)(?![\p{L}])/u
// "Sorry to hear about the late start" or "to hear that the food was cold" is the guest's
// account. Only a verdict on one of our people stays a claim (staffVerdict). A word that also
// judges things ("harsh winter", "the lazy river") counts only after "was" or before "with you";
// "a rude surprise", "rudely awakened", "got impatient" and "dropped so abruptly" never count.
const HEARD_LEAD = /^to\shear\s(?:about\s|that\s|of\s)?/u
const PERSON_VERDICT =
  /(?<![\p{L}])(?:rude(?!\s(?:awakening|surprise|shock))|rudely(?!\s(?:awakened|awoken|woken))|curt|curtly|dismissive|dismissively|unfriendly|unprofessional|unprofessionally|inattentive|condescending|disrespectful|disrespectfully|incompetent|pushy|(?<!got\s)impatient|impatiently|harshly|(?<!dropped\s(?:so\s)?)abruptly|aggressively|carelessly|short\swith|(?:was|were|is|are|been|being|seemed|so|very|really|too|quite|extremely)\s(?:unhelpful|harsh|abrupt|aggressive|careless|sloppy|lazy)|(?:unhelpful|harsh|abrupt|aggressive|careless|sloppy|lazy)\s(?:with|to|toward|towards)\s(?:you|your|us))(?![\p{L}])(?!\s(?:other\s)?(?:guests?|customers?|patrons?|diners?|neighbou?rs?|passengers?|people|kids|children|crowd|group|part(?:y|ies))(?![\p{L}]))/gu
const PERSON_ONLY =
  /^(?:rude|rudely|curt|curtly|dismissive|dismissively|unprofessional|unprofessionally|condescending|disrespectful|disrespectfully|incompetent|short\swith)$/u
// Where one clause of what the guest told us ends.
const HEARD_BREAK =
  /,(?!\s*who\s)|;|\s(?:and|but|when|while|because|after|since|though|although|until|before)\s/u
// Where an apology's own item ends and the offer to check begins ("…, and we'd like to check").
const OFFER_CUT =
  /,?\s+(?:and|but)\s+(?:we|i|would)(?![\p{L}])|,\s+(?:we|i|would)(?![\p{L}])/u
// A second item after the guest's account: "…you describe, and that your slot was given away",
// "…you describe overnight and the thin walls", "…you describe as well as the cold food",
// "…you describe and also the cold food", "…, plus the noise".
const AND_ITEM =
  /,?\s+(?:and(?:\salso)?|as\s+well\s+as|plus|along\swith|not\sto\smention)\s+(?:(?:that|about|for|with)\s)?(?=(?:the|your|our)\s)/u
// Words allowed between the account and the second item ("you describe overnight and …").
const MAX_GAP_WORDS = 2
// A second item that names how the guest felt, not what happened. "The trouble with parking" is
// the guest's trouble; "the trouble reaching us" (CONTACT_TROUBLE) and "the difficulties with our
// office" (stored run 5, UG-09) stay claims.
const SECOND_SOFT =
  /^(?:the|your|our)\s+(?:frustration|disappointment|inconvenience|stress|worry|upset|hassle|impact|effect|toll|(?:trouble|difficulty|difficulties)(?!\s(?:(?:in|with)\s)?(?:reaching|contacting|calling|booking|scheduling|getting|our|your)(?![\p{L}])))(?![\p{L}])/u
// "Too" or a verdict on the manner in a relative clause judges: "the stylist who cut your hair
// too short", "the server who spoke rudely to you".
const RELATIVE_MANNER =
  /(?<![\p{L}])(?:who|which|that)\s[^.!?;]{0,40}?(?<![\p{L}])(?:too\s\p{L}|(?:rudely|curtly|dismissively|harshly|aggressively|carelessly|impatiently|abruptly|unprofessionally|condescendingly|sarcastically|angrily)(?![\p{L}]))/u
// A failure said anywhere in a relative clause, before the next punctuation: "who left your
// package out in the rain", "who rolled her eyes at you", "who brushed off your concerns", "who
// gave your table away", "the bill that included items you didn't order".
const CLAUSE_FAILURE =
  /(?<![\p{L}])(?:left\s[\p{L}'\s]{0,40}?(?<![\p{L}'])(?:behind|(?:out\s|outside\s)?in\sthe\srain|(?:out|outside)(?=$|\s(?:in|overnight|all|for)\s))|rolled\s[\p{L}'\s]{0,30}?(?<![\p{L}'])eyes|brushed\s[\p{L}'\s]{0,40}?(?<![\p{L}'])off|walked\sin\son|dinged|gave\s[\p{L}'\s]{0,40}?(?<![\p{L}'])away|overcharged|short-?changed|ignored|(?:you|we)\s(?:didn't|did\snot|never)\s(?:order|ordered|receive|received|request|requested|asked?\sfor|use|used|install|installed|authori[sz]e|authori[sz]ed|approve|approved|agree\sto|agreed\sto))(?![\p{L}])/u
// A clause that opens with its own subject ("that the charge is reversed", "which we'd like to
// check") names no failure of ours.
const CLAUSE_SUBJECT =
  /^(?:the|a|an|your|our|my|their|his|her|we|you|i|it|they|he|she|this|there|everything|nothing|all|no)(?![\p{L}])/u
// "the visibly shorter side", "was clearly uneven": an observation that judges what happened.
const OBSERVED =
  /(?<![\p{L}])(?:the|your|our|a|an|was|were|looked|seemed)\s+(?:visibly|clearly|obviously|noticeably|completely|totally)\s+\p{L}/u
// A comparison with what was expected: "the shorter party time" heading an offer item, or
// "longer than we promised" anywhere in it. "better" never counts, "a later time" is only a
// possibility and "in the colder months" inside an item names a season.
const COMPARED =
  /^(?:the|your|our)\s+(?:(?:much|far|even|way|slightly)\s)?(?:shorter|longer|later|colder|hotter|smaller|worse|louder|slower|noisier|dirtier|thinner|weaker)(?![\p{L}])|(?<![\p{L}])(?:shorter|longer|later|colder|hotter|smaller|worse|louder|slower|noisier|dirtier|thinner|weaker)\s+than(?![\p{L}])/u
// Where the next item of a list begins: at "as well as", at "and" or a comma before its own
// article ("the wait and the noise", "the wait, the noise"), and at any other comma in a list
// that closes with "and" or "or" ("the long wait, cold food and rude service"). "the wait and
// noise" stays one item, and so do "the hard, limited seating", which closes with no "and", and
// a relative clause after a comma ("…, which you describe"). "and", "and also", "plus", "along
// with" and "not to mention", with or without "about", "for" or "with", start an item before
// any determiner ("the wait and for the cold food", "the wait and those fries"); after a bare
// comma, "this" and "that" more often open a clause than an item.
const NEXT_ITEM =
  /,\s*(?:and\s)?(?=(?:the|your|our|a|an|any|those|these)\s)|,(?!\s*(?:who|which|that)\s)(?=.*?\s(?:and|or)\s)\s*(?:and\s)?|\s+as\s+well\s+as\s+|,?\s+(?:and(?:\salso)?|plus|along\swith|not\sto\smention)\s+(?:(?:about|for|with)\s)?(?=(?:the|your|our|a|an|any|those|these|this|that)\s)/u
// An apology's own list: "about the wait and the noise you mention", "the lack of explanation
// and the difficulty you describe" after "we regret", "both the wait and the noise".
const LIST_LEAD = /^(?:(?:about|for)\s+|(?=(?:both\s)?(?:the|your|our)\s))(?:both\s)?/u
// A clause right after the guest's account that restates the claim: "the cut you describe, which
// was much shorter", "…, which our kitchen sent out too early", "…, which should have come out
// hot", "…, as the food came out cold", "…, since the kitchen fell behind", "…, with the food
// coming out cold". A detail the account already covers stays allowed ("the mix-up you describe
// with your order, a club that came out as a wrap"; "the pants you describe as hemmed").
const RELATIVE_LEAD = /^,?\s*(?:which|that|who)\s+/u
// The subject of a relative clause, which may take up to MAX_AS_WORDS words before its verb
// ("which our kitchen sent out", "which we should have caught").
const RELATIVE_SUBJECT =
  /^(?:the|your|our|their|his|her|my|we|i|they|he|she|it|someone|somebody)(?![\p{L}])/u
const AS_SUBJECT =
  /^,?\s*(as|because|since|when|with)\s+(?:(the|your|our)|it|they|he|she|this|there)(?![\p{L}])/u
// Words after a subject that may come before its verb ("as the cold food came"). After "the",
// "your" or "our" the noun comes first, so "with the shared parking lot" has no verb.
const MAX_AS_WORDS = 3
// "with the food coming out cold": "with" takes its verb in -ing. A noun in -ing is no verb
// ("with the parking lot", "with the seating area").
const WITH_ING =
  /^(?!(?:parking|seating|wedding|booking|building|ceiling|morning|evening|lighting|bedding|heating|cleaning|clothing|plumbing|flooring|roofing|landscaping|catering|housekeeping|dining|meeting|setting|frosting|icing|dressing|pricing|billing|shipping|training|painting|during|including|something|anything|everything|nothing)(?![\p{L}]))\p{L}{2,}ing(?![\p{L}])/u
// "Since it was your birthday": the guest's own occasion after "was".
const OCCASION_COPULA = /^(?:was|were)\syour(?![\p{L}])/u
// Where a joined part starts after the guest's occasion ("…your anniversary because our kitchen
// fell behind"), and the subject of a stated fact in it.
const EFFECT_JOIN = /(?<![\p{L}])(?:and|because|after|since|when|while|but)\s/gu
const JOINED_SUBJECT = /^(?:the|your|our|their|his|her|my)(?![\p{L}])/u
// A relative clause up to the next punctuation, and one about a person ("who …").
const RELATIVE_CLAUSE = /(?<![\p{L}])(?:who|which|that)\s([^,.;!?]*)/gu
const WHO_CLAUSE = /(?<![\p{L}])who\s[^,.;!?]*/gu
// The guest's own visit, plans, expectations or occasion: "your evening", "a big night".
const GUEST_OCCASION =
  /^(?:visit|stay|experience|[\p{L}-]*day|[\p{L}-]*night|evening|morning|afternoon|weekend|trip|time|outing|occasion|celebration|anniversary|vacation|getaway|honeymoon|wedding|party|event|date|meal|dinner|lunch|breakfast|brunch|appointment|flight|plans?|expectations?|schedule)$/u
// A verb of how long something went on restates the claim: "which lasted most of your evening".
const DURATION_VERB = /^(?:lasted|stretched|dragged|went|continued|persisted)$/u
// After "was", only these words may come before the guest's visit or occasion ("wasn't up to
// your expectations", "was clearly an important night", "was meant to be a celebration"); any
// other word states what it was ("which was slow for your dinner").
const COPULA = /^(?:was|were|is|wasn't|weren't|isn't)$/u
const COPULA_GAP =
  /^(?:not|quite|clearly|obviously|certainly|truly|really|meant|supposed|to|be|such|up|exactly)$/u
// "fell short of what you expected": the guest's expectations as the object.
const WHAT_YOU_EXPECTED =
  /^what\syou\s(?:expected|hoped|wanted|were\s(?:hoping|expecting)|had\s(?:hoped|in\smind))(?![\p{L}])/u
// Words between the verb and the guest's visit, and before the occasion noun after "your" or
// "a"/"an": "which didn't live up to your expectations", "your travel day", "an already busy
// moving day".
const MAX_EFFECT_GAP = 4
const MAX_YOUR_WORDS = 2
const MAX_AN_WORDS = 3
// How far into a clause, in characters, the guest's own sense of the issue may start.
const MAX_FELT_LEAD = 30
// An apology that names something: "sorry about the parking", "we apologize for the wait".
const APOLOGY_ITEM =
  /(?<![\p{L}])(?:sorry|regret|apologi[sz]e|apologies)\s+(?:about\s|for\s)?(?=(?:the|your|our)\s)/gu
// An offer to check, look into, review or follow up on something. "Review" the noun ("thank you
// for your kind review") offers nothing.
const OFFER_LEAD =
  /(?<![\p{L}])(?:check|look\sinto|look\sat|follow\sup|(?<!(?:your|the|a|an|our|this|that|their|his|her|my)\s(?:[\p{L}\p{N}-]{1,30}\s|))review)\s(?:what\shappened\s)?(?:(?:with|to|on|about|into)\s)?/gu
// "We understand the brakes still squealed" accepts the claim as the business's own knowledge.
const UNDERSTAND_LEAD =
  /(?<![\p{L}])(?:we|i)\s+(?:understand|realize|realise|recognize|recognise)\s(?:that\s)?/gu
// What follows "we understand" without stating a claim: "how frustrating", "your frustration",
// "you were counting on", "this was not", "the importance of", or the guest's own effort
// ("getting the code was tricky", "finding the entrance took some effort").
const UNDERSTAND_SOFT =
  /^(?:(?!(?:no|some|any|every)thing)\p{L}+ing|how|why|what|when|where|if|whether|you|this|that|it|your\s+(?:frustration|disappointment|concern|concerns|point|feedback)|the\s+(?:frustration|disappointment|concern|importance|need|value))(?![\p{L}])/u
// A regular past-tense verb near the start of the clause ("squealed", "missed"); "speed" and "need" are not.
const PAST_VERB = /(?<![\p{L}])\p{L}{2,}(?<!e)ed(?![\p{L}])/u
// Something doing a problem: "we understand the truck blocking your driveway".
const PROBLEM_ING =
  /(?<![\p{L}])(?:blocking|leaking|ignoring|overcharging|damaging|scratching|breaking|losing|refusing|yelling|shouting|forgetting|failing|skipping|dripping|flickering|honking|idling|missing|rushing|delaying|cancell?ing)(?![\p{L}])/u

const guestExperiences: Partial<Record<Language, RegExp>> = {
  bg: GUEST_CLAUSE,
  en: GUEST_ACCOUNT,
}

/** "the coffee machine was out of order": a listed verb after a short, non-experience subject. */
function statedFact(clause: string, maxWords = Number.POSITIVE_INFINITY): boolean {
  if (GUEST_ACCOUNT.test(clause) || FELT_ACCOUNT.test(clause)) return false
  const fact = STATED_FACT.en.exec(clause)
  if (!fact) return false
  const subject = clause.slice(0, fact.index).trim()
  if (subject.split(/\s+/u).length > maxWords) return false
  return !EXPERIENCE_SUBJECT.test(subject)
}

/** "Sorry the coffee machine was out of order", in every language with a pattern. */
function regretsAsFact(language: Language, sentence: string): boolean {
  const lead = REGRET_THAT[language].exec(sentence)
  if (!lead) return false
  const clause = sentence.slice(lead.index + lead[0].length)
  if (guestExperiences[language]?.test(clause)) return false
  if (language === 'en' && FELT_ACCOUNT.test(clause)) return false
  const fact = STATED_FACT[language].exec(clause)
  if (!fact) return false
  if (language !== 'en') return true
  return !EXPERIENCE_SUBJECT.test(clause.slice(0, fact.index).trim())
}

/** The clause credits what it names to the guest's account. */
function guestReports(rest: string): boolean {
  return GUEST_ACCOUNT.test(rest) || GUEST_REPORT.test(rest)
}

/** The apology's own item, before any offer to check: "about the tight parking spaces". */
function apologyItem(rest: string): string {
  const cut = OFFER_CUT.exec(rest)
  return cut ? rest.slice(0, cut.index) : rest
}

type Span = Readonly<{ start: number; end: number }>

/** The first account ("you describe", "you noticed"), if any. */
function firstAccount(rest: string): Span | null {
  const spans = [GUEST_ACCOUNT.exec(rest), GUEST_REPORT.exec(rest)]
    .filter((match) => match !== null)
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
  return spans.reduce<Span | null>(
    (first, span) => (first === null || span.start < first.start ? span : first),
    null,
  )
}

/** An item naming how the guest felt or their visit, not what happened. */
function softItem(item: string): boolean {
  if (SECOND_SOFT.test(item)) return true
  const head = SOFT_HEAD.exec(item)
  return head !== null && EXPERIENCE_SUBJECT.test(head[1] ?? '')
}

const guestItem = (item: string) =>
  OWN_EXPECTATION.test(item) || QUESTIONED_ITEM.test(item)

/** One item states a detail outside its account (DETAIL_VERDICT, COMPARED_AFTER, SAY_ACCOUNT). */
function unattributedDetail(item: string): boolean {
  const account = firstAccount(item)
  if (account === null) return false
  const say = SAY_ACCOUNT.exec(item)
  const head = say && say.index < account.end ? item.slice(0, say.index) : ''
  if (DETAIL_VERDICT.test(head.split(NEXT_ITEM).at(-1) ?? '')) return true
  const after = item.slice(account.end)
  const compared = COMPARED_AFTER.exec(after)?.[0].length ?? 0
  const lead = compared > 0 ? compared : (DETAIL_LEAD.exec(after)?.[0].length ?? 0)
  const detail = after.slice(lead).split(DETAIL_END)[0]?.trim() ?? ''
  if (compared && REPORTED_QUOTE.test(detail)) return false
  if (lead === 0 || guestReports(detail) || OWN_EXPECTATION.test(detail)) return false
  return (compared > 0 ? COMMITTED : DETAIL_VERDICT).test(detail)
}

/** "…the calls you describe, and that your slot was given away": an unattributed second item. */
function secondItemClaim(rest: string): boolean {
  const account = firstAccount(rest)
  if (account === null) return false
  const after = rest.slice(account.end)
  const and = AND_ITEM.exec(after)
  if (!and) return false
  const gap = after.slice(0, and.index).trim()
  if (gap !== '' && gap.split(/\s+/u).length > MAX_GAP_WORDS) return false
  const item = apologyItem(after.slice(and.index + and[0].length))
  return !guestReports(item) && !softItem(item) && !guestItem(item.trim())
}

/** A verb matching `verb` among the words of `clause` from `from` on, at most MAX_AS_WORDS of them. */
function verbWithin(clause: string, from: number, verb: RegExp): boolean {
  return [...clause.matchAll(/\S+/gu)]
    .slice(from, from + MAX_AS_WORDS)
    .some((word) => verb.test(clause.slice(word.index)))
}

const isClaimWord = (word: string): boolean => CLAIM_WORD.test(word)

/**
 * "your evening", "your travel day", "an important night for you" or, after "a"/"an" and any verb
 * but "was", an occasion that ends the clause ("an already busy moving day"). `copula` is a "was"
 * verb ("since it was a big night for your family").
 */
function occasionObject(object: readonly string[], copula: boolean): boolean {
  const your = object[0] === 'your'
  const words = object.slice(1, 1 + (your ? MAX_YOUR_WORDS : MAX_AN_WORDS) + 1)
  const noun = words.findIndex((word) => GUEST_OCCASION.test(word))
  if (noun < 0 || words.slice(0, noun).some(isClaimWord)) return false
  if (your || copula) return true
  const tail = object.slice(noun + 2).join(' ')
  return tail === '' || tail === 'for you' || tail.startsWith('and ')
}

/**
 * After the account, a verb whose object is the guest's own visit, expectations or occasion
 * names the effect on the guest: "which cut into your evening", "which didn't live up to your
 * expectations", "which fell short of what you expected", "which added stress to an already busy
 * moving day", "as it was clearly an important night for you", "when it was meant to be a
 * celebration". Up to MAX_EFFECT_GAP words may come between, none a CLAIM_WORD ("which came out
 * cold for your dinner"), and a verb of how long it went on restates the claim ("which lasted
 * most of your evening").
 */
function guestEffect(clause: string): boolean {
  const [verb = '', ...rest] = (/^[^,.;!?]*/u.exec(clause)?.[0] ?? '')
    .trim()
    .split(/\s+/u)
  if (DURATION_VERB.test(verb)) return false
  const copula = COPULA.test(verb)
  const gapWord = (word: string): boolean =>
    copula ? COPULA_GAP.test(word) : !isClaimWord(word)
  return rest.slice(0, MAX_EFFECT_GAP + 1).some((word, at) => {
    if (!rest.slice(0, at).every(gapWord)) return false
    const object = rest.slice(at)
    if (word === 'what') return WHAT_YOU_EXPECTED.test(object.join(' '))
    return /^(?:your|a|an)$/u.test(word) && occasionObject(object, copula)
  })
}

/**
 * A clause from its verb on names the effect on the guest's own visit or occasion, or the
 * guest's own sense of the issue before any claim word ("which was louder than you'd like").
 */
function guestSide(verb: string): boolean {
  if (guestEffect(verb)) return true
  const felt = FELT_ACCOUNT.exec(verb)
  return (
    felt !== null &&
    felt.index <= MAX_FELT_LEAD &&
    !CLAIM_WORD.test(verb.slice(0, felt.index))
  )
}

// What a clause says from its verb on: a restated claim, the effect on the guest's own visit or
// occasion (guestSide, or "it was your birthday"), or neither.
type Restated = 'claim' | 'effect' | 'none'

/** The clause opens with a restated verb (`claim`), the guest's side of it (`effect`) or neither. */
function restatedVerb(clause: string, effects: boolean): Restated {
  if (!RESTATED_VERB.test(clause)) return OCCASION_COPULA.test(clause) ? 'effect' : 'none'
  return effects && guestSide(clause) ? 'effect' : 'claim'
}

/**
 * The first verb among the words of `clause` from `from` on restates the claim, unless `effects`
 * allows the guest's side of it (guestSide).
 */
function restatedWithin(clause: string, from: number, effects: boolean): Restated {
  for (const word of [...clause.matchAll(/\S+/gu)].slice(from, from + MAX_AS_WORDS)) {
    const found = restatedVerb(clause.slice(word.index), effects)
    if (found !== 'none') return found
  }
  return 'none'
}

/**
 * "…, which was cold" or, after a short subject, "…, which our kitchen sent out too early". The
 * effect on the guest's visit stays allowed after "which" and "that", not after "who": "the
 * server you mention, who ruined your evening" judges the server.
 */
function restatedRelative(clause: string, effects: boolean): Restated {
  const opening = restatedVerb(clause, effects)
  if (opening !== 'none') return opening
  return RELATIVE_SUBJECT.test(clause) ? restatedWithin(clause, 1, effects) : 'none'
}

/**
 * The effect on the guest's occasion shields only itself: "which ruined your anniversary because
 * our kitchen fell behind" and "since it was your birthday and our server forgot your cake" state
 * what happened after it. Each part after a joining word is checked again.
 */
function joinedClaim(clause: string): boolean {
  return [...clause.matchAll(EFFECT_JOIN)].some((join) => {
    const part = clause.slice(join.index + join[0].length)
    if (softItem(part)) return false
    return (
      restatedRelative(part, true) === 'claim' ||
      (JOINED_SUBJECT.test(part) && statedFact(part, MAX_SUBJECT_WORDS))
    )
  })
}

/** A restated claim, or the guest's side of it with a claim joined after it. */
function restates(found: Restated, clause: string): boolean {
  return found === 'claim' || (found === 'effect' && joinedClaim(clause))
}

/** "…, as the food came out cold", "…, since the kitchen fell behind", "…, with the food coming out cold". */
function restatedAs(after: string): boolean {
  const as = AS_SUBJECT.exec(after)
  if (!as) return false
  const clause = after.slice(as[0].length)
  // "when your evening was meant to be special" is about the guest's visit.
  if (EXPERIENCE_SUBJECT.test(/\S+/u.exec(clause)?.[0] ?? '')) return false
  const from = as[2] === undefined ? 0 : 1
  if (restates(restatedWithin(clause, from, true), clause)) return true
  if (as[1] !== 'with') return false
  // "with your flight leaving that morning" is the guest's own plan.
  if (as[2] === 'your' && !CLAIM_WORD.test(clause)) return false
  return verbWithin(clause, from, WITH_ING)
}

/** "Sorry about the cut you describe, which was much shorter": the claim restated after the account. */
function restatedClaim(rest: string): boolean {
  const item = apologyItem(rest)
  const account = firstAccount(item)
  if (account === null) return false
  const whole = item.slice(account.end)
  // "…you mention for one app order, with the second still showing" skips the short detail.
  const skip = restatedAs(whole) ? 0 : (SHORT_DETAIL.exec(whole)?.[0].length ?? 0)
  const after = whole.slice(skip)
  if (ATTRIBUTION_END.test(after) && !FOLLOWING_CLAUSE.test(after)) return false
  const relative = RELATIVE_LEAD.exec(after)
  if (!relative) return restatedAs(after)
  const clause = after.slice(relative[0].length)
  return restates(restatedRelative(clause, !relative[0].includes('who')), clause)
}

/** One relative clause, from its verb to the next punctuation, states a failure anywhere in it. */
function failingClause(clause: string): boolean {
  return !CLAUSE_SUBJECT.test(clause) && CLAUSE_FAILURE.test(clause)
}

// Where a clause ends for a cause after the weather: the next punctuation.
const CLAUSE_END = /[,.;:!?]/u

/** Drops what a clause says of the weather, a pest or the guest's own travel or third party. */
function withoutOutside(text: string): string {
  return text
    .replace(OUTSIDE_WHO, (clause: string, antecedent: string) => {
      const rest = clause.slice(antecedent.length)
      return NAMES_US.test(rest) || CAUSED_BY_US.test(rest) ? clause : antecedent
    })
    .replace(NATURE_CAUSED, (match: string, offset: number, whole: string) =>
      CAUSED_BY_US.test(whole.slice(offset + match.length).split(CLAUSE_END)[0] ?? '')
        ? match
        : '',
    )
}

/**
 * A relative clause that judges: "who was rude to you", "who yelled at you", "that never arrived",
 * "who left your package out in the rain". One the guest felt ("which you felt was too long") and
 * one about the guest's own party ("your son, who missed camp") stay their account.
 */
function judgedRelative(item: string): boolean {
  if (FELT_ACCOUNT.test(item)) return false
  const plain = withoutOutside(item.replace(PARTY_WHO, '$1')).replace(
    VERDICT_INTENSIFIER,
    '',
  )
  if (OFFER_RELATIVE.test(plain) || RELATIVE_MANNER.test(plain)) return true
  return [...plain.matchAll(RELATIVE_CLAUSE)].some((clause) =>
    failingClause(clause[1] ?? ''),
  )
}

/**
 * "Sorry about the server who was rude to you": a relative clause judges an item of the apology,
 * or an item states a detail outside its account ("the charge you mention for an unopened minibar").
 */
function judgedApologyItem(rest: string): boolean {
  const lead = LIST_LEAD.exec(rest)
  if (!lead) return false
  const item = apologyItem(rest.slice(lead[0].length))
  const parts = item.split(NEXT_ITEM)
  if (parts.some((part) => unattributedDetail(part.trim()))) return true
  if (guestReports(item)) return false
  return parts.some((part) => !softItem(part.trim()) && judgedRelative(part))
}

/** "Sorry about the wait and the noise you mention": one account covers only the item it follows. */
function sharedAccountClaim(rest: string): boolean {
  const lead = LIST_LEAD.exec(rest)
  if (!lead) return false
  const item = apologyItem(rest.slice(lead[0].length))
  const account = firstAccount(item)
  if (AS_YOU.test(item)) return false
  const parts = item
    .slice(0, account?.start)
    .split(NEXT_ITEM)
    .map((part) => part.trim())
    .filter((part) => part !== '')
  if (!account && !parts.some(guestItem)) return false
  const others = account ? parts.slice(0, -1) : parts
  return others.some((part) => part !== 'that' && !softItem(part) && !guestItem(part))
}

/** "the rude Uber driver", "your previous rude groomer": the person after the verdict is not ours. */
function outsideHead(before: string, after: string): boolean {
  const lead = /\S+\s$/u.exec(before)?.[0] ?? ''
  const found = OUTSIDE_STAFF.exec(`${lead}${after.trimStart()}`)
  return found !== null && found.index <= lead.length
}

/**
 * A verdict on one of our people in a clause of what the guest told us: "the rude server", "our
 * host was rude to you", "that she was curt". Impatient kids and a harsh winter judge none of us,
 * and neither does someone else's person (OUTSIDE_STAFF, OUTSIDE_PLACE) unless "our" says so.
 */
function staffVerdict(text: string): boolean {
  return text.split(HEARD_BREAK).some((part, at) => {
    const clause = part.trim()
    return [...clause.matchAll(PERSON_VERDICT)].some((verdict) => {
      const before = clause.slice(0, verdict.index)
      const after = clause.slice(verdict.index + verdict[0].length)
      const ours = OURS.test(before) || OUR_PLACE.test(after)
      if (!ours && (OUTSIDE_PLACE.test(before) || OUTSIDE_PLACE.test(after))) return false
      if (STAFF_SUBJECT.test(before) && (ours || !OUTSIDE_STAFF.test(before))) return true
      if (STAFF_HEAD.test(after) && (ours || !outsideHead(before, after))) return true
      return at === 0 && PERSON_ONLY.test(verdict[0]) && PRONOUN_SUBJECT.test(before)
    })
  })
}

/**
 * "Sorry to hear about the rude server", "to hear that our host was rude to you", "to hear about
 * the server who rolled her eyes at you": after "to hear" only a verdict on one of our people, or
 * a person's act that judges, is a claim.
 */
function heardClaim(rest: string): boolean {
  const lead = HEARD_LEAD.exec(rest)
  if (!lead) return false
  const clause = withoutOutside(
    apologyItem(rest.slice(lead[0].length)).replace(PARTY_WHO, '$1'),
  )
  if (guestReports(clause) || FELT_ACCOUNT.test(clause)) return false
  return (
    staffVerdict(clause) ||
    [...clause.matchAll(WHO_CLAUSE)].some((who) => judgedRelative(who[0]))
  )
}

/**
 * One English regret clause: a bare or "your" subject, nobody, or "A instead of B". `direct` is
 * true after "we regret", which takes the judged item with no "about" or "for".
 */
function regretClaim(rest: string, direct: boolean): boolean {
  const nobody = NOBODY.exec(rest)
  if (nobody) {
    const before = rest.slice(0, nobody.index)
    const covered = AS_YOU.test(before) || GUEST_ACCOUNT.test(rest.slice(nobody.index))
    if (!covered && !CONDITIONAL.test(before)) return true
  }
  if (INSTEAD_OF.test(rest) && !GUEST_ACCOUNT.test(rest)) return true
  if (
    (CONTACT_TROUBLE.test(rest) ||
      (direct ? REGRET_JUDGED : JUDGED_PROBLEM).test(rest)) &&
    !guestReports(apologyItem(rest))
  )
    return true
  if (
    heardClaim(rest) ||
    secondItemClaim(rest) ||
    restatedClaim(rest) ||
    sharedAccountClaim(rest) ||
    judgedApologyItem(rest)
  )
    return true
  return !SOFT_LEAD.test(rest) && statedFact(rest, MAX_SUBJECT_WORDS)
}

/** "check why the notes weren't followed", "why no one could explain". */
function whyClaim(sentence: string): boolean {
  const why = WHY_CLAIM.exec(sentence)
  if (!why) return false
  const clause = sentence.slice(why.index + why[0].length)
  if (GUEST_ACCOUNT.test(clause)) return false
  return (
    /^(?:nobody|no\s+one)(?![\p{L}])/u.test(clause) ||
    statedFact(clause, MAX_SUBJECT_WORDS)
  )
}

/** "We understand the bar tape was missed", "we realize no one called". */
function understandClaim(rest: string): boolean {
  if (UNDERSTAND_SOFT.test(rest) || GUEST_ACCOUNT.test(rest)) return false
  const opening = rest
    .split(/\s+/u)
    .slice(0, MAX_SUBJECT_WORDS + 2)
    .join(' ')
  return (
    NOBODY.test(opening) ||
    PAST_VERB.test(opening) ||
    PROBLEM_ING.test(opening) ||
    statedFact(rest, MAX_SUBJECT_WORDS)
  )
}

/** An offer item that judges what happened: "the missing notice", "the server who was rude". */
function judgedOfferItem(item: string): boolean {
  if (unattributedDetail(item)) return true
  if (guestReports(item) || FELT_ACCOUNT.test(item)) return false
  const plain = item.replace(VERDICT_INTENSIFIER, '')
  return (
    OFFER_FAILURE.test(plain) ||
    OBSERVED.test(plain) ||
    COMPARED.test(plain) ||
    OFFER_HOW.test(plain) ||
    judgedRelative(plain)
  )
}

/** "check what happened with your unanswered emails": an item of the offer states the claim. */
function offerClaim(sentence: string): boolean {
  for (const lead of sentence.matchAll(OFFER_LEAD)) {
    const offer = apologyItem(sentence.slice(lead.index + lead[0].length))
    if (offer.split(NEXT_ITEM).some((item) => judgedOfferItem(item.trim()))) return true
  }
  return false
}

function englishClaim(sentence: string): boolean {
  for (const lead of sentence.matchAll(UNDERSTAND_LEAD)) {
    if (understandClaim(sentence.slice(lead.index + lead[0].length))) return true
  }
  for (const lead of sentence.matchAll(REGRET_LEAD)) {
    const rest = sentence.slice(lead.index + lead[0].length)
    if (regretClaim(rest, lead[0] === 'regret ')) return true
  }
  return whyClaim(sentence) || offerClaim(sentence)
}

/** The body states the guest's claim as fact in its regret or its offer to check. */
export function statesClaimAsFact(
  language: Language,
  sentences: readonly string[],
): boolean {
  return sentences.some(
    (sentence) =>
      regretsAsFact(language, sentence) || (language === 'en' && englishClaim(sentence)),
  )
}

/**
 * An apology for an item with no account in its sentence ("Sorry about the parking."). A passing
 * gripe in praise_with_issue must stay the guest's account, as in "the parking you mention" or
 * "the wait felt long to you".
 */
export function apologizesWithoutAccount(sentences: readonly string[]): boolean {
  return sentences.some(
    (sentence) =>
      !guestReports(sentence) &&
      !FELT_ACCOUNT.test(sentence) &&
      [...sentence.matchAll(APOLOGY_ITEM)].some(
        (lead) => !softItem(sentence.slice(lead.index + lead[0].length)),
      ),
  )
}

/** Every claims rule, for the v3 lint digest; the lint adds the passing-gripe cases. */
export const CLAIM_RULES = {
  regretLead: String(REGRET_LEAD),
  softLead: String(SOFT_LEAD),
  nobody: String(NOBODY),
  conditional: String(CONDITIONAL),
  asYou: String(AS_YOU),
  insteadOf: String(INSTEAD_OF),
  why: String(WHY_CLAIM),
  understandLead: String(UNDERSTAND_LEAD),
  understandSoft: String(UNDERSTAND_SOFT),
  pastVerb: String(PAST_VERB),
  contactTrouble: String(CONTACT_TROUBLE),
  judgedProblem: String(JUDGED_PROBLEM),
  regretJudged: String(REGRET_JUDGED),
  heard: {
    lead: String(HEARD_LEAD),
    personVerdict: String(PERSON_VERDICT),
    staffHead: String(STAFF_HEAD),
    staffSubject: String(STAFF_SUBJECT),
    pronounSubject: String(PRONOUN_SUBJECT),
    personOnly: String(PERSON_ONLY),
    clauseBreak: String(HEARD_BREAK),
    who: String(WHO_CLAUSE),
    rule: 'heard-is-account;claim-only-staff-verdict-per-clause-or-judging-who-clause;pronoun-only-opening-clause-with-person-verdict;no-account-or-felt',
    outside: {
      staff: String(OUTSIDE_STAFF),
      place: String(OUTSIDE_PLACE),
      ours: String(OURS),
      ourPlace: String(OUR_PLACE),
      rule: 'outside-place-in-clause-not-ours;outside-staff-in-subject-or-at-head-after-verdict;our-before-verdict-or-our-place-after-keeps-ours',
    },
  },
  partyWho: String(PARTY_WHO),
  outsideClause: {
    who: String(OUTSIDE_WHO),
    caused: String(NATURE_CAUSED),
    namesUs: String(NAMES_US),
    causedByUs: String(CAUSED_BY_US),
    clauseEnd: String(CLAUSE_END),
    rule: 'relative-and-heard-who;drop-clause-to-punctuation-and-but-unless-names-us-or-a-cause-of-ours;nature-needs-act-on-object;drop-nature-caused-span-unless-a-cause-of-ours-follows-before-punctuation',
  },
  guestReport: String(GUEST_REPORT),
  maxSubjectWords: MAX_SUBJECT_WORDS,
  offerCut: String(OFFER_CUT),
  secondItem: {
    and: String(AND_ITEM),
    gapWords: MAX_GAP_WORDS,
    soft: String(SECOND_SOFT),
  },
  problemIng: String(PROBLEM_ING),
  offerLead: String(OFFER_LEAD),
  offerFailure: String(OFFER_FAILURE),
  offerRelative: String(OFFER_RELATIVE),
  offerHow: String(OFFER_HOW),
  verdictIntensifier: String(VERDICT_INTENSIFIER),
  relativeManner: String(RELATIVE_MANNER),
  relativeClause: {
    clause: String(RELATIVE_CLAUSE),
    failure: String(CLAUSE_FAILURE),
    subject: String(CLAUSE_SUBJECT),
    rule: 'to-next-punctuation;subject-led-skipped;failure-anywhere',
  },
  apologyRelative: 'list-lead;split-next-item;not-soft;no-account;not-felt',
  observed: String(OBSERVED),
  compared: String(COMPARED),
  nextItem: String(NEXT_ITEM),
  listLead: String(LIST_LEAD),
  listAccountCoversAll: 'as-you-anywhere-in-item',
  detail: {
    ownExpectation: String(OWN_EXPECTATION),
    quoteInReview: String(REPORTED_QUOTE),
    attributionEnd: String(ATTRIBUTION_END),
    questionedItem: String(QUESTIONED_ITEM),
    followingClause: String(FOLLOWING_CLAUSE),
    lead: String(DETAIL_LEAD),
    end: String(DETAIL_END),
    verdict: String(DETAIL_VERDICT),
    compared: String(COMPARED_AFTER),
    committed: String(COMMITTED),
    say: String(SAY_ACCOUNT),
    shortDetail: String(SHORT_DETAIL),
    rule: 'per-item-of-apology-and-offer;verdict-in-detail-after-account-unless-own-account;comparison-after-account-with-our-commitment-unless-own-account;verdict-on-head-before-you-say;short-detail-skipped-before-restated-clause;own-expectation-item-is-account',
  },
  softHead: String(SOFT_HEAD),
  restatedClause: {
    relative: String(RELATIVE_LEAD),
    relativeSubject: String(RELATIVE_SUBJECT),
    asSubject: String(AS_SUBJECT),
    asWords: MAX_AS_WORDS,
    withIng: String(WITH_ING),
    verb: String(RESTATED_VERB),
    guestEffect: {
      occasion: String(GUEST_OCCASION),
      durationVerb: String(DURATION_VERB),
      copula: String(COPULA),
      copulaGap: String(COPULA_GAP),
      expected: String(WHAT_YOU_EXPECTED),
      gapWords: MAX_EFFECT_GAP,
      yourWords: MAX_YOUR_WORDS,
      anWords: MAX_AN_WORDS,
      rule: 'words-to-first-punctuation;no-duration-verb;gap-no-claim-word-or-copula-gap-only;your-occasion;what-you-expected;a-an-occasion-ends-clause-or-for-you-unless-copula',
    },
    claimWord: String(CLAIM_WORD),
    feltLead: MAX_FELT_LEAD,
    occasionCopula: String(OCCASION_COPULA),
    join: String(EFFECT_JOIN),
    joinedSubject: String(JOINED_SUBJECT),
    rule: 'first-verb-decides;effect-checks-each-joined-part;verb-first-or-after-subject;effect-on-guest-occasion-unless-who;as-skips-experience-subject;as-determiner-noun-first;with-takes-ing;with-your-unless-claim-word',
  },
  feltAccount: 'stated-fact;offer-item;relative;passing-gripe',
  passingGripe: {
    apology: String(APOLOGY_ITEM),
    languages: ['en'],
    felt: String(FELT_ACCOUNT),
    rule: 'apology-for-item;no-account-or-felt-in-sentence;feeling-or-visit-item-soft;no-check-offer-in-body-ignoring-check-in',
  },
} as const
