/*
 * Health privacy mode: a reply never confirms the guest received care. What
 * the team did for the guest or the people with them ("took good care of you",
 * "treated your mother", "when you visited", "glad we could help") reads as
 * care received. Offers ("we'd like to help you") stay allowed: help, assist,
 * support and serve count only in the past, after "could" or after "glad to".
 * Text arrives folded: lower case, straight apostrophes.
 */
const PRIVACY_DEEDS: readonly RegExp[] = [
  /(?<![\p{L}])(?:(?:took|taken|taking|take|takes)\s(?:(?:good|great|such|excellent|wonderful|special|extra|very|so|real|the|best|loving|gentle)\s){0,2}care\sof|(?:looked|look|looks|looking)\s(?:after|out\sfor)|(?:cared|caring|care|cares)\sfor|treated|treating|treat|treats|(?:attended|tended)\sto|helped|assisted|supported|served|could\s(?:help|assist|support|serve))\s(?:you|y'?all|your\s\p{L}+|her|him|them)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:felt\scared\sfor|were\streated|when\syou\s(?:came|were|visited|stopped|dropped)|feel\sbetter|having\syou)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:felt|feel|feels|feeling|were|was|been|being)\s(?:(?:so|well|very|really)\s)?(?:cared\sfor|looked\safter|taken\scare\sof|treated)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:glad|happy|pleased|delighted|honou?red|thrilled|proud)\s(?:that\s)?(?:we\s(?:could|were\sable\sto|got\sto)|to(?:\shave)?(?:\sbeen\sable\sto)?)\s(?:help|helped|assist|serve|support|treat|care|be\sthere)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:we|team|staff)\s(?:could|were\sable\sto|was\sable\sto|got\sto)\s(?:help|assist|serve|support|treat|care\sfor|be\sthere)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:(?:feel|feels|feeling|felt)\s(?:(?:so|much|a\slot|a\sbit|even|far)\s){0,2}better|on\sthe\smend|doing\s(?:so\s|much\s)?better|be\sthere\sfor|(?:visiting|visited|choosing|chose|chosen)\sus)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:pleasure|privilege|honou?r)\s(?:to|of)\s(?:have|having|meet|meeting|see|seeing|serve|serving|host|hosting|treat|treating|help|helping|care\sfor|caring\sfor|work\swith|working\swith)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:have|having|had|seen|saw|met|meet|meeting|got|squeezed|fit|fitted|walked|put|made|kept|brought|welcomed|greeted|checked)\s(?:you|y'?all)(?![\p{L}])/iu,
  // Care events, with or without "you": "the first session went well", "your
  // follow-up", "part of the birth", "seeing your mother", "set the bone".
  /(?<![\p{L}])(?:the|your|first|last|recent|next)\s(?:visit|visits|session|sessions|appointment|appointments|check-?ups?|follow-?ups?|exams?|procedures?|birth|delivery|cleaning|surgery|operation|treatment|therapy|consult\p{L}*|scans?|x-?rays?|results|stay)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:part\sof\sthe\s(?:birth|delivery)|swelling|stitch\p{L}*|(?:set|setting)\sthe\sbone|the\scut|wounds?|recovery|heal(?:ed|ing)|little\sone|(?:seeing|meeting|saw|met|see|seen|examin\p{L}*)\s(?:the\s)?(?:you|your\s\p{L}+|her|him|them|family|kids|baby|children))(?![\p{L}])/iu,
  // Spanish and Bulgarian: "cuidar de usted", "atenderle", "се грижихме за Вас".
  /(?<![\p{L}])(?:cuid(?:ar|amos|ado|é|aron)\sde\s(?:usted|ustedes|su|sus|ti|tu)|atender(?:le|la|lo|les)|placer\satender\p{L}*|se\ssinti(?:ó|eron|era)|грижи\p{L}*\s(?:се\s)?за|обслужи\p{L}*\s(?:вас|ви)|почувствах\p{L}*|лекува\p{L}*)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:ayud(?:arle|arla|arlo|arles|amos|ado)|atend(?:imos|ido|erle|erla|erlo)|trat(?:amos|arle|arla|arlo)|cuid(?:amos|arle|arla|arlo)|haberle|verle|recibirle|su\s(?:visita|cita|consulta|tratamiento)|помогн\p{L}*|обслуж\p{L}*|посещени\p{L}*|прегледа\p{L}*|вашия\s(?:преглед|час))(?![\p{L}])/iu,
  // "Thank you for coming in", "it was our pleasure", "glad it was a great visit".
  /(?<![\p{L}])(?:(?:thank\syou|thanks)\sfor\s(?:visiting(?!\s(?:our|the)\s(?:page|website|site|profile|listing))|coming|stopping|dropping|choosing|selecting|staying|being\spart|letting\sus\s(?:care|treat|help|serve|see))|(?:was|is|been)\s(?:our|my|a|an\sabsolute|such\sa|truly\sa|always\sa)\s(?:pleasure|privilege|honou?r|joy))(?![\p{L}])/iu,
  // What a charge was for names the service ("check what the additional
  // charge was for", "what the fee covered"); time to raise concerns or with a
  // clinician is time in a visit ("the limited time to raise your concerns").
  /(?<![\p{L}])(?:(?:charges?|bills?|fees?|costs?|invoices?|balance|amount)\s(?:(?:was|were|is|are|had\sbeen)\sfor|covers?|covered)|(?:limited|little|short|brief|rushed|not\senough|too\slittle|so\slittle|less)\s(?:time|minutes)\s(?:available\s)?(?:to\s(?:raise|discuss|ask|address|cover|share|voice|go\sover|talk|get\sthrough)|for\s(?:your\s|all\s|the\s)?(?:concerns|questions|issues))|time\savailable\s(?:for|to)|time\swith\s(?:the|our|a)\s(?:doctor|provider|physician|dentist|therapist|clinician|nurse|hygienist))(?![\p{L}])/iu,
  // Coverage and its terms: "why insurance denied those charges", "the copay";
  // the reason for a charge names the service: "the reason for the additional charge".
  /(?<![\p{L}])(?:(?:insurance|insurer|plan|claims?|coverage)\s(?:company\s)?(?:(?:had|has|have)\s)?(?:denied|declined|rejected|refused|covered|paid|approved|reimbursed|did\snot\scover|didn't\scover|won't\scover|would\snot\scover|wouldn't\scover)|(?:denied|declined|rejected)\s(?:the|those|these|that|this|some|any|all)\s(?:charges?|claims?|sessions|visits|bills?|services?)|co-?pays?|deductibles?|co-?insurance|(?:prior|pre-?)\s?authori[sz]ations?|explanation\sof\sbenefits|eobs?|(?:reasons?|purpose|basis|cause)\s(?:for|behind|of)\s(?:the|this|that|these|those)\s(?:(?:additional|extra|higher|new|unexpected|added|separate|second)\s)?(?:charges?|bills?|fees?|costs?|balance|amount|codes?)|why\s(?:we\s(?:charged|billed)|you\swere\s(?:charged|billed)|(?:the|this|that)\s(?:(?:additional|extra|new|added|separate)\s)?(?:charges?|fees?)\s(?:was|were)\s(?:added|applied|made)))(?![\p{L}])/iu,
  /(?<![\p{L}])(?:(?:health|medical|family)\shistory|insurance\s(?:denials?|decisions?|benefits?)|balance\sdue)(?![\p{L}])/iu,
  // An adjective can still tie a visit to a person. Keep service names
  // ("our dental team") and scheduling ("short notice") out of this check.
  /(?<![\p{L}])(?:the|your|that|this|a|an)\s(?:brief|short|long|rushed|hurried|dental|medical|clinical|office|in-person|virtual|follow-up)\s(?:visits?|consultations?|sessions?|exams?)(?![\p{L}])/iu,
  // The purpose of a line item and the reason a bill changed are private
  // even when an offer to check would normally allow a wording repair.
  /(?<![\p{L}])(?:what\s(?:the|this|that|these|those)\s(?:(?:additional|extra|new|added|separate|second)\s)?(?:charges?|bills?|fees?|invoices?|costs?)\s(?:is|are|was|were)\sabout|why\s(?:the|this|that|these|those)\s(?:charges?|bills?|fees?|invoices?|costs?|balance|amount)\s(?:(?:is|are|was|were)\s(?:higher|lower|different)|increased|changed|doubled))(?![\p{L}])/iu,
  // Patient status: "thank you for being a patient with us" (not "being patient").
  /(?<![\p{L}])(?:being|been|as|become|became|remain|remaining|stay|staying)\s(?:such\s)?(?:a|an|our|one\sof\sour)\s(?:(?:valued|loyal|longtime|long-time|new|wonderful|great|regular|returning)\s)?patients?(?![\p{L}])/iu,
  /(?<![\p{L}])(?:(?:it\swas|was\sa|had\sa|such\sa|what\sa|sounds\slike\sa|glad\sit\swas)\s(?:(?:great|good|wonderful|smooth|pleasant|positive|lovely|nice|quick|easy|fantastic|amazing|excellent|comfortable|painless|successful|better)\s)?(?:visit|experience|appointment|session|stay|cleaning|check-?up)|(?:everything|it|things|all)\swent\s(?:so\s|really\s|very\s)?(?:well|smoothly|great|perfectly)|worked\sout)(?![\p{L}])/iu,
]

/** "Gave you such good care", "took amazing care": care given, within four words. */
const GAVE = /^(?:took|taken|gave|given|giving|provided|providing)$/u
const CARE_WINDOW = 4
const FOLDED_WORD = /[^\p{L}']+/u

function givesCare(text: string): boolean {
  const words = text.split(FOLDED_WORD).filter(Boolean)
  return words.some((word, index) => {
    if (!GAVE.test(word)) return false
    const care = words.slice(index + 1, index + 1 + CARE_WINDOW).indexOf('care')
    return care >= 0 && words[index + 2 + care] !== 'to'
  })
}

/*
 * A reply in privacy mode fails closed, in every case: it speaks to the guest
 * only to thank them, about their words, review or trust, for sharing it,
 * about their view of the team ("stood out to you", "you value our approach",
 * "you praised our front desk"),
 * to offer help or contact, to wish them well, or to attribute a point ("the
 * trouble you describe", "your concerns"). Any other "you" or "your" ("glad
 * you felt safe", "gentle with you", "by your side", "your loyalty over the
 * years", "it went smoothly for you") reads as care the guest received, and so
 * does care in their view of the team ("you felt our care").
 */
const SECOND_PERSON =
  /(?<![\p{L}])(?:you|your|yours|yourself|yourselves|y'?all|ya)(?![\p{L}])/iu
const SPEAKS_TO_GUEST: readonly RegExp[] = [
  /(?<![\p{L}])thank\syou(?![\p{L}])/giu,
  /(?<![\p{L}])your\s(?:(?:kind|lovely|generous|thoughtful|wonderful|warm|glowing|great|nice|positive|sweet|detailed|honest|recent|five-star|5-star|four-star|4-star|brief|short|quick|candid|fair|helpful|constructive|frank|balanced)\s){0,2}(?:words|review|feedback|note|praise|comments?|compliments?|message|rating|recommendation|post|trust|support|recognition|perspective|thoughts|time|impressions|views|input|insights|suggestions)(?![\p{L}])/giu,
  // Complaints: "your concerns", "we'd like to speak with you".
  /(?<![\p{L}])your\s(?:concerns?|frustration|disappointment|patience|understanding)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:reach|reach\sout\sto|contact|call|speak\swith|talk\swith|talk\sto|hear\sfrom|follow\sup\swith|connect\swith|discuss\sthis\swith)\syou(?![\p{L}])/giu,
  // Good wishes and thanks to the reviewer: "reviews like yours", "we appreciate you".
  /(?<![\p{L}])(?:if\syou\s(?:have|need|would\slike|ever\sneed)|wish\syou\s(?:well|the\sbest|all\sthe\sbest)|grateful\sfor\syou|your\s(?:continued\ssupport|business)|hearing\sfrom\syou)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:reviews?\slike\syours|appreciates?\syou(?=[.!]|$)|hope\s(?:you\shave|your)\s(?:a\s)?(?:(?:great|wonderful|lovely|nice|good)\s)?(?:day|week|weekend|holiday|season))(?![\p{L}])/giu,
  // Sharing the review: "we appreciate you taking the time to share this".
  /(?<![\p{L}])you\s(?:taking|took|take|sharing|shared|share|writing|wrote|recommending|would\srecommend|recommend|telling\sus|told\sus|letting\sus|mentioning|noting|highlighting|highlighted|recognizing|recognising|posting|posted|leaving\sus|left\sus|praised|praising|complimented|complimenting|commended|commending)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:share|sharing|shared)\syour\s(?:experience|thoughts|story|impressions|feedback|views|perspective|review|input|concerns|note)(?![\p{L}])/giu,
  // The guest's view of the team: "stood out to you", "you value our approach".
  /(?<![\p{L}])(?:stood|stands|stand)\sout\sto\syou(?![\p{L}])/giu,
  /(?<![\p{L}])you\s(?:value|valued|find|found|think|thought|consider|considered|hold|regard|love|like|appreciate|appreciated|recognize|recognise|recognized|recognised|respect|respected|trust|trusted)\s(?:so\s|such\s)?(?:our|us|we|the\steam|the\sstaff|this\splace|everyone|highly|that\swe|that\sour)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:information|answers|details|resources)\syou\s(?:need|needed|want|were\slooking\sfor)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:like|want|wants|love)\sto\s(?:help|assist|support)\syou(?![\p{L}])/giu,
  /(?<![\p{L}])you\s(?:describe|described|mention|mentioned|raise|raised|note|noted|report|reported|say|said)(?![\p{L}])/giu,
  // The prompt's own attribution: "the trouble you had reaching us".
  /(?<![\p{L}])(?:trouble|difficulty|difficulties|problems?)\syou\s(?:had|have|faced|ran\sinto)(?=\s(?:reaching|getting\sthrough|calling|contacting|booking|scheduling|with\s(?:billing|scheduling|our\sphones?|the\sphones?)|when\syou\s(?:phoned|called|emailed)))/giu,
  // Contact, not care: "your calls", "when you phoned us".
  /(?<![\p{L}])(?:your\s(?:calls?|messages?|voicemails?|emails?)|you\s(?:phoned|called|emailed|messaged|wrote\sto|reached\sout\sto)\sus)(?![\p{L}])/giu,
]
/*
 * Credit for the team, allowed only in a neutral body: every word of the reply,
 * before and after the credit, is thanks, credit for the team or a plain
 * attribution of a complaint. Any other word (a name, a pronoun, a patient, a
 * deed, money) keeps the guest's "your" and so refuses the reply, as before.
 */
const NEUTRAL_CREDIT: readonly RegExp[] = [
  /(?<![\p{L}])your\sview\sof\sour\s(?:team|practice|staff)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:concerns?|issues?)\syou(?:'ve|\shave)\s(?:raised|described|mentioned|reported)(?![\p{L}])/giu,
  /(?<![\p{L}])your\s(?:confidence|appreciation)(?![\p{L}])/giu,
  // The possessive: "we appreciate your noting our team's thoroughness".
  /(?<![\p{L}])your\s(?:sharing|mentioning|noting|highlighting|praising|complimenting|commending)(?![\p{L}])/giu,
  // Confidence in the team: "the confidence you place in our team".
  /(?<![\p{L}])(?:trust|confidence)\s(?:that\s)?you(?:'ve|\shave)?\s(?:place|placed|put)\sin(?=\s(?:us|our)(?![\p{L}]))/giu,
]
const NEUTRAL_WORDS: ReadonlySet<string> = new Set(
  (
    "thank thanks you your we we're we'd we've our us the a an and for of in about how is are to " +
    'so very truly much really would like appreciate appreciated appreciation grateful ' +
    'noting noticing mentioning highlighting including sharing positive kind feedback words praise ' +
    "view it's great you've concerns concern issues issue raised described mentioned reported with " +
    "confidence trust place placed put have team team's practice practice's office staff front desk " +
    'attentive warmth thoroughness gentle approach sorry wait describe check what happened look into it'
  ).split(' '),
)
/** "Them" only as the team: "your appreciation of them", never first. */
const NEUTRAL_AFTER: ReadonlyMap<string, string> = new Map([['them', 'of']])

// Keep complete phrases together. A reference to the time taken to write a
// review does not give permission to mention time spent in the practice.
const NEUTRAL_PHRASES =
  /\b(?:taking the time to share|hear from you|look into them|billing (?:concerns?|questions?)|with the community|it means a great deal to everyone here)\b/gu
function neutralThroughout(text: string): boolean {
  const words = text.replace(NEUTRAL_PHRASES, ' ').split(FOLDED_WORD).filter(Boolean)
  return words.every((word, index) => {
    if (NEUTRAL_WORDS.has(word)) return true
    const before = NEUTRAL_AFTER.get(word)
    return index > 0 && before !== undefined && before === words[index - 1]
  })
}

/** A person other than the guest or the team: "remembered her name", "her kindness". */
const THIRD_PERSON = /(?<![\p{L}])(?:she|her|hers|herself|him|his|himself)(?![\p{L}])/iu

/**
 * Care in the guest's view of the team: "you found us caring", "our care stood
 * out to you", "your confidence in our gentle care". In a neutral body warmth
 * is the team's manner, as in "thanks for noticing our team's warmth".
 */
const CARE_SEEN =
  /(?<![\p{L}])(?:care|caring|cared|compassion\p{L}*|support|supportive|attention|attentive|gentle\p{L}*|listen\p{L}*|comfort\p{L}*)(?![\p{L}])/iu
const WARMTH = /(?<![\p{L}])warmth(?![\p{L}])/iu
const VIEW_OF_TEAM =
  /(?:stood|stands|stand)\sout\sto\syou|you\s(?:value|valued|find|found|think|thought|consider|considered|hold|regard|love|like|appreciate|appreciated|recognize|recognise|recognized|recognised|respect|respected|trust|trusted|praised|praising|complimented|complimenting|commended|commending|highlighted|highlighting)\s|your\s(?:praising|complimenting|commending|highlighting|appreciation\s(?:of|for)|confidence\sin)\s|(?:trust|confidence)\s(?:that\s)?you(?:'ve|\shave)?\s(?:place|placed|put|show|showed|shown)\sin\s/iu
const SENTENCE_OF = /[^.!?]+[.!?]*/gu

/** The guest spoken to other than in thanks, about their words or view, an offer or an attribution. */
function speaksOfGuest(text: string): boolean {
  const neutral = neutralThroughout(text)
  if (
    (text.match(SENTENCE_OF) ?? []).some(
      (sentence) =>
        VIEW_OF_TEAM.test(sentence) &&
        (CARE_SEEN.test(sentence) || (!neutral && WARMTH.test(sentence))),
    )
  )
    return true
  const rest = [...SPEAKS_TO_GUEST, ...(neutral ? NEUTRAL_CREDIT : [])].reduce(
    (masked, pattern) => masked.replace(pattern, ' '),
    text,
  )
  return SECOND_PERSON.test(rest)
}

/** A folded reply that, in privacy mode, confirms the guest received care. */
export function confirmsCare(text: string): boolean {
  return (
    PRIVACY_DEEDS.some((pattern) => pattern.test(text)) ||
    THIRD_PERSON.test(text) ||
    givesCare(text) ||
    speaksOfGuest(text)
  )
}

export const PRIVACY_CARE_RULES = {
  deeds: PRIVACY_DEEDS.map(String),
  givesCare: [String(GAVE), CARE_WINDOW, 'not-care-to'],
  secondPerson: String(SECOND_PERSON),
  speaksToGuest: SPEAKS_TO_GUEST.map(String),
  careSeen: [
    String(CARE_SEEN),
    String(WARMTH),
    String(VIEW_OF_TEAM),
    String(SENTENCE_OF),
  ],
  neutralCredit: NEUTRAL_CREDIT.map(String),
  neutralWords: [...NEUTRAL_WORDS].sort(),
  neutralPhrases: String(NEUTRAL_PHRASES),
  neutralAfter: Object.fromEntries(NEUTRAL_AFTER),
  thirdPerson: String(THIRD_PERSON),
  rule: 'deeds-any-case;charge-purpose-and-visit-time-are-deeds;you-only-in-thanks-feedback-sharing-view-offer-contact-wish-attribution-or-calls-any-case;patient-status-is-deed;third-person-refused;coverage-terms-and-charge-reason-are-deeds;new-credit-only-when-every-word-neutral-them-after-of-never-first;confidence-placed-in-us-is-view;no-care-in-view-of-team;warmth-is-manner-only-when-neutral',
} as const
